/**
 * Year-end goal count (Esther, Nov 16 2026): "metas que se deben de acá al 15 de diciembre — todo el conteo
 * anterior lo puedes descartar". Each client carries the number she counted (`closingOwed`); what is still
 * pending is that number minus the goals secured since her count. Agenda periods are not touched.
 */
import { db } from "@/lib/db";
import { periodBoard } from "@/lib/service-periods";
import { STRATEGIST_ROLES, countsAsStrategist } from "@/lib/strategist-report";
import { dayKeyInTz } from "@/components/runners/miami-time";

export const GOAL_CLOSING = {
  label: "Cierre 2026",
  /** The moment of Esther's count (recounted Nov 23 2026, client by client): goals secured after it reduce what is owed. */
  since: new Date("2026-11-23T16:50:00Z"),
  /** Last day of the year's work (Miami). */
  dueKey: "2026-12-15",
  dueLabel: "15 de diciembre",
  dueShort: "15 dic",
  sinceShort: "23 nov",
  /**
   * Esther, Dec 4 2026: "en vez de que sea por semana pon en cada estratega — Melina, Pao, Pao y Ani — 132 metas
   * entre ellas, y a Vero ponle 7". A fixed personal number from that day to the closing date: the 132 goals still
   * pending when she asked, shared in four (33 each). No weekly figure and nothing carried from before.
   */
  personal: {
    /** The moment the 132 were counted: a goal that enters the count after it comes off its closer's number. */
    since: new Date("2026-12-04T19:09:00Z"),
    sinceShort: "4 dic",
    quotas: {
      "melina@ebmanagement.io": 33,
      "paolaprecilla@ebmanagement.io": 33,
      "pferreira@ebmanagement.io": 33,
      "aduran@ebmanagement.io": 33,
      "veronicaf@ebmanagement.io": 7,
    } as Record<string, number>,
    /** Personal numbers only that person and Esther may see. */
    privateEmails: ["veronicaf@ebmanagement.io"] as string[],
  },
  /**
   * Esther, Nov 23 2026: "separar noviembre y diciembre — cobrar diciembre antes de adelantar metas de diciembre".
   * Once a client carries a December number (closingOwedDec), the count splits: November is due on novDueKey and
   * December is due on dueKey. New goals pay November first; only the surplus counts for December.
   * Dec 4 2026: November is over and she asked to merge both parts ("para que sea menos confuso"): every client's
   * December number was added to closingOwed and closingOwedDec cleared, so the count is one again. The split is
   * still computed below for a client that carries a December number, but the dashboard no longer offers it.
   */
  novDueKey: "2026-11-30",
  novDueLabel: "30 de noviembre",
  novDueShort: "30 nov",
} as const;

export type ClosingRow = {
  id: string;
  name: string;
  owed: number;
  closed: number;
  pending: number;
  /** November part (the whole count while it is not split) and December part. */
  owedNov: number;
  pendingNov: number;
  owedDec: number;
  pendingDec: number;
  /** New goals beyond November's number: they already count for December. */
  advancedDec: number;
  /** Day Esther bills December (yyyy-MM-dd); while set, the December goals wait. Admin-only information. */
  billKey: string | null;
  note: string | null;
  /** Owed, but the client is on hold: listed apart and left out of the totals. */
  hold: boolean;
  strategists: { name: string; goals: number }[];
};
export type ClosingBoard = {
  rows: ClosingRow[];
  /** Clients on hold with goals still owed (not in `rows` nor in the totals). */
  onHold: ClosingRow[];
  /** Active clients Esther's count has no number for. */
  uncounted: { id: string; name: string }[];
  owed: number;
  closed: number;
  pending: number;
  daysLeft: number;
  /** True once any client has a December number: November and December are counted apart. */
  split: boolean;
  /** Which part the team is working on today. */
  phase: "nov" | "dec";
  nov: { owed: number; closed: number; pending: number; daysLeft: number };
  /** December goals that can be worked already (billed, or nothing to wait for). */
  decOpen: { owed: number; closed: number; pending: number };
  /** December goals of clients not billed yet: not to be advanced. */
  decWaiting: { owed: number; closed: number; pending: number };
  byStrategist: { id: string | null; name: string; goals: number }[];
};

const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);

