import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ClientHeader } from "@/components/clients/client-header";
import { PitchesBoard } from "@/components/pitches/pitches-board";
import { availabilityNowFor } from "@/lib/client-availability";
import { canUsePitches, loadPitchBoard } from "@/lib/press-pitches";

type Props = { params: Promise<{ clientId: string }> };

export const metadata = { title: "Prensa" };
export const dynamic = "force-dynamic";

/** Prensa tab: all the press work the team is doing for this client. */
export default async function ClientPressPage({ params }: Props) {
  const user = await requireUser();
  const { clientId } = await params;
  if (!canUsePitches(user)) redirect(`/clients/${clientId}`);
  const client = await db.client.findUnique({
    where: { id: clientId },
    select: { id: true, name: true, status: true, monthlyTarget: true, industry: true, cycleDay: true, goalsOwed: true, focusNote: true, agendaDocUrl: true },
  });
  if (!client) notFound();
  const [availabilityNow, { pitches, clients, publicists }] = await Promise.all([availabilityNowFor(client.id), loadPitchBoard(clientId)]);
  return (
    <>
      <ClientHeader availabilityNow={availabilityNow} client={client} counts={{ press: pitches.length }} />
      <PitchesBoard client={{ id: client.id, name: client.name }} initialPitches={pitches} clients={clients} publicists={publicists} currentUserId={user.id} isAdmin={user.role === "SUPER_ADMIN"} />
    </>
  );
}
