"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** The browser's own speech recognition (Chrome, Edge, Safari). Not in TypeScript's DOM types. */
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
type Ctor = new () => Recognition;
const ctor = (): Ctor | undefined => {
  const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

export const DICTATION_MAX_SECONDS = 180;
const join = (a: string, b: string) => [a.trim(), b.trim()].filter(Boolean).join(" ");
const ERRORS: Record<string, string> = {
  "not-allowed": "El navegador no tiene permiso para usar el micrófono. Actívalo en el candado junto a la dirección de la página.",
  "service-not-allowed": "El dictado está apagado en este equipo. En iPhone o Mac, activa Siri y Dictado en Ajustes.",
  "audio-capture": "No se encontró un micrófono en este equipo.",
  network: "El dictado necesita conexión a internet.",
};

/** Dictation into a text: `text` grows while the person talks and can be edited by hand when it is off. */
export function useDictation() {
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);
  const rec = useRef<Recognition | null>(null);
  const wanted = useRef(false);
  const latest = useRef("");
  const finished = useRef<((text: string) => void) | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const write = useCallback((v: string) => { latest.current = v; setText(v); }, []);
  const close = useCallback(() => {
    wanted.current = false;
    rec.current = null;
    if (timer.current) clearInterval(timer.current);
    setListening(false);
    const done = finished.current;
    finished.current = null;
    done?.(latest.current.trim());
  }, []);

  useEffect(() => {
    setSupported(!!ctor());
    return () => { wanted.current = false; finished.current = null; if (timer.current) clearInterval(timer.current); rec.current?.abort(); };
  }, []);

  const start = useCallback(() => {
    const Rec = ctor();
    if (!Rec) { setSupported(false); return; }
    setError(null);
    wanted.current = true;
    const began = Date.now();
    const listen = () => {
      const r = new Rec();
      const base = latest.current;
      r.lang = "es-US";
      // Android repeats words in continuous mode: there it listens phrase by phrase.
      r.continuous = !/Android/i.test(navigator.userAgent);
      r.interimResults = true;
      r.onresult = (e) => { let said = ""; for (let i = 0; i < e.results.length; i++) said = join(said, e.results[i][0].transcript); write(join(base, said)); };
      r.onerror = (e) => {
        if (e.error === "no-speech" || e.error === "aborted") return;
        wanted.current = false;
        setError(ERRORS[e.error] ?? "El dictado se detuvo. Inténtalo otra vez o escribe la nota.");
      };
      // Browsers stop by themselves after a silence: keep going until the person says so.
      r.onend = () => { if (rec.current !== r) return; if (wanted.current) { try { listen(); } catch { close(); } } else close(); };
      rec.current = r;
      r.start();
    };
    try { listen(); } catch { setError("No se pudo encender el micrófono."); close(); return; }
    setListening(true);
    setSeconds(0);
    timer.current = setInterval(() => {
      const s = (Date.now() - began) / 1000;
      setSeconds(Math.min(s, DICTATION_MAX_SECONDS));
      if (s >= DICTATION_MAX_SECONDS) { wanted.current = false; rec.current?.stop(); }
    }, 250);
  }, [close, write]);

  /** Turns the microphone off and gives the whole text, last words included. */
  const stop = useCallback(() => new Promise<string>((resolve) => {
    if (!rec.current) { resolve(latest.current.trim()); return; }
    finished.current = resolve;
    wanted.current = false;
    rec.current.stop();
    // Some phones never say they ended.
    setTimeout(() => { if (finished.current === resolve) { rec.current?.abort(); close(); } }, 2500);
  }), [close]);

  const reset = useCallback(() => { wanted.current = false; finished.current = null; if (timer.current) clearInterval(timer.current); const r = rec.current; rec.current = null; r?.abort(); setListening(false); setError(null); setSeconds(0); write(""); }, [write]);

  return { text, setText: write, listening, seconds, error, supported, start, stop, reset };
}
