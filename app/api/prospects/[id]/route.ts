import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorizeProspects, prospectProblem, prospectSchema, prospectSelect, tellAssigned } from "@/lib/prospects";

export const dynamic = "force-dynamic";

type Params = { params: { id: string } };

export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await authorizeProspects();
  if (auth.error) return auth.error;
  const parsed = prospectSchema.partial().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
  const before = await db.clientProspect.findUnique({ where: { id: params.id }, select: { finderId: true, closerId: true } });
  if (!before) return NextResponse.json({ error: "Ese prospecto ya no está en la lista" }, { status: 404 });
  const problem = await prospectProblem(parsed.data, params.id);
  if (problem) return NextResponse.json({ error: problem }, { status: 409 });
  const prospect = await db.clientProspect.update({ where: { id: params.id }, data: parsed.data, select: prospectSelect });
  await tellAssigned(prospect, before, auth.user);
  return NextResponse.json({ data: prospect });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const auth = await authorizeProspects();
  if (auth.error) return auth.error;
  await db.clientProspect.deleteMany({ where: { id: params.id } });
  return NextResponse.json({ success: true });
}
