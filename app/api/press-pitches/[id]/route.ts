import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { NEEDS_TARGET, authorizePitches, pitchPatchSchema, pitchSelect, serializePitch, serializeUpdate, updatePitch, updateSelect } from "@/lib/press-pitches";

export const dynamic = "force-dynamic";

/** The pitch with its whole history, newest first. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await authorizePitches();
  if (auth.error) return auth.error;
  const row = await db.pressPitch.findUnique({ where: { id: params.id }, select: { ...pitchSelect, updates: { select: updateSelect, orderBy: { createdAt: "desc" } } } });
  if (!row) return NextResponse.json({ error: "No existe" }, { status: 404 });
  const { updates, ...pitch } = row;
  return NextResponse.json({ data: { pitch: serializePitch(pitch), updates: updates.map(serializeUpdate) } });
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await authorizePitches();
  if (auth.error) return auth.error;
  const parsed = pitchPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
  const { force: _force, ...d } = parsed.data;
  if (d.contactName === null && d.outlet === null) return NextResponse.json({ error: NEEDS_TARGET }, { status: 400 });
  const saved = await updatePitch(auth.user.id, params.id, d, { source: "MANUAL" });
  if (!saved) return NextResponse.json({ error: "No existe" }, { status: 404 });
  return NextResponse.json({ data: saved.pitch });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await authorizePitches();
  if (auth.error) return auth.error;
  const cur = await db.pressPitch.findUnique({ where: { id: params.id }, select: { createdById: true, pitchedById: true } });
  if (!cur) return NextResponse.json({ error: "No existe" }, { status: 404 });
  if (auth.user.role !== "SUPER_ADMIN" && cur.createdById !== auth.user.id && cur.pitchedById !== auth.user.id) return NextResponse.json({ error: "Solo quien lo registró puede borrarlo." }, { status: 403 });
  await db.pressPitch.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
