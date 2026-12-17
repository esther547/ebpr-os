"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Mic, Pencil, Square, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, FormActions, Input, Select, Textarea } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiErrorMessage } from "@/lib/form-helpers";
import { clock } from "@/lib/voice-note-limits";
import { PITCH_STATUS_TONES, PITCH_TRANSCRIPT_MAX, dayText, pitchTarget, statusLabel, type PitchRow, type PitchStatus, type VoiceItem, type VoiceOutcome, type VoicePending } from "@/lib/press-pitches-shared";
import { DICTATION_MAX_SECONDS, useDictation } from "./use-dictation";

type Option = { id: string; name: string };
type Result = VoiceOutcome & { undone?: boolean; skipped?: boolean };

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!res || !res.ok) throw new Error(res ? apiErrorMessage(data, "No se pudo guardar") : "Sin conexión");
  return data.data;
}

/** Dictate what happened with a pitch; the portal finds the client and the outlet and fills in the rest. */
export function VoicePitchModal({ open, onOpenChange, client, clients, onSaved, onRemoved, onEdit }: {
  open: boolean; onOpenChange: (o: boolean) => void; client?: Option; clients: Option[];
  onSaved: (p: PitchRow) => void; onRemoved: (id: string) => void; onEdit: (p: PitchRow) => void;
}) {
  const { toast } = useToast();
  const d = useDictation();
  const { reset } = d;
  const [working, setWorking] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [transcript, setTranscript] = useState("");
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => { if (!open) { reset(); setResults(null); setFailed(null); setWorking(false); } }, [open, reset]);

  async function organize() {
    setFailed(null);
    setWorking(true);
    const text = (await d.stop()).slice(0, PITCH_TRANSCRIPT_MAX);
    if (text.length < 4) { setWorking(false); setFailed("No se escuchó nada. Inténtalo otra vez o escribe la nota."); return; }
    try {
      const outcomes = (await post("/api/press-pitches/voice", { transcript: text, clientId: client?.id ?? null })) as VoiceOutcome[];
      if (!outcomes.length) { setFailed("No encontré ningún pitch en la nota. Di el cliente, el medio y qué pasó."); return; }
      setTranscript(text);
      setResults(outcomes);
      for (const o of outcomes) if (o.state === "saved") onSaved(o.pitch);
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "No se pudo organizar la nota");
    } finally {
      setWorking(false);
    }
  }

  const replace = (i: number, r: Result) => setResults((prev) => prev?.map((x, n) => (n === i ? r : x)) ?? null);
  async function answer(i: number, item: VoiceItem, choice: { asNew?: boolean; confirmed?: boolean }) {
    try {
      const o = (await post("/api/press-pitches/voice/apply", { item, transcript, ...choice })) as VoiceOutcome;
      replace(i, o);
      if (o.state === "saved") onSaved(o.pitch);
    } catch (err) { toast({ title: err instanceof Error ? err.message : "No se pudo guardar", variant: "error" }); }
  }
  async function undo(i: number, r: Extract<Result, { state: "saved" }>) {
    try {
      const o = (await post(`/api/press-pitches/${r.pitch.id}/undo`, { updateId: r.updateId })) as { deleted: boolean; pitch?: PitchRow };
      if (o.deleted) onRemoved(r.pitch.id); else if (o.pitch) onSaved(o.pitch);
      replace(i, { ...r, undone: true });
    } catch (err) { toast({ title: err instanceof Error ? err.message : "No se pudo deshacer", variant: "error" }); }
  }

  const pending = results?.some((r) => r.state === "pending" && !r.skipped);
  return (
    <Modal open={open} onOpenChange={(o) => { if (!o && working) return; onOpenChange(o); }} size="lg" title={results ? "Nota organizada" : "Nota de voz"}
      description={results ? (pending ? "Falta que respondas algo para terminar de guardar." : undefined) : client ? `Cuenta qué pasó con la prensa de ${client.name}. Si es de otro cliente, di su nombre.` : "Di el cliente, el medio, qué pasó y cuándo le das seguimiento."}>
      {results ? (
        <div className="space-y-3">
          {results.map((r, i) => r.state === "saved"
            ? <SavedCard key={i} r={r} onUndo={() => void undo(i, r)} onEdit={() => { onOpenChange(false); onEdit(r.pitch); }} />
            : <PendingCard key={i} r={r} clients={clients} onAnswer={(item, choice) => answer(i, item, choice)} onSkip={() => replace(i, { ...r, skipped: true })} />)}
          <p className="text-xs text-ink-muted">Lo que dijiste: «{transcript}»</p>
          <FormActions>
            <Button type="button" variant="secondary" leftIcon={<Mic className="h-4 w-4" />} onClick={() => { reset(); setResults(null); }}>Otra nota</Button>
            <Button type="button" variant={pending ? "secondary" : "primary"} onClick={() => onOpenChange(false)}>{pending ? "Cerrar sin guardar lo que falta" : "Listo"}</Button>
          </FormActions>
        </div>
      ) : (
        <div className="space-y-4">
          {d.listening && (
            <div className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50/60 px-3 py-2" role="status">
              <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-600" />
              <span className="tabular flex-1 text-sm text-ink-primary">Escuchando {clock(d.seconds)} <span className="text-ink-muted">/ {clock(DICTATION_MAX_SECONDS)}</span></span>
            </div>
          )}
          <Textarea aria-label="Texto de la nota" rows={6} maxLength={PITCH_TRANSCRIPT_MAX} value={d.text} readOnly={d.listening || working} onChange={(e) => d.setText(e.target.value)}
            placeholder="«Hoy contacté a la productora de Despierta América para una entrevista con Guaynaa. Está interesada, pero necesita confirmar disponibilidad. Haré seguimiento el lunes.»" />
          {!d.supported && <p className="text-xs text-ink-muted">Este navegador no transcribe. Usa el micrófono del teclado para dictar aquí, o abre el portal en Chrome o Safari.</p>}
          {(failed || d.error) && <p className="text-sm text-red-600" role="alert">{failed ?? d.error}</p>}
          <FormActions>
            {d.supported && (d.listening
              ? <Button type="button" variant="secondary" disabled={working} leftIcon={<Square className="h-3.5 w-3.5" />} onClick={() => void d.stop()}>Parar y revisar</Button>
              : <Button type="button" variant={d.text ? "secondary" : "primary"} disabled={working} leftIcon={<Mic className="h-4 w-4" />} onClick={d.start}>{d.text ? "Seguir dictando" : "Empezar a hablar"}</Button>)}
            {(d.listening || d.text || !d.supported) && <Button type="button" loading={working} onClick={() => void organize()}>{working ? "Organizando…" : d.listening ? "Terminar y guardar" : "Organizar y guardar"}</Button>}
          </FormActions>
        </div>
      )}
    </Modal>
  );
}

