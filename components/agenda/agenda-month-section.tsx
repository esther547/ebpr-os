"use client";

import { format } from "date-fns";
import { TableWrap, Table, Th, Td } from "@/components/ui/table";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { SectionHeader } from "@/components/layout/header";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, Pencil, UserPlus, Check, XCircle, Layers, Star, Trash2, ChevronUp, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuDots, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { ConfirmModal, Modal } from "@/components/ui/modal";
import { Button, Textarea, FormGroup, FormActions } from "@/components/ui/form-field";
import { useToast } from "@/components/ui/toast";
import { apiErrorMessage } from "@/lib/form-helpers";
import { EditAgendaItemModal } from "./edit-agenda-item-modal";
import { clock, type VoiceNoteRef } from "@/lib/voice-note-limits";

type AgendaItem = {
  id: string;
  eventName?: string | null;
  eventDate: Date | string;
  arrivalTime: Date | string | null;
  eventTime: Date | string | null;
  venueName: string | null;
  venueAddress: string | null;
  itemType: string | null;
  accompanistCount: number | null;
  agendaSequence: number | null;
  status: string;
  notes: string | null;
  internalNotes?: string | null;
  voiceNote?: VoiceNoteRef | null;
  runner: { id: string; name: string } | null;
  /** Service-period data (lib/service-periods.ts). */
  unitState?: "scheduled" | "closed_pending" | "executed" | "cancelled" | "no_show";
  /** Cancelled last minute by the client: shown as "No asistió", still counts. */
  cancelLastMinute?: boolean;
  periodId?: string | null;
  coversPeriod?: boolean;
  periodNote?: string | null;
  /** Goals this pauta is worth (1 by default). */
  goalValue?: number;
  /** No closing date on record: the period is a placement to confirm. */
  needsReview?: boolean;
  /** A proposal from the doc ("Pending"): not confirmed, does not count. */
  isProposal?: boolean;
  /** An extra: on the agenda, worth 0 goals. */
  noGoal?: boolean;
  /** Standout achievement: "GOLD". */
  isGold?: boolean;
};

export type PeriodOption = { id: string; number: number; label: string; target: number };

type Props = {
  monthNumber: number;
  monthLabel?: string;
  /** Goals this service month should hold (client.monthlyTarget). */
  target?: number;
  items: AgendaItem[];
  runners?: { id: string; name: string; role?: string }[];
  clientId?: string;
  canEdit?: boolean;
  /** When given, each row gets a period selector and the "covers the period" action. */
  periods?: PeriodOption[];
  /** Custom title/description (period board); defaults to "Mes N". */
  title?: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** Hide the header entirely (e.g. inside a period card that has its own). */
  hideHeader?: boolean;
};

const UNIT_STATE: Record<string, { label: string; tone: BadgeTone }> = {
  scheduled: { label: "Programada", tone: "neutral" },
  closed_pending: { label: "Cerrada · pendiente de ejecución", tone: "warning" },
  executed: { label: "Ejecutada", tone: "success" },
  cancelled: { label: "Cancelada", tone: "danger" },
  no_show: { label: "No asistió – Cancelación last minute", tone: "warning" },
};

const STATUS_TONES: Record<string, BadgeTone> = {
  SCHEDULED: "neutral",
  CONFIRMED: "warning",
  IN_PROGRESS: "info",
  COMPLETED: "success",
  CANCELLED: "danger",
};

const STATUS_LABELS: Record<string, string> = {
  SCHEDULED: "Goal",
  CONFIRMED: "Confirmed",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Done",
  CANCELLED: "Cancelled",
};

