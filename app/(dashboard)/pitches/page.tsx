import { redirect } from "next/navigation";
import { ROLE_HOME, requireUser } from "@/lib/auth";
import { canUsePitches, loadPitchBoard } from "@/lib/press-pitches";
import { PitchesBoard } from "@/components/pitches/pitches-board";

export const metadata = { title: "Pitches de prensa" };
export const dynamic = "force-dynamic";

export default async function PitchesPage() {
  const user = await requireUser();
  if (!canUsePitches(user)) redirect(ROLE_HOME[user.role]);
  const { pitches, clients, publicists } = await loadPitchBoard();
  return <PitchesBoard initialPitches={pitches} clients={clients} publicists={publicists} currentUserId={user.id} isAdmin={user.role === "SUPER_ADMIN"} />;
}
