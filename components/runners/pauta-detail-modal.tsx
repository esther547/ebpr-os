"use client";

import { CalendarPlus, Clock, MapPin, User, Users, FileText, Lock, Pencil, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Badge, statusTone, humanize } from "@/components/ui/badge";
import { Button } from "@/components/ui/form-field";
import { formatDayKey, formatInTz, isDateOnly } from "@/components/runners/miami-time";
import { googleCalendarUrl } from "@/lib/calendar-links";
import type { ScheduleAssignment } from "./runner-schedule-view";
import { memberTime, timesDiffer } from "./event-grouping";
import { RunnerBriefing } from "./runner-briefing";

const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

/** The distinct texts of a field across the clients of one event; each one says whose it is when they differ. */
function mergedNotes(members: ScheduleAssignment[], field: "internalNotes" | "notes"): string | null {
  const byText = new Map<string, string[]>();
  for (const m of members) {
    const text = (m[field] ?? "").trim();
    if (text) byText.set(text, [...(byText.get(text) ?? []), m.clientName ?? "Cliente"]);
  }
  if (!byText.size) return null;
  if (byText.size === 1) return [...byText.keys()][0];
  return [...byText.entries()].map(([text, who]) => `${who.join(", ")}:\n${text}`).join("\n\n");
}

/**
 * Everything about one pauta, including the internal notes (contacts) — runners asked to see them.
 * For an event several clients go to (`members`), it lists each client with their runner; the team can
 * edit or remove one client's pauta from here.
 */
export function PautaDetailModal({ pauta, members, onClose, onEdit, onDelete }: { pauta: ScheduleAssignment | null; members?: ScheduleAssignment[]; onClose: () => void; onEdit?: (m: ScheduleAssignment) => void; onDelete?: (m: ScheduleAssignment) => void }) {
  const p = pauta;
  const group = p && members && members.length > 1 ? members : null;
  const showTimes = group ? timesDiffer(group) : false;
  const internalNotes = p ? (group ? mergedNotes(group, "internalNotes") : p.internalNotes) : null;
  const notes = p ? (group ? mergedNotes(group, "notes") : p.notes) : null;
  const needsRunner = p ? (group ? group.some((m) => !m.runnerId) : !p.runnerId) : false;
  return (
    <Modal open={!!p} onOpenChange={(o) => !o && onClose()} title={p?.eventName ?? ""} description={group ? `${new Set(group.map((m) => m.clientName ?? m.id)).size} clientes en este evento` : p?.clientName ?? undefined}>
      {p && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={needsRunner ? "danger" : statusTone(p.status)} dot>{needsRunner ? "Needs runner" : humanize(p.status)}</Badge>
            {p.itemType && <Badge tone="outline" size="xs">{p.itemType}</Badge>}
          </div>

          <dl className="space-y-2 text-sm">
            <div className="flex items-start gap-2">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
              <div>
                <p className="font-medium text-ink-primary">{formatDayKey(p.dayKey, "EEEE, MMMM d")}</p>
                {/* Clients with different hours: each one's hour is on its own line below. */}
                <p className={showTimes ? "hidden" : "text-ink-secondary"}>
                  {p.arrivalTime && <>Arrive {formatInTz(p.arrivalTime, TIME)} · </>}
                  {p.eventTime ? <>On Air {formatInTz(p.eventTime, TIME)}</> : !p.arrivalTime ? (isDateOnly(p.eventDate) ? "Time TBD" : formatInTz(p.eventDate, TIME)) : null}
                </p>
              </div>
            </div>
            {(p.venueName || p.venueAddress || p.location) && (
              <div className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
                <div>
                  {p.venueName && <p className="font-medium text-ink-primary">{p.venueName}</p>}
                  {p.venueAddress && <p className="text-ink-secondary">{p.venueAddress}</p>}
                  {!p.venueName && !p.venueAddress && p.location && <p className="text-ink-secondary">{p.location}</p>}
                </div>
              </div>
            )}
            {!group && (
              <div className="flex items-start gap-2">
                <User className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
                <p className="text-ink-secondary">{p.runner ? <>Runner: <span className="font-medium text-ink-primary">{p.runner.name}</span>{p.autoAssigned ? " · auto" : ""}</> : "Nadie asignado todavía"}</p>
              </div>
            )}
            {p.scheduledBy && (
              <div className="flex items-start gap-2">
                <User className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
                <p className="text-ink-secondary">¿Dudas? Agendó <span className="font-medium text-ink-primary">{p.scheduledBy.name}</span>{p.scheduledBy.phone && <> · <a href={`https://wa.me/${p.scheduledBy.phone.replace(/\D/g, "")}`} className="underline underline-offset-2" target="_blank" rel="noopener noreferrer">{p.scheduledBy.phone}</a></>} · <a href={`mailto:${p.scheduledBy.email}`} className="underline underline-offset-2">{p.scheduledBy.email}</a></p>
              </div>
            )}
          </dl>

          {group && (
            <div className="rounded-lg border border-border p-3">
              <p className="mb-1.5 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-ink-muted"><Users className="h-3 w-3" /> Clientes que asisten y su runner</p>
              <ul className="divide-y divide-border/60">
                {group.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                    <span className="min-w-0">
                      <span className="font-medium text-ink-primary">{m.clientName ?? "Cliente"}</span>
                      {showTimes && memberTime(m) && <span className="text-ink-muted"> · {memberTime(m)}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <span className={m.runner ? "text-ink-secondary" : "font-medium text-red-600"}>{m.runner ? m.runner.name : "sin runner"}</span>
                      {onEdit && <Button type="button" variant="ghost" size="icon-sm" aria-label={`Editar la pauta de ${m.clientName ?? "este cliente"}`} title="Editar la pauta de este cliente" onClick={() => onEdit(m)}><Pencil className="h-3.5 w-3.5" /></Button>}
                      {onDelete && <Button type="button" variant="ghost" size="icon-sm" aria-label={`Eliminar la pauta de ${m.clientName ?? "este cliente"}`} title="Quitar a este cliente del evento (elimina su pauta)" onClick={() => onDelete(m)}><Trash2 className="h-3.5 w-3.5" /></Button>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <RunnerBriefing members={group ?? [p]} />

          {internalNotes && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-sm">
              <p className="mb-1 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-amber-800"><Lock className="h-3 w-3" /> Notas internas · contactos (nunca las ve el cliente)</p>
              <p className="whitespace-pre-line break-words text-ink-primary">{internalNotes}</p>
            </div>
          )}
          {notes && (
            <div className="rounded-lg bg-surface-1 p-3 text-sm">
              <p className="mb-1 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-ink-muted"><FileText className="h-3 w-3" /> Notas</p>
              <p className="whitespace-pre-line break-words text-ink-secondary">{notes}</p>
            </div>
          )}

          <Button asChild variant="secondary" size="lg" leftIcon={<CalendarPlus className="h-4 w-4" />} className="h-11 w-full">
            <a href={googleCalendarUrl(p)} target="_blank" rel="noopener noreferrer">Agregar a Google Calendar</a>
          </Button>
        </div>
      )}
    </Modal>
  );
}
