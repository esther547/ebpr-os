import Link from "next/link";

/** In the pauta forms: the client still has no About, so the runner will not know how to introduce them. */
export function MissingAboutHint({ clientId }: { clientId: string }) {
  return (
    <p className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800">
      Este cliente no tiene About: el runner no sabrá cómo presentarlo. <Link href={`/clients/${clientId}#about`} target="_blank" className="font-medium underline underline-offset-2">Escribirlo</Link>
    </p>
  );
}