function SavedCard({ r, onUndo, onEdit }: { r: Extract<Result, { state: "saved" }>; onUndo: () => void; onEdit: () => void }) {
  const p = r.pitch;
  if (r.undone) return <p className="rounded-lg border border-border px-4 py-3 text-sm text-ink-muted">Deshecho: {p.client.name} · {pitchTarget(p)}</p>;
  const rows: [string, string | null][] = [
    ["Responsable", p.pitchedBy.name], ["Propuesta", p.subject], ["Última actualización", p.lastUpdate],
    ["Próximo seguimiento", [dayText(p.followUpAt), p.nextAction].filter(Boolean).join(" · ") || null],
  ];
  return (
    <div className="rounded-lg border border-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
        <p className="text-sm font-semibold text-ink-primary">{p.client.name} · {pitchTarget(p)}</p>
        <Badge tone={PITCH_STATUS_TONES[p.status as PitchStatus] ?? "neutral"}>{statusLabel(p.status)}</Badge>
        <span className="text-xs text-ink-muted">{r.created ? "Pitch nuevo" : r.updateId ? "Actualizado" : "Ya estaba así"}</span>
      </div>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[150px_1fr]">
        {rows.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-xs text-ink-muted sm:pt-0.5">{k}</dt><dd className="text-ink-primary">{v}</dd></div>)}
      </dl>
      {r.warnings.length > 0 && <p className="mt-2 flex gap-1.5 text-xs text-red-700"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{r.warnings.slice(0, 3).map((o) => `${o.pitchedBy} ya trabajó a ${pitchTarget(o)} para ${o.client} (${dayText(o.pitchedAt)})`).join("; ")}</p>}
      <div className="mt-2 flex gap-1">
        <Button type="button" size="sm" variant="ghost" leftIcon={<Pencil className="h-3.5 w-3.5" />} onClick={onEdit}>Corregir</Button>
        {r.updateId && <Button type="button" size="sm" variant="ghost" leftIcon={<Undo2 className="h-3.5 w-3.5" />} onClick={onUndo}>Deshacer</Button>}
      </div>
    </div>
  );
}

function PendingCard({ r, clients, onAnswer, onSkip }: { r: VoicePending & { skipped?: boolean }; clients: Option[]; onAnswer: (item: VoiceItem, choice: { asNew?: boolean; confirmed?: boolean }) => Promise<void>; onSkip: () => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const { item } = r;
  if (r.skipped) return <p className="rounded-lg border border-border px-4 py-3 text-sm text-ink-muted">No se guardó: {pitchTarget(item)}</p>;
  const send = async (next: VoiceItem, choice: { asNew?: boolean; confirmed?: boolean } = {}) => { setBusy(true); await onAnswer(next, choice); setBusy(false); };
  const what = [pitchTarget(item), item.subject, item.lastUpdate].filter(Boolean).join(" · ");
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50/50 px-4 py-3">
      {r.ask === "CLIENT" && (
        <>
          <p className="text-sm font-semibold text-ink-primary">¿De qué cliente es?{item.clientHeard ? ` Se escuchó «${item.clientHeard}».` : ""}</p>
          <p className="mt-0.5 text-xs text-ink-secondary">{what}</p>
          <div className="mt-2 flex gap-2"><Select aria-label="Cliente" value={value} onChange={(e) => setValue(e.target.value)} className="h-9 text-sm"><option value="">Elige…</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select><Button type="button" size="sm" disabled={!value} loading={busy} onClick={() => void send({ ...item, clientId: value })}>Guardar</Button></div>
        </>
      )}
      {r.ask === "TARGET" && (
        <>
          <p className="text-sm font-semibold text-ink-primary">¿A qué medio o contacto, para {clients.find((c) => c.id === item.clientId)?.name ?? "este cliente"}?</p>
          <p className="mt-0.5 text-xs text-ink-secondary">{[item.subject, item.lastUpdate].filter(Boolean).join(" · ")}</p>
          <div className="mt-2 flex gap-2"><Input aria-label="Medio" value={value} onChange={(e) => setValue(e.target.value)} className="h-9 text-sm" placeholder="Despierta América" /><Button type="button" size="sm" disabled={!value.trim()} loading={busy} onClick={() => void send({ ...item, outlet: value.trim() })}>Guardar</Button></div>
        </>
      )}
      {r.ask === "MATCH" && (
        <>
          <p className="text-sm font-semibold text-ink-primary">Ojo: ya hay alguien del equipo con este medio</p>
          <p className="mt-0.5 text-xs text-ink-secondary">Tu nota: {what}</p>
          <ul className="mt-2 space-y-2">
            {r.matches.slice(0, 3).map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 flex-1"><strong>{m.pitchedBy}</strong> · {m.client} · {pitchTarget(m)}{m.subject ? ` · ${m.subject}` : ""} <span className="text-ink-muted">({statusLabel(m.status)}, {dayText(m.pitchedAt)})</span></span>
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void send({ ...item, pitchId: m.id }, { confirmed: true })}>Es el mismo: actualizarlo</Button>
              </li>
            ))}
          </ul>
          <Button type="button" size="sm" variant="ghost" className="mt-2" disabled={busy} onClick={() => void send({ ...item, pitchId: null }, { asNew: true })}>Es otra oportunidad: registrar aparte</Button>
        </>
      )}
      <Button type="button" size="sm" variant="ghost" className="mt-2" disabled={busy} onClick={onSkip}>No guardar</Button>
    </div>
  );
}
