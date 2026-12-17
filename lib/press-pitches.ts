import { z } from "zod";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireUser, type SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageJournalists } from "@/lib/permissions";
import { OVERLAP_DAYS, PITCH_STATUSES, dayText, isOpenStatus, nameKey, sameOutlet, statusLabel, type Overlap, type PitchChange, type PitchRow, type PitchUpdateRow } from "@/lib/press-pitches-shared";
export * from "@/lib/press-pitches-shared";

/** Admins and strategists (the publicists); same rule as the Medios base. */
export const canUsePitches = (u: SessionUser) => canManageJournalists(u);

export async function authorizePitches() {
  try {
    const user = await requireUser();
    if (!canUsePitches(user)) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
    return { user };
  } catch {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
}

export const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(`${s}T12:00:00Z`)), "Fecha inválida");
const text = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v === "" ? null : v));
const pitchFields = z.object({
  journalistId: z.string().min(1).nullable().optional(),
  contactName: text(200),
  outlet: text(200),
  clientId: z.string().min(1, "Elige el cliente"),
  pitchedById: z.string().min(1).optional(),
  pitchedAt: isoDay.optional(),
  status: z.enum(PITCH_STATUSES).optional(),
  subject: text(500),
  notes: text(4000),
  lastUpdate: text(2000),
  followUpAt: isoDay.nullable().optional(),
  nextAction: text(500),
  /** The caller saw the overlap warning and wants the pitch anyway. */
  force: z.boolean().optional(),
});
export const NEEDS_TARGET = "Escribe el medio o el contacto";
export const pitchSchema = pitchFields.refine((d) => !!(d.contactName || d.outlet), { message: NEEDS_TARGET });
export const pitchPatchSchema = pitchFields.partial();
export type PitchInput = Omit<z.infer<typeof pitchFields>, "force">;

export const pitchSelect = {
  id: true, journalistId: true, contactName: true, outlet: true, pitchedAt: true, status: true, subject: true, notes: true, lastUpdate: true, lastUpdateAt: true, followUpAt: true, nextAction: true, createdAt: true,
  client: { select: { id: true, name: true } }, pitchedBy: { select: { id: true, name: true } },
} satisfies Prisma.PressPitchSelect;
type Raw = Prisma.PressPitchGetPayload<{ select: typeof pitchSelect }>;
export const serializePitch = (r: Raw): PitchRow => ({ ...r, pitchedAt: r.pitchedAt.toISOString(), lastUpdateAt: r.lastUpdateAt?.toISOString() ?? null, followUpAt: r.followUpAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString() });

export const updateSelect = { id: true, kind: true, source: true, note: true, transcript: true, changes: true, createdAt: true, user: { select: { id: true, name: true } } } satisfies Prisma.PressPitchUpdateSelect;
export const serializeUpdate = (u: Prisma.PressPitchUpdateGetPayload<{ select: typeof updateSelect }>): PitchUpdateRow =>
  ({ ...u, changes: ((u.changes ?? []) as PitchChange[]).filter((c) => c.field !== "lastUpdate" && c.field !== "lastUpdateAt" && c.field !== "journalistId"), createdAt: u.createdAt.toISOString() });

