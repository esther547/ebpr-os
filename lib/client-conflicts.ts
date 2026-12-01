/**
 * Conflicts on a CLIENT's agenda (Esther, Nov 30 2026: "cuando exista conflicto manda un email warning
 * al encargado"). Two kinds, both only for pautas from today on:
 *
 *   travel  — a pauta falls on a day the client is travelling (Disponibilidad y viajes) and nothing
 *             says it happens in that place (e.g. an appearance in Miami while she is in New York);
 *   overlap — two different pautas of the same client the same day, in different places, whose hours overlap.
 *
 * Who is told: the client's encargado (Client.leadId). Without one: the strategists who own the pautas
 * involved (goal owner, else who scheduled it); without any: the admins. The person who just caused the
 * conflict on screen is not emailed about their own change. Each conflict is told once per person
 * (deduped by the in-app notification's link), so the nightly sweep never repeats itself.
 */
import { db } from "@/lib/db";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { APP_URL } from "@/lib/runner-notify";
import { addDaysKey, dayKeyInTz } from "@/components/runners/miami-time";

const TZ = "America/New_York";
const TEAM_ROLES = ["SUPER_ADMIN", "STRATEGIST"];
const fmtDayKey = (key: string) => new Date(`${key}T12:00:00.000Z`).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const fmtShortKey = (key: string) => new Date(`${key}T12:00:00.000Z`).toLocaleDateString("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtTime = (d: Date | null) => (d ? d.toLocaleTimeString("es-ES", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: TZ }) : null);
const esc = (v: string | null | undefined) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

type PautaRow = {
  id: string; eventName: string; eventDate: Date; eventTime: Date | null; arrivalTime: Date | null;
  location: string | null; venueName: string | null; venueAddress: string | null;
  createdById: string | null; deliverableId: string | null;
};

export type ClientConflict = {
  /** Stable id of the conflict (used to tell each person only once). */
  key: string;
  kind: "travel" | "overlap";
  clientId: string;
  clientName: string;
  dayKey: string;
  /** One line a person can act on. */
  text: string;
  /** The other things the client has that day, for context. */
  sameDay: string[];
  pautaIds: string[];
};

const placeOf = (p: PautaRow) => [p.venueName, p.venueAddress, p.location].map((v) => (v ?? "").trim()).filter((v) => v && v !== "-")[0] ?? null;
const lineOf = (p: PautaRow) => `«${p.eventName}»${fmtTime(p.eventTime) ? ` · ${fmtTime(p.eventTime)}` : " · sin hora"}${placeOf(p) ? ` · ${placeOf(p)}` : " · lugar sin definir"}`;

/** Does the pauta say it happens where the client is travelling? Any meaningful word of the place is enough. */
function inPlace(p: PautaRow, place: string): boolean {
  const text = ` ${norm([p.location, p.venueName, p.venueAddress].join(" "))} `;
  const full = norm(place);
  if (!full) return true;
  if (text.includes(` ${full} `)) return true;
  return full.split(" ").filter((w) => w.length >= 4).some((w) => text.includes(` ${w} `));
}

/** Every open conflict on a client's agenda from today on. */
export async function findClientConflicts(clientId: string, now: Date = new Date()): Promise<ClientConflict[]> {
  const todayKey = dayKeyInTz(now);
  const [client, pautas, windows] = await Promise.all([
    db.client.findUnique({ where: { id: clientId }, select: { id: true, name: true } }),
    db.runnerAssignment.findMany({
      where: { clientId, isProposal: false, status: { in: ["SCHEDULED", "CONFIRMED"] }, eventDate: { gte: new Date(`${addDaysKey(todayKey, -1)}T00:00:00.000Z`) } },
      select: { id: true, eventName: true, eventDate: true, eventTime: true, arrivalTime: true, location: true, venueName: true, venueAddress: true, createdById: true, deliverableId: true },
      orderBy: { eventDate: "asc" },
    }),
    db.clientAvailability.findMany({ where: { clientId, kind: "TRAVEL", endDate: { gte: new Date(`${todayKey}T00:00:00.000Z`) } }, select: { id: true, startDate: true, endDate: true, location: true } }),
  ]);
  if (!client) return [];
  const upcoming = pautas.filter((p) => dayKeyInTz(p.eventTime ?? p.eventDate) >= todayKey);
  const byDay = new Map<string, PautaRow[]>();
  for (const p of upcoming) {
    const k = dayKeyInTz(p.eventTime ?? p.eventDate);
    byDay.set(k, [...(byDay.get(k) ?? []), p]);
  }
  const out: ClientConflict[] = [];
  const others = (dayKey: string, skip: string[]) => (byDay.get(dayKey) ?? []).filter((p) => !skip.includes(p.id)).map(lineOf);

  // Travelling: the pauta is somewhere else (or nowhere in particular) on a travel day.
  for (const w of windows) {
    const place = w.location?.trim();
    if (!place) continue; // without a place there is nothing to compare against
    const startKey = w.startDate.toISOString().slice(0, 10);
    const endKey = w.endDate.toISOString().slice(0, 10);
    for (const p of upcoming) {
      const dayKey = dayKeyInTz(p.eventTime ?? p.eventDate);
      if (dayKey < startKey || dayKey > endKey || inPlace(p, place)) continue;
      out.push({
        key: `t:${p.id}:${w.id}`, kind: "travel", clientId, clientName: client.name, dayKey,
        text: `${lineOf(p)} cae el ${fmtDayKey(dayKey)}, cuando está de viaje en ${place} (${fmtShortKey(startKey)} – ${fmtShortKey(endKey)}).`,
        sameDay: others(dayKey, [p.id]), pautaIds: [p.id],
      });
    }
  }

  // Overlap: two different pautas the same day at overlapping hours (arrival → one hour after the start).
  const HOUR = 60 * 60 * 1000;
  for (const [dayKey, list] of byDay) {
    const timed = list.filter((p) => p.eventTime);
    for (let i = 0; i < timed.length; i++) for (let j = i + 1; j < timed.length; j++) {
      const a = timed[i], b = timed[j];
      if (norm(a.eventName) === norm(b.eventName)) continue; // the same event entered twice (two recordings) is not a clash
      if (placeOf(a) && norm(placeOf(a)) === norm(placeOf(b))) continue; // back-to-back segments at the same place are one visit
      const aStart = (a.arrivalTime ?? a.eventTime!).getTime(), aEnd = a.eventTime!.getTime() + HOUR;
      const bStart = (b.arrivalTime ?? b.eventTime!).getTime(), bEnd = b.eventTime!.getTime() + HOUR;
      if (!(aStart < bEnd && bStart < aEnd)) continue;
      out.push({
        key: `o:${[a.id, b.id].sort().join(",")}`, kind: "overlap", clientId, clientName: client.name, dayKey,
        text: `El ${fmtDayKey(dayKey)} se cruzan ${lineOf(a)} y ${lineOf(b)}.`,
        sameDay: others(dayKey, [a.id, b.id]), pautaIds: [a.id, b.id],
      });
    }
  }
  return out;
}

/** Who answers for a conflict: the client's encargado; else the strategists who own the pautas; else the admins. */
async function recipientsFor(c: ClientConflict): Promise<{ id: string; name: string; email: string }[]> {
  const active = { isActive: true, role: { in: TEAM_ROLES as never[] } };
  const client = await db.client.findUnique({ where: { id: c.clientId }, select: { lead: { select: { id: true, name: true, email: true, isActive: true } } } });
  if (client?.lead?.isActive) return [{ id: client.lead.id, name: client.lead.name, email: client.lead.email }];
  const pautas = await db.runnerAssignment.findMany({ where: { id: { in: c.pautaIds } }, select: { createdById: true, deliverableId: true } });
  const goalIds = pautas.map((p) => p.deliverableId).filter((id): id is string => !!id);
  const goals = goalIds.length ? await db.deliverable.findMany({ where: { id: { in: goalIds } }, select: { id: true, assigneeId: true } }) : [];
  const ownerIds = new Set<string>();
  for (const p of pautas) {
    const owner = (p.deliverableId ? goals.find((g) => g.id === p.deliverableId)?.assigneeId : null) ?? p.createdById;
    if (owner) ownerIds.add(owner);
  }
  const owners = ownerIds.size ? await db.user.findMany({ where: { id: { in: [...ownerIds] }, ...active }, select: { id: true, name: true, email: true } }) : [];
  if (owners.length) return owners;
  return db.user.findMany({ where: { isActive: true, role: "SUPER_ADMIN" }, select: { id: true, name: true, email: true } });
}

function emailHtml(firstName: string, items: ClientConflict[]): string {
  const byClient = new Map<string, ClientConflict[]>();
  for (const c of items) byClient.set(c.clientId, [...(byClient.get(c.clientId) ?? []), c]);
  const blocks = [...byClient.values()].map((list) => {
    const rows = list.map((c) => `<li style="margin-bottom:10px">${esc(c.text)}${c.sameDay.length ? `<div style="margin-top:4px;font-size:13px;color:#6b7280">Ese día también tiene: ${c.sameDay.map(esc).join("; ")}</div>` : ""}</li>`).join("");
    return `<p style="font-size:15px;font-weight:600;margin:18px 0 6px">${esc(list[0].clientName)}</p><ul style="font-size:14px;margin:0 0 6px;padding-left:18px">${rows}</ul><p style="font-size:13px;margin:0 0 4px"><a href="${APP_URL}/clients/${list[0].clientId}/agenda" style="color:#0a0a0a">Abrir su agenda</a></p>`;
  }).join("");
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1a1a1a">
<div style="max-width:600px;margin:0 auto;background:#fff">
  <div style="background:#0a0a0a;color:#fff;padding:22px 28px"><div style="font-size:16px;font-weight:600;letter-spacing:2px">EB PUBLIC RELATIONS</div><div style="font-size:12px;color:#999;margin-top:4px">Conflicto en la agenda</div></div>
  <div style="padding:26px 28px">
    <p style="font-size:14px;margin:0 0 6px">Hola ${esc(firstName)}, hay ${items.length === 1 ? "un conflicto" : `${items.length} conflictos`} de agenda que revisar:</p>
    ${blocks}
    <p style="margin-top:20px;font-size:13px;color:#6b7280">Qué hacer: confirma con la clienta o el cliente a cuál asiste y mueve, cancela o corrige la otra pauta en su agenda. Este aviso llega una sola vez por conflicto.</p>
  </div>
</div></body></html>`;
}

export type ConflictWarnReport = { found: number; fresh: number; emails: { to: string; conflicts: number }[]; conflicts: ClientConflict[] };

/**
 * Check these clients and tell whoever is in charge about every conflict they have not been told about.
 * `actorId` = the person whose change triggered the check (they are not emailed about it).
 */
export async function warnClientConflicts(clientIds: (string | null | undefined)[], opts: { actorId?: string | null; dryRun?: boolean } = {}): Promise<ConflictWarnReport> {
  const ids = [...new Set(clientIds.filter((id): id is string => !!id))];
  const report: ConflictWarnReport = { found: 0, fresh: 0, emails: [], conflicts: [] };
  const perPerson = new Map<string, { name: string; email: string; items: ClientConflict[] }>();
  for (const clientId of ids) {
    const conflicts = await findClientConflicts(clientId);
    report.found += conflicts.length;
    report.conflicts.push(...conflicts);
    for (const c of conflicts) {
      for (const r of await recipientsFor(c)) {
        if (r.id === opts.actorId) continue;
        const link = `/clients/${c.clientId}/agenda?conflict=${encodeURIComponent(c.key)}`;
        const told = await db.notification.findFirst({ where: { userId: r.id, type: "client_conflict", link }, select: { id: true } });
        if (told) continue;
        report.fresh++;
        const bucket = perPerson.get(r.id) ?? { name: r.name, email: r.email, items: [] };
        bucket.items.push(c);
        perPerson.set(r.id, bucket);
        if (!opts.dryRun) await db.notification.create({ data: { userId: r.id, type: "client_conflict", title: `Conflicto de agenda: ${c.clientName}`, message: c.text, link } });
      }
    }
  }
  for (const { name, email, items } of perPerson.values()) {
    const clients = [...new Set(items.map((i) => i.clientName))];
    report.emails.push({ to: email, conflicts: items.length });
    if (opts.dryRun || !isEmailConfigured()) continue;
    await sendEmail({
      to: email,
      subject: `Conflicto de agenda: ${clients.join(", ")}`,
      html: emailHtml(name.trim().split(/\s+/)[0], items),
      text: items.map((i) => `${i.clientName}: ${i.text}${i.sameDay.length ? ` Ese día también tiene: ${i.sameDay.join("; ")}` : ""}`).join("\n\n"),
    }).catch((err) => console.error("warnClientConflicts email:", err));
  }
  return report;
}

/** Nightly: every active client with something on the agenda from today on. */
export async function sweepClientConflicts(opts: { dryRun?: boolean } = {}): Promise<ConflictWarnReport> {
  const todayKey = dayKeyInTz(new Date());
  const rows = await db.runnerAssignment.findMany({
    where: { clientId: { not: null }, status: { in: ["SCHEDULED", "CONFIRMED"] }, eventDate: { gte: new Date(`${addDaysKey(todayKey, -1)}T00:00:00.000Z`) }, },
    select: { clientId: true },
    distinct: ["clientId"],
  });
  return warnClientConflicts(rows.map((r) => r.clientId), opts);
}
