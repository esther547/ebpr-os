"use client";

import { VoiceNotePlayer } from "./voice-note";
import type { VoiceNoteRef } from "@/lib/voice-note-limits";

type Member = { clientName?: string | null; clientAbout?: string | null; voiceNote?: VoiceNoteRef | null; scheduledBy?: { name: string } | null };

/** What the runner needs before the pauta: the spoken instructions and how to introduce each client. */
export function RunnerBriefing({ members, className }: { members: Member[]; className?: string }) {
  // Clients of one event can share the recording: play it once, and say whose it is only when they differ.
  const notes = new Map<string, { note: VoiceNoteRef; by?: string; who: string[] }>();
  const abouts = new Map<string, string>();
  for (const m of members) {
    if (m.voiceNote) {
      const n = notes.get(m.voiceNote.id) ?? { note: m.voiceNote, by: m.scheduledBy?.name, who: [] };
      if (m.clientName && !n.who.includes(m.clientName)) n.who.push(m.clientName);
      notes.set(m.voiceNote.id, n);
    }
    if (m.clientAbout && m.clientName) abouts.set(m.clientName, m.clientAbout);
  }
  if (!notes.size && !abouts.size) return null;
  return (
    <div className={className}>
      <div className="space-y-2">
        {[...notes.values()].map(({ note, by, who }) => (
          <VoiceNotePlayer key={note.id} src={`/api/voice-notes/${note.id}`} seconds={note.seconds} label={`Instrucciones${by ? ` de ${by.split(" ")[0]}` : ""}${notes.size > 1 && who.length ? ` · ${who.join(", ")}` : ""}`} />
        ))}
        {[...abouts.entries()].map(([name, about]) => (
          <details key={name} className="rounded-lg border border-border bg-white px-3 py-2 text-sm" open={abouts.size === 1}>
            <summary className="cursor-pointer text-xs font-medium text-ink-primary">Cómo presentar a {name}</summary>
            <p className="mt-1.5 whitespace-pre-line break-words text-ink-secondary">{about}</p>
          </details>
        ))}
      </div>
    </div>
  );
}
