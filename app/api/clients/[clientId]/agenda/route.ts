import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireUser } from "@/lib/auth";
import { canManageRunners } from "@/lib/permissions";
import { db } from "@/lib/db";
import { notifyClientNewPauta } from "@/lib/client-notify";
import { assignPeriod, defaultPeriodFor, placeNewUnit } from "@/lib/service-periods";

import { mergeInternalNotes, splitClientNotes } from "@/lib/client-safe-notes";
import { notifyRunnerAssigned, notifyRunnersOpenActivity } from "@/lib/runner-notify";
import { COMPANION_ROLES } from "@/lib/companions";
import { z } from "zod";
import { startOfWeek, startOfDay, endOfDay } from "date-fns";
import { checkClientDate } from "@/lib/client-availability";
import { ensureGoalForAgendaItem } from "@/lib/agenda-goal";
import { warnClientConflicts } from "@/lib/client-conflicts";
import { voiceNoteExists } from "@/lib/voice-notes";

const agendaItemSchema = z.object({
  /** Period chosen by hand ("Agregar actividad" inside a Mes card); otherwise placed by date. */
  periodId: z.string().min(1).nullable().optional(),
  // Optional: an activity with no runner yet is a valid agenda item — it simply
  // "needs a runner" until the auto-scheduler (or a human) picks one.
  runnerId: z.string().trim().min(1).optional().nullable(),
  deliverableId: z.string().optional().nullable(),
  eventName: z.string().optional(),
  date: z.string().optional(),
  eventDate: z.string().optional(),
  arrivalTime: z.string().optional().nullable(),
  eventTime: z.string().optional().nullable(),
  venueName: z.string().optional(),
  venueAddress: z.string().optional(),
  location: z.string().optional(),
  itemType: z.string().optional(),
  notes: z.string().optional(),
  internalNotes: z.string().optional(),
  /** Recording uploaded first to /api/voice-notes: spoken instructions for the runner. */
  voiceNoteId: z.string().min(1).nullable().optional(),
  accompanistCount: z.number().int().min(0).optional().default(0),
  monthNumber: z.number().int().min(1).optional().nullable(),
  agendaSequence: z.number().int().min(1).optional().nullable(),
  status: z.enum(["SCHEDULED", "CONFIRMED", "COMPLETED", "CANCELLED"]).optional().default("SCHEDULED"),
  /** An extra: on the agenda, but it does not count as a goal (no goal is created). */
  noGoal: z.boolean().optional().default(false),
  /** Other clients going to the same event: one pauta each, linked as one event (same runner, edits propagate). */
  alsoClientIds: z.array(z.string()).optional().default([]),
});

/** "YYYY-MM-DD" -> noon UTC so the calendar day is stable in every timezone. */
function parseDateInput(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return new Date(value);
}

// GET — fetch all agenda items for a client
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // The rows carry internal notes (contacts): the team only.
  if (!canManageRunners(viewer)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { clientId } = await params;

  const { searchParams } = new URL(req.url);
  const year = searchParams.get("year");

  const now = new Date();
  const startYear = year
    ? new Date(`${year}-01-01`)
    : new Date(`${now.getFullYear()}-01-01`);
  const endYear = year
    ? new Date(`${Number(year) + 1}-01-01`)
    : new Date(`${now.getFullYear() + 1}-01-01`);

  const items = await db.runnerAssignment.findMany({
    where: {
      clientId,
      eventDate: { gte: startYear, lt: endYear },
    },
    orderBy: [{ eventDate: "asc" }],
    include: {
      runner: { select: { id: true, name: true } },
    },
  });

  return NextResponse.json({ data: items });
}

