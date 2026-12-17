import { db } from "@/lib/db";

/** Fields a pauta query may load: never the recording itself. */
export const voiceNoteSelect = { select: { id: true, seconds: true } } as const;

/** null/undefined pass through; an id must exist. */
export async function voiceNoteExists(id: string | null | undefined): Promise<boolean> {
  if (!id) return true;
  return (await db.pautaVoiceNote.count({ where: { id } })) > 0;
}

/** The recording was taken off a pauta: delete it once no other pauta of the event uses it. */
export async function dropVoiceNoteIfUnused(id: string | null | undefined): Promise<void> {
  if (!id) return;
  await db.pautaVoiceNote.deleteMany({ where: { id, pautas: { none: {} } } }).catch(() => undefined);
}