export function AgendaMonthSection({ monthNumber, monthLabel, target = 0, items, runners = [], clientId, canEdit = true, periods, title, description, actions, hideHeader = false }: Props) {
  // Items arrive in report order (lib/agenda-months.ts); the number is the row's place in its MES.
  const sorted = items;
  const router = useRouter();
  const { toast } = useToast();
  const [moving, setMoving] = useState(false);
  // ▲▼: the team orders the rows of a block by hand; the order is stored as agendaSequence (1..n) and
  // followed by the portal, the client view and the Google Doc.
  const canReorder = canEdit && !!clientId && !!periods && sorted.length > 1;
  async function move(index: number, dir: -1 | 1) {
    if (!clientId) return;
    const j = index + dir; if (j < 0 || j >= sorted.length) return;
    const order = [...sorted]; [order[index], order[j]] = [order[j], order[index]];
    setMoving(true);
    try {
      for (const [i, it] of order.entries()) {
        if (it.agendaSequence === i + 1) continue;
        const res = await fetch(`/api/clients/${clientId}/agenda/${it.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agendaSequence: i + 1 }) });
        if (!res.ok) { toast({ title: "No se pudo reordenar", variant: "error" }); return; }
      }
      router.refresh();
    } finally { setMoving(false); }
  }

  return (
    <section>
      {!hideHeader && (
        <SectionHeader
          title={title ?? `Mes ${monthNumber}`}
          description={description ?? monthLabel}
          actions={
            actions ?? (
              <span className={`tabular text-xs font-medium ${target > 0 && items.length >= target ? "text-emerald-700" : "text-ink-muted"}`}>
                {target > 0 ? `${items.length} de ${target} metas` : `${items.length} items`}
              </span>
            )
          }
        />
      )}

      <TableWrap>
        <Table>
          <thead>
            <tr>
              <Th className="w-10">#</Th>
              <Th>Date</Th>
              <Th>Arrival / Time</Th>
              <Th>Venue</Th>
              <Th>Item</Th>
              <Th>PR Runner</Th>
              <Th>Status</Th>
              {periods && <Th>Período</Th>}
              {periods && <Th>Vale</Th>}
              {canEdit && clientId && <Th className="w-44 text-right">Acciones</Th>}
            </tr>
          </thead>
          <tbody>
            {(() => {
              // Goal numbers run through the block: an activity worth k goals takes k consecutive numbers.
              let next = 1;
              return sorted.map((item, index) => {
                const v = periods ? Math.max(item.coversPeriod ? target : item.goalValue ?? 1, 1) : 1;
                const first = next; next += v;
                const label = v === 1 ? String(first) : `${first}–${first + v - 1}`;
                return <AgendaItemRow key={item.id} item={item} seq={first} seqLabel={label} clientId={canEdit ? clientId : undefined} runners={runners} periods={periods} patchClientId={clientId} reorder={canReorder ? { up: index > 0 ? () => void move(index, -1) : null, down: index < sorted.length - 1 ? () => void move(index, 1) : null, busy: moving } : undefined} />;
              });
            })()}
          </tbody>
        </Table>
      </TableWrap>
    </section>
  );
}

function AgendaItemRow({ item, seq, seqLabel, clientId, runners, periods, patchClientId, reorder }: { item: AgendaItem; seq: number; seqLabel?: string; clientId?: string; runners: { id: string; name: string; role?: string }[]; periods?: PeriodOption[]; patchClientId?: string; reorder?: { up: (() => void) | null; down: (() => void) | null; busy: boolean } }) {
  const router = useRouter();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<"COMPLETED" | "CANCELLED" | "LAST_MINUTE" | "DELETE" | null>(null);
  const [busy, setBusy] = useState(false);
  const [covers, setCovers] = useState(false);
  const [coverNote, setCoverNote] = useState(item.periodNote ?? "");

  async function patchPeriod(body: Record<string, unknown>) {
    const cid = patchClientId ?? clientId;
    if (!cid) return;
    const res = await fetch(`/api/clients/${cid}/agenda/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) { toast({ title: apiErrorMessage(data, "No se pudo guardar"), variant: "error" }); return; }
    router.refresh();
  }

  async function setStatus(status: "COMPLETED" | "CANCELLED" | "LAST_MINUTE") {
    if (!clientId) return;
    setBusy(true);
    try {
      const body = status === "LAST_MINUTE" ? { status: "CANCELLED", cancelLastMinute: true } : { status, cancelLastMinute: false };
      const res = await fetch(`/api/clients/${clientId}/agenda/${item.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toast({ title: apiErrorMessage(data, "No se pudo actualizar"), variant: "error" }); return; }
      toast({ title: status === "COMPLETED" ? "Pauta completada" : status === "LAST_MINUTE" ? "Registrada como cancelación last minute del cliente" : "Pauta cancelada", variant: "success" });
      router.refresh();
    } finally { setBusy(false); setConfirm(null); }
  }

  async function remove() {
    if (!clientId) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/clients/${clientId}/agenda/${item.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toast({ title: apiErrorMessage(data, "No se pudo eliminar"), variant: "error" }); return; }
      toast({ title: "Pauta eliminada de la agenda", variant: "success" });
      router.refresh();
    } finally { setBusy(false); setConfirm(null); }
  }

  const needsRunner =
    !item.runner && (item.status === "SCHEDULED" || item.status === "CONFIRMED");
  const date = new Date(item.eventDate);
  const arrivalTime = item.arrivalTime ? new Date(item.arrivalTime) : null;
  const eventTime = item.eventTime ? new Date(item.eventTime) : null;

  return (
    <tr className={needsRunner ? "bg-red-50/40" : undefined}>
      <Td numeric className="text-xs font-semibold text-ink-muted">
        <div className="flex items-center gap-1">
          <span>{seqLabel ?? seq}</span>
          {reorder && (
            <span className="flex flex-col">
              <button type="button" aria-label="Subir" title="Subir" disabled={!reorder.up || reorder.busy} onClick={reorder.up ?? undefined} className="text-ink-muted hover:text-ink-primary disabled:opacity-20"><ChevronUp className="h-3 w-3" /></button>
              <button type="button" aria-label="Bajar" title="Bajar" disabled={!reorder.down || reorder.busy} onClick={reorder.down ?? undefined} className="text-ink-muted hover:text-ink-primary disabled:opacity-20"><ChevronDown className="h-3 w-3" /></button>
            </span>
          )}
        </div>
      </Td>

      <Td>
        <p className="text-xs font-semibold text-ink-primary">{format(date, "EEE")}</p>
        <p className="tabular text-xs text-ink-secondary">{format(date, "MM/dd/yy")}</p>
      </Td>

      <Td>
        {arrivalTime && (
          <p className="tabular text-2xs text-ink-muted">Llegada: {format(arrivalTime, "h:mm a")}</p>
        )}
        <p className="tabular text-xs font-medium text-ink-primary">
          {eventTime ? format(eventTime, "h:mm a") : "—"}
        </p>
      </Td>

      <Td className="max-w-[200px]">
        {item.venueName ? (
          <>
            <p className="truncate text-xs font-medium text-ink-primary">{item.venueName}</p>
            {item.venueAddress && <p className="truncate text-2xs text-ink-muted">{item.venueAddress}</p>}
          </>
        ) : (
          <span className="text-xs text-ink-muted">—</span>
        )}
      </Td>

      <Td>
        <div className="flex flex-col items-start gap-1">
          {item.itemType && (
            <Badge size="xs" tone="outline" className="uppercase tracking-wide">
              {item.itemType}
            </Badge>
          )}
          <p className="text-xs font-medium text-ink-primary">{item.eventName || item.notes || "—"}</p>
          {item.eventName && item.notes && <p className="text-2xs text-ink-muted">{item.notes}</p>}
          {item.internalNotes && (
            <p className="text-2xs text-amber-800" title="Notas internas · el cliente nunca las ve">🔒 {item.internalNotes}</p>
          )}
          {item.voiceNote && (
            <p className="text-2xs text-ink-muted" title="Instrucciones para el runner: se escuchan en «Editar»">Nota de voz · {clock(item.voiceNote.seconds)}</p>
          )}
          {(item.accompanistCount ?? 0) > 0 && (
            <p className="text-2xs text-ink-muted">Acompañante +{item.accompanistCount}</p>
          )}
        </div>
      </Td>

      <Td>
        {item.runner ? (
          <div className="flex items-center gap-1.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-2 text-2xs font-semibold text-ink-secondary ring-1 ring-inset ring-border">
              {(item.runner.name?.[0] ?? "?").toUpperCase()}
            </span>
            <span className="text-xs text-ink-secondary">{item.runner.name.split(" ")[0]}</span>
          </div>
        ) : needsRunner ? (
          // Still open: the auto-scheduler (or the team) has to pick someone.
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-ink-muted">—</span>
            <Badge size="xs" tone="danger" dot>
              Needs runner
            </Badge>
          </div>
        ) : (
          <span className="text-xs text-ink-muted">—</span>
        )}
      </Td>

      <Td>
        {item.unitState ? (
          <div className="flex flex-col items-start gap-1">
            <Badge size="xs" tone={UNIT_STATE[item.unitState].tone} dot>{UNIT_STATE[item.unitState].label}</Badge>
            {item.coversPeriod && <span title={item.periodNote ?? undefined}><Badge size="xs" tone="purple">Cubre el período</Badge></span>}
            {!item.coversPeriod && (item.goalValue ?? 1) > 1 && <Badge size="xs" tone="purple">Vale {item.goalValue} metas</Badge>}
            {item.isGold && <span className="inline-flex items-center rounded-md bg-emerald-600 px-2 py-0.5 text-xs font-bold tracking-wide text-white">GOLD</span>}
            {item.isProposal && <Badge size="xs" tone="outline">Propuesta · no cuenta</Badge>}
            {item.noGoal && <span title="Está en la agenda, pero no cuenta como meta"><Badge size="xs" tone="outline">Extra · no cuenta</Badge></span>}
            {item.needsReview && !item.isProposal && <span title="No hay fecha de cierre registrada; el período es una ubicación por confirmar"><Badge size="xs" tone="warning">Sin fecha de cierre · revisar</Badge></span>}
          </div>
        ) : (
          <Badge size="xs" tone={STATUS_TONES[item.status] ?? "neutral"} dot>
            {item.status === "CANCELLED" && item.cancelLastMinute ? "No asistió – Cancelación last minute" : STATUS_LABELS[item.status] ?? item.status}
          </Badge>
        )}
      </Td>
      {periods && (
        <Td>
          {clientId ? (
            <select
              value={item.periodId ?? ""}
              onChange={(e) => void patchPeriod({ periodId: e.target.value || null })}
              aria-label="Período de servicio"
              className={`h-7 max-w-[150px] rounded-md border bg-white px-1.5 text-xs ${item.periodId ? "border-border text-ink-primary" : "border-dashed border-amber-400 text-amber-800"}`}
            >
              <option value="">Sin asignar</option>
              {periods.map((p) => <option key={p.id} value={p.id}>Mes {p.number} · {p.label}</option>)}
            </select>
          ) : (
            <span className="text-xs text-ink-secondary">{periods.find((p) => p.id === item.periodId) ? `Mes ${periods.find((p) => p.id === item.periodId)!.number}` : "—"}</span>
          )}
        </Td>
      )}
      {periods && (
        <Td>
          {item.noGoal ? (
            <span className="text-xs text-ink-muted" title="Extra: no cuenta como meta">—</span>
          ) : clientId ? (
            <select
              value={item.goalValue ?? 1}
              onChange={(e) => void patchPeriod({ goalValue: Number(e.target.value) })}
              aria-label="Metas que cubre esta pauta"
              title="Metas que cubre esta pauta"
              className={`h-7 rounded-md border bg-white px-1 text-xs tabular ${(item.goalValue ?? 1) > 1 ? "border-violet-300 font-semibold text-violet-800" : "border-border text-ink-secondary"}`}
            >
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          ) : (
            <span className="tabular text-xs text-ink-secondary">{item.goalValue ?? 1}</span>
          )}
        </Td>
      )}

      {clientId && (
        <Td align="right">
          <div className="flex items-center justify-end gap-0.5">
          <button type="button" aria-label="Editar pauta" title="Editar esta actividad" onClick={() => setEditing(true)} className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium text-ink-primary hover:bg-surface-2"><Pencil className="h-3.5 w-3.5" /> Editar</button>
          <button type="button" aria-label="Eliminar pauta" title="Borrar esta actividad de la agenda" onClick={() => setConfirm("DELETE")} className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" /> Eliminar</button>
          <DropdownMenu>
            <DropdownMenuDots label="Más acciones" />
            <DropdownMenuContent>
              <DropdownMenuItem icon={<Pencil />} onSelect={() => setEditing(true)}>Editar pauta</DropdownMenuItem>
              <DropdownMenuItem icon={<UserPlus />} onSelect={() => setEditing(true)}>{item.runner ? "Cambiar runner" : "Asignar runner"}</DropdownMenuItem>
              {periods && item.isProposal && (
                <DropdownMenuItem icon={<Check />} onSelect={() => void patchPeriod({ isProposal: false })}>Confirmar: ya es una oportunidad cerrada</DropdownMenuItem>
              )}
              {periods && item.needsReview && !item.isProposal && item.periodId && (
                <DropdownMenuItem icon={<Check />} onSelect={() => void patchPeriod({ periodId: item.periodId })}>Confirmar este período</DropdownMenuItem>
              )}
              {periods && !item.isProposal && (
                <DropdownMenuItem icon={<Ban />} onSelect={() => void patchPeriod({ noGoal: !item.noGoal })}>{item.noGoal ? "Contar como meta" : "No contar como meta (extra)"}</DropdownMenuItem>
              )}
              {periods && (
                <DropdownMenuItem icon={<Star />} onSelect={() => void patchPeriod({ isGold: !item.isGold })}>{item.isGold ? "Quitar GOLD" : "Marcar GOLD"}</DropdownMenuItem>
              )}
              {periods && (
                <DropdownMenuItem icon={<Layers />} onSelect={() => setCovers(true)}>
                  {item.coversPeriod ? "Quitar «cubre el período»" : "Marcar: cubre el período completo"}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {item.status !== "COMPLETED" && (
                <DropdownMenuItem icon={<Check />} onSelect={() => setConfirm("COMPLETED")}>Marcar completada</DropdownMenuItem>
              )}
              {!(item.status === "CANCELLED" && item.cancelLastMinute) && (
                <DropdownMenuItem icon={<XCircle />} onSelect={() => setConfirm("LAST_MINUTE")}>Cancelación last minute del cliente</DropdownMenuItem>
              )}
              {item.status !== "CANCELLED" && (
                <DropdownMenuItem icon={<XCircle />} destructive onSelect={() => setConfirm("CANCELLED")}>Cancelar pauta</DropdownMenuItem>
              )}
              <DropdownMenuItem icon={<Trash2 />} destructive onSelect={() => setConfirm("DELETE")}>Eliminar de la agenda</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </div>
          {editing && (
            <EditAgendaItemModal open={editing} onOpenChange={setEditing} clientId={clientId} item={item} runners={runners} />
          )}
          <Modal open={covers} onOpenChange={setCovers} title={item.coversPeriod ? "Quitar la excepción" : "Esta actividad cubre el período completo"} description={item.eventName ?? undefined}>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await patchPeriod({ coversPeriod: !item.coversPeriod, periodNote: item.coversPeriod ? null : coverNote.trim() || null });
                setCovers(false);
              }}
              className="space-y-4"
            >
              {!item.coversPeriod ? (
                <>
                  <p className="text-sm text-ink-secondary">Por acuerdo con el cliente, esta sola actividad vale por todas las metas del período. Explica el acuerdo: la nota queda en el registro.</p>
                  <FormGroup label="Nota del acuerdo" htmlFor={`cover-${item.id}`}>
                    <Textarea id={`cover-${item.id}`} rows={3} required value={coverNote} onChange={(e) => setCoverNote(e.target.value)} placeholder="Ej.: Netflix Berlín cubrió el mes completo según lo acordado con el cliente" />
                  </FormGroup>
                </>
              ) : (
                <p className="text-sm text-ink-secondary">La actividad volverá a contar como una sola meta.</p>
              )}
              <FormActions>
                <Button type="button" variant="secondary" onClick={() => setCovers(false)}>Cancelar</Button>
                <Button type="submit">{item.coversPeriod ? "Quitar" : "Guardar excepción"}</Button>
              </FormActions>
            </form>
          </Modal>
          <ConfirmModal
            open={!!confirm}
            onOpenChange={(o) => { if (!o) setConfirm(null); }}
            title={confirm === "COMPLETED" ? "¿Marcar la pauta como completada?" : confirm === "LAST_MINUTE" ? "¿Cancelación last minute del cliente?" : confirm === "DELETE" ? "¿Eliminar esta pauta de la agenda?" : "¿Cancelar esta pauta?"}
            description={confirm === "LAST_MINUTE" ? `${item.eventName}. El runner queda liberado y la pauta sale de su semana. En la agenda del talento queda como «No asistió – Cancelación last minute» y sigue contando para la meta, porque la cancelación no fue nuestra.` : confirm === "CANCELLED" ? `${item.eventName}. El runner queda liberado y la pauta sale de su semana. En la agenda del talento queda como cancelada y no cuenta para la meta.` : confirm === "DELETE" ? `${item.eventName}. Se borra del todo (agenda, portal del talento y Google Doc) y deja de contar. Si fue un error de carga o un duplicado, es lo que quieres; si el cliente la canceló, usa «Cancelar pauta».` : item.eventName ?? undefined}
            confirmLabel={confirm === "COMPLETED" ? "Completar" : confirm === "LAST_MINUTE" ? "Registrar" : confirm === "DELETE" ? "Eliminar" : "Cancelar pauta"}
            destructive={confirm === "CANCELLED" || confirm === "DELETE"}
            loading={busy}
            onConfirm={async () => { if (confirm === "DELETE") await remove(); else if (confirm) await setStatus(confirm); }}
          />
        </Td>
      )}
    </tr>
  );
}
