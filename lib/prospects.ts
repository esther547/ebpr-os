import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser, type SessionUser } from "@/lib/auth";
import { canManageProspects } from "@/lib/permissions";
import { PROSPECT_STAGES } from "@/lib/prospects-shared";

const person = { select: { id: true, name: true } } as const;
export const prospectSelect = { id: true, name: true, category: true, contact: true, notes: true, stage: true, finder: person, closer: person, createdBy: person } as const;

const text = (max: number) => z.string().trim().max(max).nullable().transform((v) => v || null);
export const prospectSchema = z.object({
  name: z.string().trim().min(1, "Escribe el nombre").max(120),
  category: text(80).optional(),
  contact: text(300).optional(),
  notes: text(2000).optional(),
  stage: z.enum(PROSPECT_STAGES).optional(),
  finderId: z.string().min(1).nullable().optional(),
  closerId: z.string().min(1).nullable().optional(),
});

/** Who can look for or close a prospect. */
export const prospectTeam = () =>
  db.user.findMany({ where: { isActive: true, role: { in: ["SUPER_ADMIN", "STRATEGIST"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } });

export async function authorizeProspects(): Promise<{ user: SessionUser; error?: undefined } | { user?: undefined; error: NextResponse }> {
  const user = await requireUser().catch(() => null);
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!canManageProspects(user)) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { user };
}

/** A message when something does not add up: the name is already on the list, or the person is not on the team. */
export async function prospectProblem(d: { name?: string; finderId?: string | null; closerId?: string | null }, ownId?: string): Promise<string | null> {
  if (d.name) {
    const same = await db.clientProspect.findFirst({ where: { name: { equals: d.name, mode: "insensitive" }, ...(ownId ? { id: { not: ownId } } : {}) }, select: { name: true } });
    if (same) return `${same.name} ya está en la lista`;
  }
  const ids = [...new Set([d.finderId, d.closerId].filter((id): id is string => !!id))];
  if (ids.length && (await db.user.count({ where: { id: { in: ids }, isActive: true, role: { in: ["SUPER_ADMIN", "STRATEGIST"] } } })) !== ids.length) return "Elige a alguien activo del equipo";
  return null;
}

/** Bell only: whoever was just put in charge by someone else hears about it. */
export async function tellAssigned(
  after: { name: string; finder: { id: string } | null; closer: { id: string } | null },
  before: { finderId: string | null; closerId: string | null },
  actor: SessionUser
): Promise<void> {
  const roles = new Map<string, string[]>();
  if (after.finder && after.finder.id !== before.finderId) roles.set(after.finder.id, ["buscarlo"]);
  if (after.closer && after.closer.id !== before.closerId) roles.set(after.closer.id, [...(roles.get(after.closer.id) ?? []), "cerrarlo"]);
  roles.delete(actor.id);
  if (!roles.size) return;
  await db.notification
    .createMany({ data: [...roles.entries()].map(([userId, what]) => ({ userId, type: "prospect_assigned", title: `Prospecto: ${after.name}`, message: `${actor.name} te puso a cargo de ${what.join(" y ")}.`, link: "/prospectos" })) })
    .catch((err) => console.error("prospect notification:", err));
}
