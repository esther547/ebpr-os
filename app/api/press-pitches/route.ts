import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorizePitches, createPitch, findOverlaps, pitchSchema, pitchSelect, serializePitch } from "@/lib/press-pitches";

export const dynamic = "force-dynamic";

/** GET ?contact=&journalistId=&outlet=&clientId= → pitches that may be the same work twice (the "¿ya lo hizo alguien?" check). Without params: all pitches. */
export async function GET(req: NextRequest) {
  const auth = await authorizePitches();
  if (auth.error) return auth.error;
  const sp = req.nextUrl.searchParams;
  const contact = (sp.get("contact") ?? "").trim(), outlet = (sp.get("outlet") ?? "").trim();
  if (contact || outlet) return NextResponse.json({ data: await findOverlaps({ journalistId: sp.get("journalistId"), contactName: contact, outlet, clientId: sp.get("clientId"), days: 3650 }) });
  const rows = await db.pressPitch.findMany({ select: pitchSelect, orderBy: { pitchedAt: "desc" }, take: 1000 });
  return NextResponse.json({ data: rows.map(serializePitch) });
}

export async function POST(req: NextRequest) {
  const auth = await authorizePitches();
  if (auth.error) return auth.error;
  const parsed = pitchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
  const { force, ...d } = parsed.data;
  const client = await db.client.findUnique({ where: { id: d.clientId }, select: { id: true } });
  if (!client) return NextResponse.json({ error: "Cliente no encontrado" }, { status: 400 });
  if (!force) {
    const overlaps = await findOverlaps(d);
    if (overlaps.length) return NextResponse.json({ error: "overlap", overlaps }, { status: 409 });
  }
  const { pitch } = await createPitch(auth.user.id, d, { source: "MANUAL" });
  return NextResponse.json({ data: pitch }, { status: 201 });
}
