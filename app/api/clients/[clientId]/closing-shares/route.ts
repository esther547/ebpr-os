import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { personalDue } from "@/lib/goal-closing";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ clientId: string }> };

const schema = z.object({
  /** userId → goals of this client that person still has to close today. */
  shares: z.record(z.string().min(1), z.number().int().min(0).max(200)),
});

/**
 * PUT /api/clients/[clientId]/closing-shares — how a client's pending goals of the year-end count are split among
 * the strategists (Esther, Dec 4 2026). Admins only. The numbers sent are what each one has left today; they are
 * stored counted from GOAL_CLOSING.personal.since (plus what the person already closed for the client since then).
 */
export async function PUT(req: NextRequest, { params }: Ctx) {
  let user;
  try { user = await requireUser(); } catch { return NextResponse.json({ error: "No autorizado" }, { status: 401 }); }
  if (user.role !== "SUPER_ADMIN") return NextResponse.json({ error: "No tienes permiso para esto" }, { status: 403 });
  const { clientId } = await params;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Reparto inválido" }, { status: 400 });
  const client = await db.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!client) return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });

  const due = await personalDue();
  const allowed = new Set(due.people.filter((p) => p.due && !p.due.isPrivate).map((p) => p.id));
  const entries = Object.entries(parsed.data.shares);
  if (entries.some(([id]) => !allowed.has(id))) return NextResponse.json({ error: "Solo se reparte entre las estrategas con meta" }, { status: 400 });

  await db.$transaction(entries.map(([userId, remaining]) => {
    const goals = remaining + (due.closedByClient.get(`${clientId}|${userId}`) ?? 0);
    return goals > 0
      ? db.closingShare.upsert({ where: { clientId_userId: { clientId, userId } }, create: { clientId, userId, goals }, update: { goals } })
      : db.closingShare.deleteMany({ where: { clientId, userId } });
  }));
  return NextResponse.json({ ok: true });
}