export async function closingBoard(clients: { id: string; name: string; closingOwed: number | null; closingOwedDec?: number | null; closingBillKey?: string | null; closingNote: string | null; closingHold: boolean }[], now = new Date()): Promise<ClosingBoard> {
  const since = GOAL_CLOSING.since;
  const sinceKey = dayKeyInTz(since);
  const inCount = (c: { closingOwed: number | null; closingOwedDec?: number | null }) => c.closingOwed !== null || (c.closingOwedDec ?? null) !== null;
  const counted = clients.filter(inCount);
  const secured = await Promise.all(counted.map(async (c) => {
    const board = await periodBoard(c.id);
    const units = [...board.periods.flatMap((p) => p.units), ...board.pending];
    return units.filter((u) => {
      if (u.state === "cancelled") return false;
      // A row imported from an old agenda (no closing date, event already past) is history, not a new goal.
      if (!u.closedAt && u.eventDate && dayKeyInTz(u.eventDate) < sinceKey) return false;
      return (u.closedAt ?? u.createdAt) >= since;
    });
  }));
  const goalIds = secured.flat().map((u) => u.goalId).filter((x): x is string => !!x);
  const isStrategist = countsAsStrategist;
  const closers = new Map((goalIds.length ? await db.deliverable.findMany({ where: { id: { in: goalIds } }, select: { id: true, closedBy: { select: { id: true, name: true, role: true, email: true } }, assignee: { select: { id: true, name: true, role: true, email: true } } } }) : []).map((g) => [g.id, isStrategist(g.closedBy) ? g.closedBy! : isStrategist(g.assignee) ? g.assignee! : null]));
  const team = new Map<string, { id: string | null; name: string; goals: number }>();
  const all: ClosingRow[] = counted.map((c, i) => {
    const m = new Map<string, number>();
    let closed = 0;
    for (const u of secured[i]) {
      const closer = (u.goalId ? closers.get(u.goalId) : null) ?? null;
      const who = closer?.name ?? "Sin estratega";
      m.set(who, (m.get(who) ?? 0) + u.weight);
      const t = team.get(closer?.id ?? "") ?? { id: closer?.id ?? null, name: who, goals: 0 };
      t.goals += u.weight;
      team.set(closer?.id ?? "", t);
      closed += u.weight;
    }
    const owedNov = c.closingOwed ?? 0;
    const owedDec = c.closingOwedDec ?? 0;
    const owed = owedNov + owedDec;
    // New goals pay November first; only what is left over counts for December.
    const advancedDec = Math.min(owedDec, Math.max(0, closed - owedNov));
    return { id: c.id, name: c.name, owed, closed, pending: Math.max(0, owed - closed), owedNov, pendingNov: Math.max(0, owedNov - closed), owedDec, pendingDec: owedDec - advancedDec, advancedDec, billKey: c.closingBillKey ?? null, note: c.closingNote, hold: c.closingHold, strategists: [...m.entries()].map(([name, goals]) => ({ name, goals })).sort((a, b) => b.goals - a.goals) };
  });
  const rows = all.filter((r) => !r.hold);
  rows.sort((a, b) => b.pending - a.pending || b.owed - a.owed || a.name.localeCompare(b.name, "es"));
  const todayKey = dayKeyInTz(now);
  const daysTo = (key: string) => Math.max(0, daysBetween(todayKey, key));
  const daysLeft = daysTo(GOAL_CLOSING.dueKey);
  const sum = (f: (r: ClosingRow) => number, of: ClosingRow[] = rows) => of.reduce((n, r) => n + f(r), 0);
  const open = rows.filter((r) => !r.billKey);
  const waiting = rows.filter((r) => !!r.billKey);
  const decOf = (of: ClosingRow[]) => ({ owed: sum((r) => r.owedDec, of), closed: sum((r) => r.advancedDec, of), pending: sum((r) => r.pendingDec, of) });
  return {
    rows,
    onHold: all.filter((r) => r.hold),
    uncounted: clients.filter((c) => !inCount(c)).map((c) => ({ id: c.id, name: c.name })),
    split: clients.some((c) => (c.closingOwedDec ?? null) !== null),
    phase: todayKey <= GOAL_CLOSING.novDueKey ? "nov" : "dec",
    nov: { owed: sum((r) => r.owedNov), closed: sum((r) => Math.min(r.closed, r.owedNov)), pending: sum((r) => r.pendingNov), daysLeft: daysTo(GOAL_CLOSING.novDueKey) },
    decOpen: decOf(open),
    decWaiting: decOf(waiting),
    owed: rows.reduce((n, r) => n + r.owed, 0),
    // Only what counts against a client's own number (a client that over-delivers does not cover another's).
    closed: rows.reduce((n, r) => n + Math.min(r.closed, r.owed), 0),
    pending: rows.reduce((n, r) => n + r.pending, 0),
    daysLeft,
    byStrategist: [...team.values()].sort((a, b) => b.goals - a.goals),
  };
}

export type StrategistDue = {
  /** Their fixed number from GOAL_CLOSING.personal.since to the closing date. */
  quota: number;
  closed: number;
  missing: number;
  /** Only that person and Esther may see it. */
  isPrivate: boolean;
};

/**
 * Each strategist's own number until the closing date (Esther, Dec 4 2026 — it replaces the weekly share): a fixed
 * quota per person (GOAL_CLOSING.personal.quotas) minus the goals they secured since it was set. A goal counts for
 * whoever closed it (else its assignee) once it enters the count after that moment: closed after it, or registered
 * after it with an earlier closing day. Once the clients are split among them (ClosingShare), a person's number is
 * the sum of her parts, so it follows the clients when Esther changes one; the fixed quota is the fallback.
 */
