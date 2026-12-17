"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Pause, Play, Square, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/form-field";
import { cn } from "@/lib/utils";
import { apiErrorMessage } from "@/lib/form-helpers";
import { VOICE_NOTE_MAX_SECONDS, clock, type VoiceNoteRef } from "@/lib/voice-note-limits";

type Draft = { blob: Blob; url: string; seconds: number };

/** mp4 first: it is the one every phone plays, iPhone included. */
const FORMATS = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];

/** Play / pause with the time. The length comes from the recorder: recorded files often do not carry it. */
export function VoiceNotePlayer({ src, seconds, label, className }: { src: string; seconds: number; label?: string; className?: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);

  function toggle() {
    const el = audio.current;
    if (!el) return;
    setFailed(false);
    if (playing) el.pause();
    else el.play().catch((err: unknown) => { if (!(err instanceof DOMException && err.name === "AbortError")) setFailed(true); });
  }

  return (
    <div className={cn("flex items-center gap-3 rounded-lg border border-border bg-white px-3 py-2", className)}>
      <button type="button" onClick={toggle} aria-label={playing ? "Pausar la nota de voz" : "Escuchar la nota de voz"} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink-primary text-white">
        {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
      </button>
      <div className="min-w-0 flex-1">
        {label && <p className="truncate text-xs font-medium text-ink-primary">{label}</p>}
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full bg-ink-primary" style={{ width: `${Math.min(100, (at / Math.max(1, seconds)) * 100)}%` }} />
        </div>
        {failed && <p className="mt-1 text-xs text-red-600">No se pudo reproducir. <a href={src} target="_blank" rel="noopener noreferrer" className="underline">Abrir el audio</a></p>}
      </div>
      <span className="tabular shrink-0 text-xs text-ink-muted">{playing || at > 0 ? `${clock(at)} / ` : ""}{clock(seconds)}</span>
      <audio ref={audio} src={src} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setAt(0); }} onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)} onError={() => { setPlaying(false); setFailed(true); }} />
    </div>
  );
}

/**
 * The voice note of a pauta form. `save()` uploads what was recorded and returns the value to send:
 * an id (new recording), null (taken off) or undefined (nothing changed).
 */
export function useVoiceNote(existing?: VoiceNoteRef | null) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removed, setRemoved] = useState(false);
  const [recording, setRecording] = useState(false);
  // A pauta that failed to save (a day off, for example) is sent again: do not upload the same recording twice.
  const uploaded = useRef<{ blob: Blob; id: string } | null>(null);

  async function save(): Promise<string | null | undefined> {
    if (!draft) return removed && existing ? null : undefined;
    if (uploaded.current?.blob === draft.blob) return uploaded.current.id;
    const res = await fetch(`/api/voice-notes?seconds=${draft.seconds}`, { method: "POST", headers: { "Content-Type": draft.blob.type || "audio/webm" }, body: draft.blob });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(apiErrorMessage(data, "No se pudo guardar la nota de voz"));
    uploaded.current = { blob: draft.blob, id: data.data.id };
    return data.data.id as string;
  }
  function reset() {
    setDraft(null);
    setRemoved(false);
    setRecording(false);
    uploaded.current = null;
  }
  return { existing: removed ? null : existing ?? null, draft, setDraft, setRemoved, recording, setRecording, save, reset };
}

/** Record, listen and discard: up to 1:30, the recording stops by itself at the limit. */
export function VoiceNoteField({ note }: { note: ReturnType<typeof useVoiceNote> }) {
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const alive = useRef(true);
  const [elapsed, setElapsed] = useState(0);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Leaving the form with the microphone on turns it off.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearInterval(timer.current);
      if (recorder.current?.state === "recording") recorder.current.stop();
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);
  const url = note.draft?.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  async function start() {
    setError(null);
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Este navegador no permite grabar. Prueba con Chrome o Safari actualizado.");
      return;
    }
    setStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (!alive.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      const mimeType = FORMATS.find((f) => MediaRecorder.isTypeSupported(f));
      const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 48_000 });
      const chunks: Blob[] = [];
      const began = Date.now();
      const spent = () => (Date.now() - began) / 1000;
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        const seconds = Math.min(VOICE_NOTE_MAX_SECONDS, Math.max(1, Math.round(spent())));
        stream.getTracks().forEach((t) => t.stop());
        if (timer.current) clearInterval(timer.current);
        if (!alive.current) return;
        note.setRecording(false);
        const blob = new Blob(chunks, { type: (rec.mimeType || mimeType || "audio/webm").split(";")[0] });
        if (!blob.size) { setError("No se grabó nada. Revisa el micrófono e inténtalo otra vez."); return; }
        note.setDraft({ blob, url: URL.createObjectURL(blob), seconds });
      };
      recorder.current = rec;
      rec.start();
      setElapsed(0);
      note.setRecording(true);
      timer.current = setInterval(() => {
        setElapsed(Math.min(VOICE_NOTE_MAX_SECONDS, spent()));
        if (spent() >= VOICE_NOTE_MAX_SECONDS && rec.state === "recording") rec.stop();
      }, 200);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      setError(name === "NotAllowedError" ? "El navegador no tiene permiso para usar el micrófono. Actívalo en el candado junto a la dirección de la página." : name === "NotFoundError" ? "No se encontró un micrófono en este equipo." : "No se pudo empezar a grabar.");
    } finally {
      if (alive.current) setStarting(false);
    }
  }

  const current = note.draft ? { src: note.draft.url, seconds: note.draft.seconds } : note.existing ? { src: `/api/voice-notes/${note.existing.id}`, seconds: note.existing.seconds } : null;

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-ink-primary">Nota de voz para el runner <span className="font-normal text-ink-muted">· opcional, hasta 1:30. El cliente nunca la oye.</span></p>
      {note.recording ? (
        <div className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50/60 px-3 py-2" role="status">
          <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-600" />
          <span className="tabular flex-1 text-sm text-ink-primary">Grabando {clock(elapsed)} <span className="text-ink-muted">/ {clock(VOICE_NOTE_MAX_SECONDS)}</span></span>
          <Button type="button" size="sm" leftIcon={<Square className="h-3.5 w-3.5" />} onClick={() => recorder.current?.state === "recording" && recorder.current.stop()}>Detener</Button>
        </div>
      ) : current ? (
        <div className="flex items-center gap-2">
          <VoiceNotePlayer key={current.src} src={current.src} seconds={current.seconds} className="flex-1" />
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Borrar la nota de voz" title="Borrar y grabar otra" onClick={() => { if (note.draft) note.setDraft(null); else note.setRemoved(true); }}><Trash2 className="h-4 w-4" /></Button>
        </div>
      ) : (
        <Button type="button" variant="secondary" size="sm" loading={starting} leftIcon={<Mic className="h-4 w-4" />} onClick={() => void start()}>Grabar instrucciones</Button>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