const noon = (day: string) => new Date(`${day}T12:00:00Z`);
export const miamiToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** Everything the pitches board needs; with a client, only that client's pitches. */
export async function loadPitchBoard(clientId?: string) {
  const [rows, clients, publicists] = await Promise.all([
    db.pressPitch.findMany({ where: clientId ? { clientId } : {}, select: pitchSelect, orderBy: [{ pitchedAt: "desc" }, { createdAt: "desc" }], take: 1000 }),
    db.client.findMany({ where: { isHidden: false, status: { in: ["ACTIVE", "PROSPECT", "PAUSED"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.user.findMany({ where: { isActive: true, role: { in: ["SUPER_ADMIN", "STRATEGIST"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return { pitches: rows.map(serializePitch), clients, publicists };
}

/**
 * Pitches that may be the same work twice, newest first: the same contact in the last 45 days (any client), or the
 * same outlet for the same client while that pitch is open or recent.
 */
export async function findOverlaps(args: { journalistId?: string | null; contactName?: string | null; outlet?: string | null; clientId?: string | null; excludeId?: string; days?: number }): Promise<Overlap[]> {
  const days = args.days ?? OVERLAP_DAYS;
  const since = new Date(Date.now() - days * 86_400_000);
  const key = nameKey(args.contactName);
  const or: Prisma.PressPitchWhereInput[] = [{ pitchedAt: { gte: since } }];
  if (args.clientId) or.push({ clientId: args.clientId, status: { notIn: ["CONFIRMED", "DECLINED"] } });
  const rows = await db.pressPitch.findMany({ where: { ...(args.excludeId ? { id: { not: args.excludeId } } : {}), OR: or }, select: pitchSelect, orderBy: { pitchedAt: "desc" }, take: 2000 });
  const out: Overlap[] = [];
  for (const r of rows) {
    const recent = r.pitchedAt >= since;
    // A role ("Productora") is not a person: it only counts together with the outlet.
    const isRole = key.split(" ").length < 2 && !args.journalistId;
    const contact = recent && ((!!args.journalistId && r.journalistId === args.journalistId) || (!!key && nameKey(r.contactName) === key && (!isRole || sameOutlet(r.outlet, args.outlet))));
    const outlet = !!args.clientId && r.client.id === args.clientId && (recent || isOpenStatus(r.status)) && sameOutlet(r.outlet, args.outlet);
    if (!contact && !outlet) continue;
    out.push({ id: r.id, reason: outlet ? "OUTLET" : "CONTACT", contactName: r.contactName, outlet: r.outlet, subject: r.subject, client: r.client.name, pitchedBy: r.pitchedBy.name, pitchedById: r.pitchedBy.id, pitchedAt: r.pitchedAt.toISOString(), status: r.status });
  }
  return out.slice(0, 20);
}

type Trace = { source: "MANUAL" | "VOICE"; transcript?: string | null };

export async function createPitch(userId: string, d: PitchInput, trace: Trace) {
  const row = await db.pressPitch.create({
    select: { ...pitchSelect, updates: { select: { id: true } } },
    data: {
      journalistId: d.journalistId ?? null, contactName: d.contactName ?? null, outlet: d.outlet ?? null, clientId: d.clientId, pitchedById: d.pitchedById ?? userId,
      pitchedAt: noon(d.pitchedAt ?? miamiToday()), status: d.status ?? "PITCHED", subject: d.subject ?? null, notes: d.notes ?? null,
      lastUpdate: d.lastUpdate ?? null, lastUpdateAt: d.lastUpdate ? new Date() : null,
      followUpAt: d.followUpAt ? noon(d.followUpAt) : null, nextAction: d.nextAction ?? null, createdById: userId,
      updates: { create: { userId, kind: "CREATED", source: trace.source, transcript: trace.transcript ?? null, note: d.lastUpdate ?? null, changes: [{ field: "status", from: null, to: d.status ?? "PITCHED", toText: statusLabel(d.status ?? "PITCHED") }] } },
    },
  });
  const { updates, ...pitch } = row;
  return { pitch: serializePitch(pitch), updateId: updates[0].id };
}

/** Saves what changed and writes it in the history. Null when the pitch does not exist; `updateId` null when nothing changed. */
export async function updatePitch(userId: string, id: string, d: Partial<PitchInput>, trace: Trace) {
  const cur = await db.pressPitch.findUnique({ where: { id }, select: pitchSelect });
  if (!cur) return null;
  const day = (v: Date | null) => v?.toISOString().slice(0, 10) ?? null;
  const before: Record<string, string | null> = {
    journalistId: cur.journalistId, contactName: cur.contactName, outlet: cur.outlet, clientId: cur.client.id, pitchedById: cur.pitchedBy.id, pitchedAt: day(cur.pitchedAt), status: cur.status,
    subject: cur.subject, notes: cur.notes, lastUpdate: cur.lastUpdate, followUpAt: day(cur.followUpAt), nextAction: cur.nextAction,
  };
  const next: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(d)) if (k in before && v !== undefined) next[k] = v as string | null;
  // The first approach happens when it stops being "pendiente de contactar".
  if (cur.status === "TO_CONTACT" && next.status && next.status !== "TO_CONTACT" && !next.pitchedAt) next.pitchedAt = miamiToday();
  const changes: PitchChange[] = Object.entries(next).filter(([k, v]) => v !== before[k]).map(([field, to]) => ({ field, from: before[field], to }));
  if (!changes.length) return { pitch: serializePitch(cur), updateId: null };

  const names = async (field: string, of: (ids: string[]) => Promise<{ id: string; name: string }[]>) => {
    const c = changes.find((x) => x.field === field);
    if (!c) return;
    const rows = await of([c.from, c.to].filter((x): x is string => !!x));
    c.fromText = rows.find((r) => r.id === c.from)?.name; c.toText = rows.find((r) => r.id === c.to)?.name;
  };
  await names("clientId", (ids) => db.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }));
  await names("pitchedById", (ids) => db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }));
  for (const c of changes) {
    if (c.field === "status") { c.fromText = statusLabel(c.from ?? ""); c.toText = statusLabel(c.to ?? ""); }
    if (c.field === "pitchedAt" || c.field === "followUpAt") { c.fromText = dayText(c.from); c.toText = dayText(c.to); }
  }
  const said = changes.find((c) => c.field === "lastUpdate");
  if (said) changes.push({ field: "lastUpdateAt", from: cur.lastUpdateAt?.toISOString() ?? null, to: said.to ? new Date().toISOString() : null });

  const [row, log] = await db.$transaction([
    db.pressPitch.update({ where: { id }, select: pitchSelect, data: toData(changes.map((c) => [c.field, c.to])) }),
    db.pressPitchUpdate.create({ data: { pitchId: id, userId, source: trace.source, transcript: trace.transcript ?? null, note: said?.to ?? null, changes }, select: { id: true } }),
  ]);
  return { pitch: serializePitch(row), updateId: log.id };
}

function toData(pairs: [string, string | null][]): Prisma.PressPitchUncheckedUpdateInput {
  const out: Record<string, unknown> = {};
  for (const [k, v] of pairs) out[k] = v && (k === "pitchedAt" || k === "followUpAt") ? noon(v) : v && k === "lastUpdateAt" ? new Date(v) : v;
  return out as Prisma.PressPitchUncheckedUpdateInput;
}

/** Takes back the last thing registered on a pitch (a voice note understood wrong). A pitch that was just created disappears. */
export async function undoUpdate(user: SessionUser, pitchId: string, updateId: string): Promise<{ error: string; status: number } | { deleted: true } | { deleted: false; pitch: PitchRow }> {
  const last = await db.pressPitchUpdate.findFirst({ where: { pitchId }, orderBy: { createdAt: "desc" }, select: { id: true, kind: true, userId: true, changes: true } });
  if (!last || last.id !== updateId) return { error: "Ya hay otra actualización después de esta; corrígela editando el pitch.", status: 409 };
  if (last.userId !== user.id && user.role !== "SUPER_ADMIN") return { error: "Solo quien lo registró puede deshacerlo.", status: 403 };
  if (last.kind === "CREATED") { await db.pressPitch.delete({ where: { id: pitchId } }); return { deleted: true }; }
  const changes = (last.changes ?? []) as PitchChange[];
  const [row] = await db.$transaction([
    db.pressPitch.update({ where: { id: pitchId }, select: pitchSelect, data: toData(changes.map((c) => [c.field, c.from])) }),
    db.pressPitchUpdate.delete({ where: { id: updateId } }),
  ]);
  return { deleted: false, pitch: serializePitch(row) };
}

/** The contact in Medios, only when exactly one person there has that full name. */
export async function journalistByName(name: string | null | undefined): Promise<string | null> {
  if (!name || nameKey(name).split(" ").length < 2) return null;
  const rows = await db.journalist.findMany({ where: { name: { equals: name.trim(), mode: "insensitive" }, isActive: true }, select: { id: true }, take: 2 });
  return rows.length === 1 ? rows[0].id : null;
}
