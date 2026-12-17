"use client";

import { useEffect, useState } from "react";
import { Mic } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { PITCH_FIELD_LABELS, pitchTarget, type PitchChange, type PitchRow, type PitchUpdateRow } from "@/lib/press-pitches-shared";

const when = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
const shown = (text: string | undefined, raw: string | null) => text || raw || "vacío";

function Change({ c }: { c: PitchChange }) {
  return <li><span className="text-ink-muted">{PITCH_FIELD_LABELS[c.field] ?? c.field}:</span> {c.from ? <><span className="text-ink-muted line-through">{shown(c.fromText, c.from)}</span> → </> : null}{shown(c.toText, c.to)}</li>;
}

/** Everything registered on a pitch, newest first. */
export function PitchHistoryModal({ pitch, onClose }: { pitch: PitchRow | null; onClose: () => void }) {
  const [updates, setUpdates] = useState<PitchUpdateRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const id = pitch?.id;
  useEffect(() => {
    if (!id) return;
    let alive = true;
    setUpdates(null); setFailed(false);
    fetch(`/api/press-pitches/${id}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error()))).then((d) => { if (alive) setUpdates(d.data.updates); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [id]);

  return (
    <Modal open={!!pitch} onOpenChange={(o) => !o && onClose()} size="lg" title="Historial" description={pitch ? `${pitch.client.name} · ${pitchTarget(pitch)}` : ""}>
      {failed ? <p className="text-sm text-red-600">No se pudo cargar el historial.</p> : !updates ? <p className="text-sm text-ink-muted">Cargando…</p> : (
        <ol className="space-y-4 border-l border-border pl-4">
          {updates.map((u) => (
            <li key={u.id} className="text-sm">
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">{u.source === "VOICE" && <Mic className="h-3.5 w-3.5" aria-label="Nota de voz" />}<span className="font-medium text-ink-primary">{u.user?.name ?? "Equipo"}</span> {u.kind === "CREATED" ? "registró el pitch" : "actualizó"} · {when(u.createdAt)}</p>
              {u.note && <p className="mt-1 text-ink-primary">{u.note}</p>}
              {u.changes.length > 0 && <ul className="mt-1 space-y-0.5 text-xs text-ink-secondary">{u.changes.map((c) => <Change key={c.field} c={c} />)}</ul>}
              {u.transcript && <p className="mt-1 text-xs italic text-ink-muted">«{u.transcript}»</p>}
            </li>
          ))}
          {pitch && !updates.some((u) => u.kind === "CREATED") && <li className="text-xs text-ink-muted">Registrado el {when(pitch.createdAt)}, antes de que existiera el historial.</li>}
        </ol>
      )}
    </Modal>
  );
}
