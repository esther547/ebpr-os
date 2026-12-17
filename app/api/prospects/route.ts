import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorizeProspects, prospectProblem, prospectSchema, prospectSelect, tellAssigned } from "@/lib/prospects";

export const dynamic = "force-dynamic";

/** POST: add someone to the wish list of prospective clients. */
export async function POST(req: NextRequest) {
  const auth = await authorizeProspects();
  if (auth.error) return auth.error;
  const parsed = prospectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
  const problem = await prospectProblem(parsed.data);
  if (problem) return NextResponse.json({ error: problem }, { status: 409 });
  const prospect = await db.clientProspect.create({ data: { ...parsed.data, createdById: auth.user.id }, select: prospectSelect });
  await tellAssigned(prospect, { finderId: null, closerId: null }, auth.user);
  return NextResponse.json({ data: prospect }, { status: 201 });
}
