import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authorizePitches, isoDay, PITCH_STATUSES, PITCH_TRANSCRIPT_MAX } from "@/lib/press-pitches";
import { applyVoiceItem } from "@/lib/pitch-voice";

export const dynamic = "force-dynamic";

const text = (max: number) => z.string().trim().max(max).nullable().transform((v) => v || null);
const body = z.object({
  transcript: z.string().trim().min(1).max(PITCH_TRANSCRIPT_MAX),
  asNew: z.boolean().optional(),
  confirmed: z.boolean().optional(),
  item: z.object({
    clientId: z.string().nullable(), clientHeard: text(120), pitchId: z.string().nullable(), responsibleId: z.string().nullable(), outlet: text(200), contactName: text(200), subject: text(500),
    status: z.enum(PITCH_STATUSES).nullable(), lastUpdate: text(2000), pitchedAt: isoDay.nullable(), followUpAt: isoDay.nullable(), nextAction: text(500),
  }),
});

/** POST: the answer to what a voice note left pending (which client, which outlet, same pitch or another one). */
export async function POST(req: NextRequest) {
  const auth = await authorizePitches();
  if (auth.error) return auth.error;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  const { item, transcript, asNew, confirmed } = parsed.data;
  if (item.clientId && !(await db.client.count({ where: { id: item.clientId } }))) return NextResponse.json({ error: "Cliente no encontrado" }, { status: 400 });
  if (item.responsibleId && !(await db.user.count({ where: { id: item.responsibleId } }))) return NextResponse.json({ error: "Responsable no encontrado" }, { status: 400 });
  return NextResponse.json({ data: await applyVoiceItem(auth.user, item, transcript, { asNew, confirmed }) });
}
