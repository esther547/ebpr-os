/**
 * Calendar invitations for team members who act as runner (Esther, Nov 29 2026: "cuando me toque a mí ser runner,
 * ponerlo directamente en mi Google Calendar"). The notice email they already get carries an iCalendar invitation,
 * which Google Calendar adds by itself; a later change re-sends it (same UID, higher SEQUENCE) and a removal
 * cancels it. One calendar entry per pauta, named with its client.
 *
 * Only for the team (admins / strategists): the hired runners (role RUNNER) keep the subscribed feed of their
 * portal (/api/calendar?token=…), and would otherwise see every pauta twice.
 */
import { db } from "@/lib/db";
import { dayKeyInTz, addDaysKey } from "@/components/runners/miami-time";

const INVITE_ROLES = new Set(["SUPER_ADMIN", "STRATEGIST"]);
const TZ = "America/New_York";
const APP_URL = "https://os.ebpublicrelations.com";

export type CalendarPauta = {
  id: string;
  clientId: string | null;
  eventName: string;
  eventDate: Date;
  arrivalTime: Date | null;
  eventTime: Date | null;
  venueName: string | null;
  venueAddress: string | null;
  location: string | null;
  notes: string | null;
  internalNotes: string | null;
  createdBy?: { name: string; email: string; phone: string | null } | null;
};

export type RunnerInvite = { method: "REQUEST" | "CANCEL"; content: string };

const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const utcStamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const dateOnly = (dayKey: string) => dayKey.replace(/-/g, "");
const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });

/** RFC 5545: lines of at most 75 octets, continued with CRLF + space. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch, "utf8");
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/** Always grows, so Google takes each new version of the same event (and a cancellation) as the latest. */
const sequence = () => Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 1000);

/**
 * The invitation (or its cancellation) of one pauta for one person. Null when that person does not get calendar
 * invitations: not on the team, inactive, or no sender account configured.
 */
export async function buildRunnerInvite(runnerId: string | null | undefined, p: CalendarPauta, method: "REQUEST" | "CANCEL"): Promise<RunnerInvite | null> {
  const sender = (process.env.GMAIL_USER ?? "").trim();
  if (!runnerId || !sender) return null;
  const runner = await db.user.findUnique({ where: { id: runnerId }, select: { name: true, email: true, role: true, isActive: true } });
  if (!runner || !runner.isActive || !INVITE_ROLES.has(runner.role)) return null;
  const client = p.clientId ? (await db.client.findUnique({ where: { id: p.clientId }, select: { name: true } }))?.name ?? "" : "";

  // Same window as the runners' feed: from arrival (if set) to two hours after the event's hour. No hour at all = all day.
  const timed = !!(p.eventTime || p.arrivalTime);
  const main = p.eventTime ?? p.arrivalTime ?? p.eventDate;
  const start = p.arrivalTime && p.arrivalTime < main ? p.arrivalTime : main;
  const end = new Date(Math.max(main.getTime(), start.getTime()) + 2 * 60 * 60 * 1000);
  const day = dayKeyInTz(p.eventDate);

  const description = [
    client ? `Cliente: ${client}` : null,
    p.arrivalTime ? `Llegada: ${clock(p.arrivalTime)}` : null,
    p.eventTime ? `Hora: ${clock(p.eventTime)}` : null,
    p.venueName ? `Lugar: ${p.venueName}` : null,
    p.venueAddress ? `Dirección: ${p.venueAddress}` : null,
    p.internalNotes ? `Notas internas:\n${p.internalNotes}` : null,
    p.notes ? `Notas:\n${p.notes}` : null,
    p.createdBy ? `¿Dudas? Agendó ${p.createdBy.name}${p.createdBy.phone ? ` · ${p.createdBy.phone}` : ""}` : null,
    `${APP_URL}/runners/schedule?week=${day}`,
  ].filter(Boolean).join("\n");
  const location = [p.venueName, p.venueAddress || p.location].filter(Boolean).join(", ");
  // An invitation one sends to oneself is not added to the calendar: when the sender account is the runner's own,
  // the portal signs as organizer instead.
  const organizer = sender.toLowerCase() === runner.email.toLowerCase() ? "agenda@os.ebpublicrelations.com" : sender;

  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//EBPR OS//Runner invitation//ES",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:ebpr-runner-${p.id}-${runnerId}@os.ebpublicrelations.com`,
    `SEQUENCE:${sequence()}`,
    `DTSTAMP:${utcStamp(new Date())}`,
    ...(timed ? [`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`] : [`DTSTART;VALUE=DATE:${dateOnly(day)}`, `DTEND;VALUE=DATE:${dateOnly(addDaysKey(day, 1))}`]),
    `SUMMARY:${escapeText(`Runner: ${p.eventName}${client ? ` — ${client}` : ""}`)}`,
    `DESCRIPTION:${escapeText(description)}`,
    ...(location ? [`LOCATION:${escapeText(location)}`] : []),
    `ORGANIZER;CN=EB Public Relations:mailto:${organizer}`,
    `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE;CN=${runner.name.replace(/[;:,"]/g, " ")}:mailto:${runner.email}`,
    `STATUS:${method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return { method, content: lines.map(fold).join("\r\n") + "\r\n" };
}
