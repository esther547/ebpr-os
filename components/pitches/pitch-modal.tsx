"use client";

import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, FormActions, FormGroup, Input, Select, Textarea } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiErrorMessage } from "@/lib/form-helpers";
import { OVERLAP_DAYS, PITCH_STATUSES, PITCH_STATUS_LABELS, PITCH_STATUS_TONES, dayText, isOpenStatus, pitchTarget, statusLabel, type Overlap, type PitchRow, type PitchStatus } from "@/lib/press-pitches-shared";

type Option = { id: string; name: string };
type JournalistHit = { id: string; name: string; outlet: string | null; email: string };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** The form, for writing or correcting by hand. */
export function PitchModal({ open, onOpenChange, pitch, client, clients, publicists, currentUserId, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; pitch: PitchRow | null; client?: Option; clients: Option[]; publicists: Option[]; currentUserId: string; onSaved: (row: PitchRow) => void;
}) {
  const { toast } = useToast();
  const isEdit = !!pitch;
  const [contactName, setContactName] = useState("");
  const [outlet, setOutlet] = useState("");
  const [clientId, setClientId] = useState("");
  const [journalistId, setJournalistId] = useState<string | null>(null);
  const [hits, setHits] = useState<JournalistHit[]>([]);
  const [overlaps, setOverlaps] = useState<Overlap[]>([]);
  const [saving, setSaving] = useState(false);
  const [forceSave, setForceSave] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;
    setContactName(pitch?.contactName ?? ""); setOutlet(pitch?.outlet ?? ""); setClientId(pitch?.client.id ?? client?.id ?? ""); setJournalistId(pitch?.journalistId ?? null); setHits([]); setOverlaps([]); setForceSave(false);
  }, [open, pitch, client?.id]);

  // Medios lookup + "did anyone already work this?" as you type.
  useEffect(() => {
    if (!open || isEdit) return;
    const term = contactName.trim(), medio = outlet.trim();
    if (term.length < 2 && medio.length < 3) { setHits([]); setOverlaps([]); return; }
    let alive = true;
    searchTimer.current = setTimeout(async () => {
      const qs = new URLSearchParams({ contact: term, outlet: medio, clientId, ...(journalistId ? { journalistId } : {}) });
      const [j, o] = await Promise.all([
        term.length < 2 || journalistId ? { data: [] } : fetch(`/api/journalists?search=${encodeURIComponent(term)}&limit=6`).then((r) => (r.ok ? r.json() : { data: [] })).catch(() => ({ data: [] })),
        fetch(`/api/press-pitches?${qs}`).then((r) => (r.ok ? r.json() : { data: [] })).catch(() => ({ data: [] })),
      ]);
      if (!alive) return;
      setHits((j.data ?? []).map((x: JournalistHit) => ({ id: x.id, name: x.name, outlet: x.outlet, email: x.email })));
      setOverlaps(o.data ?? []);
    }, 300);
    return () => { alive = false; if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [contactName, outlet, clientId, journalistId, open, isEdit]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!contactName.trim() && !outlet.trim()) { toast({ title: "Escribe el medio o el contacto", variant: "error" }); return; }
    const fd = new FormData(e.currentTarget); const g = (k: string) => ((fd.get(k) as string | null) ?? "").trim() || null;
    const body = {
      journalistId, contactName: contactName.trim() || null, outlet: outlet.trim() || null, clientId, pitchedById: g("pitchedById") ?? currentUserId, pitchedAt: g("pitchedAt") ?? today(), status: g("status") ?? "PITCHED",
      subject: g("subject"), lastUpdate: g("lastUpdate"), followUpAt: g("followUpAt"), nextAction: g("nextAction"), notes: g("notes"), force: forceSave,
    };
    setSaving(true);
    const res = await fetch(isEdit ? `/api/press-pitches/${pitch!.id}` : "/api/press-pitches", { method: isEdit ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setSaving(false);
    if (res?.status === 409) { setOverlaps(data?.overlaps ?? []); setForceSave(true); toast({ title: "Ojo: alguien ya lo está trabajando", description: "Revisa el aviso y, si aun así va, vuelve a guardar.", variant: "error" }); return; }
    if (!res || !res.ok) { toast({ title: "No se pudo guardar", description: res ? apiErrorMessage(data, "Error") : "Sin conexión", variant: "error" }); return; }
    toast({ title: isEdit ? "Pitch actualizado" : "Pitch registrado", variant: "success" });
    onSaved(data.data);
  }
  const now = overlaps.filter((o) => new Date(o.pitchedAt).getTime() >= Date.now() - OVERLAP_DAYS * 86_400_000 || (o.reason === "OUTLET" && isOpenStatus(o.status)));
  const older = overlaps.filter((o) => !now.includes(o));
  const clientOptions = pitch && !clients.some((c) => c.id === pitch.client.id) ? [pitch.client, ...clients] : clients;
  const teamOptions = pitch && !publicists.some((m) => m.id === pitch.pitchedBy.id) ? [pitch.pitchedBy, ...publicists] : publicists;

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={isEdit ? "Editar pitch" : "Registrar pitch"} description={isEdit ? `${pitch!.client.name} · ${pitchTarget(pitch!)}` : "Si alguien del equipo ya está con ese medio o contacto, te avisamos antes de guardar."} size="lg">
      <form key={pitch?.id ?? "new"} onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormGroup label="Cliente" htmlFor="pp-client" required><Select id="pp-client" value={clientId} onChange={(e) => { setClientId(e.target.value); setForceSave(false); }} required><option value="">Elige…</option>{clientOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormGroup>
          <FormGroup label="Responsable" htmlFor="pp-by"><Select id="pp-by" name="pitchedById" defaultValue={pitch?.pitchedBy.id ?? currentUserId}>{teamOptions.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></FormGroup>
          <FormGroup label="Medio" htmlFor="pp-outlet" hint="medio, programa o plataforma"><Input id="pp-outlet" value={outlet} onChange={(e) => { setOutlet(e.target.value); setForceSave(false); }} placeholder="Despierta América" /></FormGroup>
          <FormGroup label="Contacto" htmlFor="pp-contact" hint="periodista, productor o editor">
            <div className="relative">
              <Input id="pp-contact" value={contactName} onChange={(e) => { setContactName(e.target.value); setJournalistId(null); setForceSave(false); }} autoComplete="off" placeholder="Jessica Roiz" />
              {!isEdit && hits.length > 0 && !journalistId && (
                <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border border-border bg-white shadow-pop">
                  {hits.map((h) => (
                    <li key={h.id}><button type="button" className="flex w-full flex-col px-3 py-2 text-left text-sm hover:bg-surface-muted" onClick={() => { setContactName(h.name); if (h.outlet) setOutlet(h.outlet); setJournalistId(h.id); setHits([]); }}><span className="font-medium">{h.name}</span><span className="text-xs text-ink-muted">{[h.outlet, h.email].filter(Boolean).join(" · ")}</span></button></li>
                  ))}
                </ul>
              )}
            </div>
            {journalistId && <p className="mt-1 text-[11px] text-green-700">Vinculado a la base de Medios.</p>}
          </FormGroup>
          <FormGroup label="Propuesta" htmlFor="pp-subject" className="sm:col-span-2" hint="tema, entrevista u oportunidad"><Input id="pp-subject" name="subject" maxLength={500} defaultValue={pitch?.subject ?? ""} placeholder="Entrevista por lanzamiento del sencillo" /></FormGroup>
          <FormGroup label="Fecha del pitch" htmlFor="pp-date"><Input id="pp-date" name="pitchedAt" type="date" defaultValue={pitch ? pitch.pitchedAt.slice(0, 10) : today()} /></FormGroup>
          <FormGroup label="Estatus" htmlFor="pp-status"><Select id="pp-status" name="status" defaultValue={pitch?.status ?? "PITCHED"}>{PITCH_STATUSES.map((s) => <option key={s} value={s}>{PITCH_STATUS_LABELS[s]}</option>)}</Select></FormGroup>
          <FormGroup label="Última actualización" htmlFor="pp-last" className="sm:col-span-2" hint="qué respondió el medio o qué avanzó"><Textarea id="pp-last" name="lastUpdate" rows={2} maxLength={2000} defaultValue={pitch?.lastUpdate ?? ""} /></FormGroup>
          <FormGroup label="Próximo seguimiento" htmlFor="pp-fu"><Input id="pp-fu" name="followUpAt" type="date" defaultValue={pitch?.followUpAt ? pitch.followUpAt.slice(0, 10) : ""} /></FormGroup>
          <FormGroup label="Acción pendiente" htmlFor="pp-next"><Input id="pp-next" name="nextAction" maxLength={500} defaultValue={pitch?.nextAction ?? ""} placeholder="Confirmar disponibilidad" /></FormGroup>
        </div>
        <FormGroup label="Notas" htmlFor="pp-notes"><Textarea id="pp-notes" name="notes" rows={2} maxLength={4000} defaultValue={pitch?.notes ?? ""} /></FormGroup>
        {now.length > 0 && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
            <p className="font-semibold">⚠ Ya se está trabajando:</p>
            <ul className="mt-1 list-disc pl-5 text-xs">{now.map((o) => <li key={o.id}><strong>{o.pitchedBy}</strong> · {pitchTarget(o)} para {o.client}{o.subject ? ` · ${o.subject}` : ""} el {dayText(o.pitchedAt)} <Badge size="xs" tone={PITCH_STATUS_TONES[o.status as PitchStatus] ?? "neutral"}>{statusLabel(o.status)}</Badge></li>)}</ul>
            {forceSave && <p className="mt-1 text-xs">Si aun así va (es otra oportunidad, o ya lo hablaron), vuelve a pulsar Registrar.</p>}
          </div>
        )}
        {older.length > 0 && <p className="text-xs text-ink-muted">Anteriores: {older.slice(0, 4).map((o) => `${o.pitchedBy} · ${o.client} · ${dayText(o.pitchedAt)}`).join(" | ")}</p>}
        <FormActions><Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>Cancelar</Button><Button type="submit" disabled={saving}>{saving ? "Guardando…" : isEdit ? "Guardar" : forceSave ? "Registrar de todos modos" : "Registrar"}</Button></FormActions>
      </form>
    </Modal>
  );
}
