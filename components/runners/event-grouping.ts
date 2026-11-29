/** Client-side grouping of pautas that belong to the same event (see lib/event-groups.ts). */
import { formatInTz } from "./miami-time";

export type Grouped<T> = { a: T; members: T[]; clients: string[] };

type Groupable = { id: string; eventKey?: string; eventName: string; dayKey?: string; clientName?: string | null };

/** "TIK TOK BRUNCH" = "TikTok Brunch": letters and digits only, no accents. */
const nameKey = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "");

/**
 * One card per EVENT: the same event of the same day shows once, with the clients that go and each one's runner
 * (Esther, Nov 29 2026: "que no salga el mismo evento 7 veces por día"). Only pautas that are truly the same thing
 * merge: linked as one event (eventGroupId), same Miami day and the same name. Anything else stays its own card,
 * so different interviews that merely share a venue never become one "event" again (the Nov 4 2026 complaint).
 */
export function groupByEvent<T extends Groupable>(items: T[]): Grouped<T>[] {
  const order: string[] = [];
  const map = new Map<string, T[]>();
  for (const it of items) {
    const k = it.eventKey?.startsWith("g:") ? `${it.eventKey}|${it.dayKey ?? ""}|${nameKey(it.eventName)}` : `p:${it.id}`;
    if (!map.has(k)) { map.set(k, []); order.push(k); }
    map.get(k)!.push(it);
  }
  return order.map((k) => {
    const members = map.get(k)!;
    const clients = Array.from(new Set(members.map((m) => m.clientName).filter((n): n is string => !!n)));
    return { a: members[0], members, clients };
  });
}

const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

/** The hour of one client's own agenda line ("6:00 PM", or "llega 5:30 PM" when only the arrival is set). */
export function memberTime(m: { eventTime?: string | null; arrivalTime?: string | null }): string | null {
  if (m.eventTime) return formatInTz(m.eventTime, TIME);
  if (m.arrivalTime) return `llega ${formatInTz(m.arrivalTime, TIME)}`;
  return null;
}

/** True when the clients of one event do not all have the same hour: each line then shows its own. */
export function timesDiffer(members: { eventTime?: string | null; arrivalTime?: string | null }[]): boolean {
  return new Set(members.map((m) => memberTime(m) ?? "")).size > 1;
}

/**
 * The lines of an event card: one per client. A client with two pautas at the same event (same runner, same hour)
 * is one line marked "×2" instead of the same name twice.
 */
export function memberLines<T extends { id: string; clientName?: string | null; eventTime?: string | null; arrivalTime?: string | null; runner?: { id: string; name: string } | null }>(members: T[]): { m: T; count: number }[] {
  const lines = new Map<string, { m: T; count: number }>();
  for (const m of members) {
    const k = `${m.clientName ?? m.id}|${m.runner?.id ?? ""}|${memberTime(m) ?? ""}`;
    const line = lines.get(k);
    if (line) line.count++; else lines.set(k, { m, count: 1 });
  }
  return [...lines.values()];
}

/** "Casa D, Ana Vélez y 2 más" */
export function clientsLabel(clients: string[], max = 3): string {
  if (clients.length <= max) return clients.join(", ");
  return `${clients.slice(0, max).join(", ")} y ${clients.length - max} más`;
}