export async function personalDue(): Promise<{ people: { id: string; name: string; closed: number; due: StrategistDue | null }[]; shared: { quota: number; closed: number; people: number }; closedByClient: Map<string, number> }> {
  const P = GOAL_CLOSING.personal;
  const people = await db.user.findMany({ where: { isActive: true, role: { in: STRATEGIST_ROLES } }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } });
  const goals = await db.deliverable.findMany({
    where: { status: { not: "CANCELLED" }, isInternal: false, OR: [{ closedAt: { gte: P.since } }, { createdAt: { gte: P.since }, closedAt: { gte: GOAL_CLOSING.since } }] },
    select: { clientId: true, goalValue: true, closedBy: { select: { id: true, role: true, email: true } }, assignee: { select: { id: true, role: true, email: true } } },
  });
  const closed = new Map<string, number>();
  /** "clientId|userId" → what that person closed for that client since the personal numbers were set. */
  const closedByClient = new Map<string, number>();
  for (const g of goals) {
    const who = countsAsStrategist(g.closedBy) ? g.closedBy!.id : countsAsStrategist(g.assignee) ? g.assignee!.id : null;
    if (!who) continue;
    closed.set(who, (closed.get(who) ?? 0) + (g.goalValue ?? 1));
    closedByClient.set(`${g.clientId}|${who}`, (closedByClient.get(`${g.clientId}|${who}`) ?? 0) + (g.goalValue ?? 1));
  }
  const parts = new Map((await db.closingShare.groupBy({ by: ["userId"], _sum: { goals: true } })).map((r) => [r.userId, r._sum.goals ?? 0]));
  const rows = people.map((p) => {
    const email = p.email.toLowerCase();
    const fixed = P.quotas[email];
    const quota = fixed !== undefined && !P.privateEmails.includes(email) && (parts.get(p.id) ?? 0) > 0 ? parts.get(p.id)! : fixed;
    const done = closed.get(p.id) ?? 0;
    return { id: p.id, name: p.name, closed: done, due: quota === undefined ? null : { quota, closed: done, missing: Math.max(0, quota - done), isPrivate: P.privateEmails.includes(email) } };
  });
  // The shared number: the people whose quota anyone may see (the 132 split in four).
  const open = rows.filter((r) => r.due && !r.due.isPrivate);
  return {
    people: rows.sort((a, b) => Number(!!b.due) - Number(!!a.due) || (b.due?.missing ?? 0) - (a.due?.missing ?? 0) || a.name.localeCompare(b.name, "es")),
    shared: { quota: open.reduce((n, r) => n + r.due!.quota, 0), closed: open.reduce((n, r) => n + Math.min(r.due!.closed, r.due!.quota), 0), people: open.length },
    closedByClient,
  };
}

export type ShareLine = { userId: string; name: string; remaining: number };
export type ClientShares = { lines: ShareLine[]; /** Pending goals of the client nobody has been given. */ unassigned: number };

/**
 * Who closes what, client by client (Esther, Dec 4 2026: "divide el total de metas… pero todos tienen que trabajar
 * a todos": every client's pending goals in equal parts among the strategists). Each stored
 * share (ClosingShare.goals) counts from GOAL_CLOSING.personal.since; what a person still has to close for a client is
 * that share minus what they closed for it since. When someone else closes a goal of the client (Esther, Verónica,
 * another strategist), the client's pending number drops and the largest remaining share drops with it, so the
 * shares of a client never add up to more than it still owes. Only people with a public personal number take part.
 */
export async function closingShares(board: ClosingBoard, due: Awaited<ReturnType<typeof personalDue>>): Promise<{ sharers: { id: string; name: string }[]; byClient: Map<string, ClientShares>; byUser: Map<string, { clientId: string; clientName: string; remaining: number }[]>; /** True once any client has been split. */ any: boolean }> {
  const sharers = due.people.filter((p) => p.due && !p.due.isPrivate).map((p) => ({ id: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const rows = sharers.length ? await db.closingShare.findMany({ where: { userId: { in: sharers.map((p) => p.id) } }, select: { clientId: true, userId: true, goals: true } }) : [];
  const stored = new Map(rows.map((r) => [`${r.clientId}|${r.userId}`, r.goals]));
  const byClient = new Map<string, ClientShares>();
  const byUser = new Map<string, { clientId: string; clientName: string; remaining: number }[]>(sharers.map((p) => [p.id, []]));
  for (const r of board.rows) {
    const lines = sharers.map((p) => ({ userId: p.id, name: p.name, remaining: Math.max(0, (stored.get(`${r.id}|${p.id}`) ?? 0) - (due.closedByClient.get(`${r.id}|${p.id}`) ?? 0)) }));
    let total = lines.reduce((n, l) => n + l.remaining, 0);
    while (total > r.pending) { const top = lines.reduce((a, b) => (b.remaining > a.remaining ? b : a)); top.remaining--; total--; }
    byClient.set(r.id, { lines: lines.filter((l) => l.remaining > 0), unassigned: Math.max(0, r.pending - total) });
    for (const l of lines) if (l.remaining > 0) byUser.get(l.userId)!.push({ clientId: r.id, clientName: r.name, remaining: l.remaining });
  }
  for (const list of byUser.values()) list.sort((a, b) => b.remaining - a.remaining || a.clientName.localeCompare(b.clientName, "es"));
  return { sharers, byClient, byUser, any: rows.length > 0 };
}
