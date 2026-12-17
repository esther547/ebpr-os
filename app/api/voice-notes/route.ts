import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { canManageRunners } from "@/lib/permissions";
import { VOICE_NOTE_MAX_BYTES, VOICE_NOTE_MAX_SECONDS } from "@/lib/voice-note-limits";

export const dynamic = "force-dynamic";

const TYPES = ["audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/aac"];

/**
 * POST ?seconds=NN with the recording as the body: saves it and returns its id. It is uploaded before the pauta is
 * saved, so the runner's email can already say there is a voice note.
 */
export async function POST(req: NextRequest) {
  let user;
  try { user = await requireUser(); } catch { return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); }
  if (!canManageRunners(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const mimeType = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!TYPES.includes(mimeType)) return NextResponse.json({ error: "Formato de audio no soportado" }, { status: 400 });
  const seconds = Math.round(Number(new URL(req.url).searchParams.get("seconds")));
  // A couple of seconds of slack: the recorder stops itself right at the limit.
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > VOICE_NOTE_MAX_SECONDS + 2) return NextResponse.json({ error: "La nota de voz puede durar hasta 1 minuto y medio" }, { status: 400 });
  const data = Buffer.from(await req.arrayBuffer());
  if (!data.length) return NextResponse.json({ error: "La grabación llegó vacía" }, { status: 400 });
  if (data.length > VOICE_NOTE_MAX_BYTES) return NextResponse.json({ error: "La grabación es demasiado pesada" }, { status: 413 });

  // Recordings left behind (the form was never saved, or the pauta was deleted).
  await db.pautaVoiceNote.deleteMany({ where: { pautas: { none: {} }, createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } }).catch(() => undefined);
  const note = await db.pautaVoiceNote.create({ data: { data, mimeType, seconds: Math.min(seconds, VOICE_NOTE_MAX_SECONDS), createdById: user.id }, select: { id: true, seconds: true } });
  return NextResponse.json({ data: note }, { status: 201 });
}
