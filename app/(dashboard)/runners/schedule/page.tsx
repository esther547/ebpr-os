import { requireUser } from "@/lib/auth";
import { canViewRunnerSchedule } from "@/lib/permissions";
import { db } from "@/lib/db";
import { voiceNoteSelect } from "@/lib/voice-notes";
import { companionWhere } from "@/lib/companions";
import { RunnerScheduleClient } from "@/components/runners/runner-schedule-client";
import { attachEventGroups, linkEventGroups } from "@/lib/event-groups";
import { EmptyState } from "@/components/ui/empty-state";
import { Lock } from "lucide-react";
import {
  addDaysKey,
  dayKeyInTz,
  tzMidnight,
  weekStartKey,
} from "@/components/runners/miami-time";

export const metadata = { title: "Runner Schedule" };
export const dynamic = "force-dynamic";

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export default async function RunnerSchedulePage({
  searchParams,
}: {
  searchParams?: { week?: string };
}) {
  const user = await requireUser();
  if (!canViewRunnerSchedule(user)) {
    return (
      <div className="py-16">
        <EmptyState
          icon={<Lock />}
          title="Access restricted"
          description="You do not have permission to view this page."
        />
      </div>
    );
  }

  // Week boundaries in Miami time (weeks start Monday), independent of server TZ.
  // ?week=yyyy-MM-dd navigates to any other week; the value is snapped to Monday.
  const todayKey = dayKeyInTz(new Date());
  const currentWeekKey = weekStartKey(todayKey);
  const requested = searchParams?.week;
  const weekStartDay =
    requested && DAY_KEY.test(requested) ? weekStartKey(requested) : currentWeekKey;
  const weekStart = tzMidnight(weekStartDay);
  const weekEnd = tzMidnight(addDaysKey(weekStartDay, 7)); // exclusive

  const where =
    user.role === "RUNNER"
      ? { runnerId: user.id, eventDate: { gte: weekStart, lt: weekEnd } }
      : { eventDate: { gte: weekStart, lt: weekEnd } };

  const scheduleSelect = {
      id: true,
      runnerId: true,
      clientId: true,
      eventName: true,
      eventDate: true,
      location: true,
      venueName: true,
      venueAddress: true,
      arrivalTime: true,
      eventTime: true,
      itemType: true,
      notes: true,
      internalNotes: true,
      voiceNote: voiceNoteSelect,
      status: true,
      autoAssigned: true,
      eventGroupId: true,
      runner: { select: { id: true, name: true, avatar: true } },
      createdBy: { select: { name: true, email: true, phone: true } },
  } as const;
  // Same-event pautas of several clients get linked before we read them (cheap; the cron does it nightly too).
  if (user.role !== "RUNNER") await linkEventGroups(45).catch(() => undefined);
  const rows = await db.runnerAssignment.findMany({ where, select: scheduleSelect, orderBy: { eventDate: "asc" } });
  // Every future pauta with nobody on it (any week) — shown under the week so the team can assign.
  const openRows = await db.runnerAssignment.findMany({
    where: { runnerId: null, status: { in: ["SCHEDULED", "CONFIRMED"] }, eventDate: { gte: tzMidnight(todayKey) } },
    select: scheduleSelect,
    orderBy: [{ eventDate: "asc" }, { eventTime: "asc" }],
    take: 200,
  });

  const clientIds = Array.from(new Set([...rows, ...openRows].map((r) => r.clientId).filter((id): id is string => !!id)));
  const clientInfo = new Map(
    (clientIds.length
      ? await db.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true, runnerAbout: true } })
      : []
    ).map((c) => [c.id, c])
  );

  const toAssignment = ({ clientId, createdBy, ...a }: (typeof rows)[number]) => ({
    ...a,
    scheduledBy: createdBy ? { name: createdBy.name, email: createdBy.email, phone: createdBy.phone } : null,
    clientName: clientId ? clientInfo.get(clientId)?.name ?? null : null,
    clientAbout: clientId ? clientInfo.get(clientId)?.runnerAbout ?? null : null,
    eventDate: a.eventDate.toISOString(),
    arrivalTime: a.arrivalTime ? a.arrivalTime.toISOString() : null,
    eventTime: a.eventTime ? a.eventTime.toISOString() : null,
    dayKey: dayKeyInTz(a.eventDate),
  });
  const assignments = attachEventGroups(rows.map(toAssignment));
  const openPautas = attachEventGroups(openRows.map(toAssignment));

  const runners = await db.user.findMany({
    where: companionWhere,
    select: { id: true, name: true, role: true, avatar: true },
    orderBy: { name: "asc" },
  });

  const clients = (await db.client.findMany({
    where: { status: { in: ["ACTIVE", "PROSPECT"] } },
    select: { id: true, name: true, runnerAbout: true },
    orderBy: { name: "asc" },
  })).map(({ runnerAbout, ...c }) => ({ ...c, missingAbout: !runnerAbout }));

  const nextWeekKey = addDaysKey(currentWeekKey, 7);

  return (
    <RunnerScheduleClient
      assignments={assignments}
      runners={runners}
      clients={clients}
      weekStartKey={weekStartDay}
      currentWeekKey={currentWeekKey}
      nextWeekKey={nextWeekKey}
      nextWeekEndKey={addDaysKey(nextWeekKey, 6)}
      todayKey={todayKey}
      isRunner={user.role === "RUNNER"}
      openPautas={openPautas}
    />
  );
}
