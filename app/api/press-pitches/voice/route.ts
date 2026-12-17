import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizePitches, PITCH_TRANSCRIPT_MAX, type VoiceOutcome } from "@/lib/press-pitches";
import { applyVoiceItem, readVoiceNote } from "@/lib/pitch-voice";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const body = z.object({ transcript: z.string().trim().min(4, "La nota llegó vacía").max(PITCH_TRANSCRIPT_MAX, "La nota es demasiado larga; divídela en dos"), clientId: z.string().min(1).nullable().optional() });

/** POST { transcript, clientId? }: organizes the note and saves each pitch; what needs a decision comes back as "pending". */
export async function POST(req: NextRequest) {
  const auth = await authorizePitches();
  if (auth.error) return auth.error;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
  const { transcript, clientId } = parsed.data;
  const read = await readVoiceNote(transcript, auth.user, clientId);
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
  const outcomes: VoiceOutcome[] = [];
  for (const item of read.items) outcomes.push(await applyVoiceItem(auth.user, item, transcript));
  return NextResponse.json({ data: outcomes });
}
