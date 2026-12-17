/** Voice instructions for the runner on a pauta (Esther, Dec 17 2026): 1 minute 30 at most. Shared by browser and server. */
export const VOICE_NOTE_MAX_SECONDS = 90;
/** Vercel refuses bodies over 4.5 MB; a 1:30 recording at the recorder's bitrate is around half a MB. */
export const VOICE_NOTE_MAX_BYTES = 4 * 1024 * 1024;

export type VoiceNoteRef = { id: string; seconds: number };

export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