// POST — create a new agenda item (runner assignment)
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageRunners(user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { clientId } = await params;

  const client = await db.client.findUnique({
    where: { id: clientId },
    select: { id: true, name: true, status: true },
  });
  if (!client) {
    return NextResponse.json({ error: "Client not found" }, { status: 404 });
  }
  // Business rule: paused clients get no new runner assignments
  if (client.status === "PAUSED" || client.status === "CHURNED") {
    return NextResponse.json(
      { error: `${client.name} is ${client.status.toLowerCase()} — reactivate the client before assigning runners.` },
      { status: 409 }
    );
  }

  const body = await req.json();
  const parsed = agendaItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues
          .map((i) => (i.path.length ? `${i.path.join(".")}: ` : "") + i.message)
          .join("; "),
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (!(await voiceNoteExists(data.voiceNoteId))) return NextResponse.json({ error: "No se encontró la nota de voz; grábala otra vez" }, { status: 400 });
  const dateStr = data.eventDate || data.date;
  if (!dateStr) {
    return NextResponse.json({ error: "Event date is required" }, { status: 400 });
  }

  const eventDate = parseDateInput(dateStr);
  if (isNaN(eventDate.getTime())) {
    return NextResponse.json({ error: "Event date is invalid" }, { status: 400 });
  }

  // Client availability: never book on a day the client is OFF; warn on TRAVEL.
  const availability = await checkClientDate(clientId, eventDate);
  if (availability.blocked) {
    return NextResponse.json({ error: availability.warning }, { status: 409 });
  }

  const weekOf = startOfWeek(eventDate, { weekStartsOn: 1 });
  const eventName = data.eventName || data.itemType || "Appearance";

  let runner: { id: string; name: string } | null = null;
  if (data.runnerId) {
    const found = await db.user.findUnique({
      where: { id: data.runnerId },
      select: { id: true, name: true, role: true, isActive: true },
    });
    if (!found || !COMPANION_ROLES.includes(found.role) || !found.isActive) {
      return NextResponse.json({ error: "Selected runner was not found" }, { status: 400 });
    }
    runner = { id: found.id, name: found.name };
  }

  if (data.deliverableId) {
    const del = await db.deliverable.findUnique({
      where: { id: data.deliverableId },
      select: { clientId: true },
    });
    if (!del || del.clientId !== clientId) {
      return NextResponse.json({ error: "Deliverable does not belong to this client" }, { status: 400 });
    }
  }

  // ── Conflict Detection (only meaningful once a runner is chosen) ──
  let conflictWarning: string | null = null;
  if (runner) {
    const sameDayAssignments = await db.runnerAssignment.count({
      where: {
        runnerId: runner.id,
        eventDate: {
          gte: startOfDay(eventDate),
          lte: endOfDay(eventDate),
        },
        status: { not: "CANCELLED" },
      },
    });
    if (sameDayAssignments > 0) {
      conflictWarning = `Warning: ${runner.name} already has ${sameDayAssignments} assignment(s) on this day`;
    }
  }

  try {
    // Contact-looking lines never stay client-visible: they move to internalNotes.
    const split = splitClientNotes(data.notes);
    const clientNotes = split.client ?? undefined;
    const internalNotes = mergeInternalNotes(data.internalNotes, split.internal);
    const alsoClientIds = Array.from(new Set(data.alsoClientIds.filter((id) => id && id !== clientId)));
    const eventGroupId = alsoClientIds.length ? randomUUID().replace(/-/g, "") : null;
    const item = await db.runnerAssignment.create({
      data: {
        eventGroupId,
        noGoal: data.noGoal,
        createdById: user.id,
        clientId,
        runnerId: runner?.id ?? null,
        assignedAt: runner ? new Date() : null,
        deliverableId: data.deliverableId || null,
        eventDate,
        eventName,
        weekOf,
        location: data.location,
        arrivalTime: data.arrivalTime ? new Date(data.arrivalTime) : null,
        eventTime: data.eventTime ? new Date(data.eventTime) : null,
        venueName: data.venueName,
        venueAddress: data.venueAddress,
        itemType: data.itemType,
        notes: clientNotes,
        internalNotes,
        voiceNoteId: data.voiceNoteId ?? null,
        accompanistCount: data.accompanistCount,
        monthNumber: data.monthNumber ?? null,
        agendaSequence: data.agendaSequence ?? null,
        status: data.status,
      },
      include: {
        runner: { select: { id: true, name: true } },
      },
    });

    // A pauta scheduled by the team is a closed goal: create the linked Metas record
    // (credited to whoever added it) unless the item was linked to an existing goal.
    if (!data.deliverableId && item.status !== "CANCELLED" && !data.noGoal) {
      try {
        await ensureGoalForAgendaItem(item.id, { id: user.id, role: user.role });
      } catch (err) {
        console.error("Could not create the goal for the agenda item:", err);
      }
    }

    // Runner notifications: the chosen runner is told; with nobody on it, every runner is told.
    try {
      await notifyClientNewPauta(item.id).catch((err) => console.error("notifyClientNewPauta:", err));
      if (item.runnerId) await notifyRunnerAssigned(item.id);
      else if (item.status !== "CANCELLED" && item.notes !== "No requiere runner") await notifyRunnersOpenActivity(item.id);
    } catch (err) {
      console.error("Runner notification failed:", err);
    }

    await db.activityLog.create({
      data: {
        clientId,
        deliverableId: data.deliverableId || null,
        userId: user.id,
        action: runner ? "runner_assigned" : "agenda_item_created",
        description: runner
          ? `Assigned ${runner.name} to "${eventName}" for ${client.name}`
          : `Added "${eventName}" to ${client.name}'s agenda — needs a runner`,
      },
    });

    const chosenPeriod = parsed.data.periodId ? await db.servicePeriod.findFirst({ where: { id: parsed.data.periodId, clientId }, select: { id: true } }) : null;
    if (chosenPeriod) await assignPeriod({ pautaId: item.id }, chosenPeriod.id, { source: "manual" });
    // An extra is listed in the current period (worth 0), placed by hand so the distribution never moves it.
    else if (data.noGoal) await assignPeriod({ pautaId: item.id }, await defaultPeriodFor(clientId), { source: "manual" });
    else await placeNewUnit(clientId, { pautaId: item.id });

    // The same event for the other clients: one pauta each, same runner, linked by the group.
    const siblingWarnings: string[] = [];
    let siblings = 0;
    for (const otherId of alsoClientIds) {
      const other = await db.client.findUnique({ where: { id: otherId }, select: { id: true, name: true, status: true } });
      if (!other || other.status === "PAUSED" || other.status === "CHURNED") { siblingWarnings.push(`${other?.name ?? otherId}: cliente pausado, no se agendó`); continue; }
      const av = await checkClientDate(otherId, eventDate);
      if (av.blocked) { siblingWarnings.push(`${other.name}: ${av.warning}`); continue; }
      const sib = await db.runnerAssignment.create({ data: { eventGroupId, noGoal: data.noGoal, createdById: user.id, clientId: otherId, runnerId: runner?.id ?? null, assignedAt: runner ? new Date() : null, eventDate, eventName, weekOf, location: data.location, arrivalTime: data.arrivalTime ? new Date(data.arrivalTime) : null, eventTime: data.eventTime ? new Date(data.eventTime) : null, venueName: data.venueName, venueAddress: data.venueAddress, itemType: data.itemType, notes: clientNotes, internalNotes, voiceNoteId: data.voiceNoteId ?? null, accompanistCount: data.accompanistCount, status: data.status } });
      siblings++;
      try { if (sib.status !== "CANCELLED" && !data.noGoal) await ensureGoalForAgendaItem(sib.id, { id: user.id, role: user.role }); } catch (err) { console.error("goal for sibling:", err); }
      try { await notifyClientNewPauta(sib.id).catch(() => undefined); if (sib.runnerId) await notifyRunnerAssigned(sib.id); } catch (err) { console.error("sibling notification:", err); }
      await db.activityLog.create({ data: { clientId: otherId, userId: user.id, action: runner ? "runner_assigned" : "agenda_item_created", description: `Added "${eventName}" to ${other.name}'s agenda (same event as ${client.name})` } }).catch(() => undefined);
      if (data.noGoal) await assignPeriod({ pautaId: sib.id }, await defaultPeriodFor(otherId), { source: "manual" });
      else await placeNewUnit(otherId, { pautaId: sib.id });
    }
    // A clash on the agenda (same hours, or a pauta elsewhere while the client travels): the encargado gets a warning.
    await warnClientConflicts([clientId, ...alsoClientIds], { actorId: user.id }).catch((err) => console.error("warnClientConflicts:", err));
    return NextResponse.json({ data: item, siblings, siblingWarnings, conflictWarning, warning: availability.warning }, { status: 201 });
  } catch (err) {
    console.error("POST /api/clients/[clientId]/agenda failed:", err);
    return NextResponse.json({ error: "Could not create agenda item" }, { status: 500 });
  }
}
