import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { canManageRunners, isRunner } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/** GET: the recording, for the team and the runners only (never clients). Answers byte ranges: iPhone asks for them. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  let user;
  try { user = await requireUser(); } catch { return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); }
  if (!canManageRunners(user) && !isRunner(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const note = await db.pautaVoiceNote.findUnique({ where: { id: params.id }, select: { data: true, mimeType: true } });
  if (!note) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const size = note.data.length;
  const headers: Record<string, string> = {
    "Content-Type": note.mimeType,
    "Accept-Ranges": "bytes",
    // Nothing stays in the browser: the next person on a shared computer may not be allowed to hear it.
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };

  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (m && (m[1] || m[2])) {
    // "bytes=-500" = the last 500 bytes.
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    return new NextResponse(new Uint8Array(note.data.subarray(start, end + 1)), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) } });
  }
  return new NextResponse(new Uint8Array(note.data), { headers: { ...headers, "Content-Length": String(size) } });
}
