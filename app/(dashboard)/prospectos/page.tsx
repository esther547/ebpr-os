import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageProspects } from "@/lib/permissions";
import { prospectSelect, prospectTeam } from "@/lib/prospects";
import { ProspectsClient } from "@/components/prospects/prospects-client";

export const metadata = { title: "Clientes que queremos firmar" };
export const dynamic = "force-dynamic";

/** Clients the agency wants to sign, and who looks for or closes each one. Strategists only. */
export default async function ProspectsPage() {
  const user = await requireUser();
  if (!canManageProspects(user)) redirect("/dashboard");
  const [prospects, team] = await Promise.all([
    db.clientProspect.findMany({ select: prospectSelect, orderBy: { name: "asc" } }),
    prospectTeam(),
  ]);
  return <ProspectsClient prospects={prospects} team={team} meId={user.id} />;
}
