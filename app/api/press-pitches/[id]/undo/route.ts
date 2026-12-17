import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizePitches, undoUpdate } from "@/lib/press-pitches";

export const dynamic = "force-dynamic";

/** POST { updateId }: takes back the last entry of the pitch. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await authorizePitches();
  if (auth.error) return auth.error;
  const parsed = z.object({ updateId: z.string().min(1) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  const r = await undoUpdate(auth.user, params.id, parsed.data.updateId);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ data: r });
}
