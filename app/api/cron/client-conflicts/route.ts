import { NextRequest, NextResponse } from "next/server";
import { authorizeCron, NO_STORE } from "@/lib/cron-auth";
import { sweepClientConflicts, warnClientConflicts } from "@/lib/client-conflicts";

/**
 * Agenda conflicts of the clients (lib/client-conflicts.ts): tells each client's encargado about every
 * conflict they have not been told about yet. Also part of the daily cron; this route runs it on demand.
 *   ?dry=1          report only, nothing is sent or recorded
 *   ?clients=a,b    only these clients
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const dryRun = url.searchParams.get("dry") === "1";
  const only = (url.searchParams.get("clients") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  try {
    const report = only.length ? await warnClientConflicts(only, { dryRun }) : await sweepClientConflicts({ dryRun });
    return NextResponse.json({ dryRun, found: report.found, fresh: report.fresh, emails: report.emails.map((e) => ({ conflicts: e.conflicts })), conflicts: report.conflicts.map((c) => ({ client: c.clientName, kind: c.kind, day: c.dayKey, text: c.text })) }, { headers: NO_STORE });
  } catch (err) {
    console.error("GET /api/cron/client-conflicts failed:", err);
    return NextResponse.json({ error: "Could not check the agenda conflicts" }, { status: 500, headers: NO_STORE });
  }
}
