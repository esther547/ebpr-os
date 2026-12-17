// Press pitches (per client: medio, contacto, propuesta, seguimiento): client-safe constants, types and text helpers.
import type { BadgeTone } from "@/components/ui/badge";

/** The six statuses Esther asked for (Dec 17 2026). */
export const PITCH_STATUSES = ["TO_CONTACT", "PITCHED", "FOLLOW_UP", "NEGOTIATING", "CONFIRMED", "DECLINED"] as const;
export type PitchStatus = (typeof PITCH_STATUSES)[number];
export const PITCH_STATUS_LABELS: Record<PitchStatus, string> = { TO_CONTACT: "Pendiente de contactar", PITCHED: "Enviado", FOLLOW_UP: "En seguimiento", NEGOTIATING: "En negociación", CONFIRMED: "Confirmado", DECLINED: "Declinado" };
export const PITCH_STATUS_TONES: Record<PitchStatus, BadgeTone> = { TO_CONTACT: "neutral", PITCHED: "info", FOLLOW_UP: "warning", NEGOTIATING: "purple", CONFIRMED: "success", DECLINED: "danger" };
export const isOpenStatus = (s: string) => s !== "CONFIRMED" && s !== "DECLINED";
export const statusLabel = (s: string) => PITCH_STATUS_LABELS[s as PitchStatus] ?? s;

/** A pitch to the same contact within this window counts as "someone already pitched them". */
export const OVERLAP_DAYS = 45;
export const PITCH_TRANSCRIPT_MAX = 6000;

export type PitchRow = {
  id: string; journalistId: string | null; contactName: string | null; outlet: string | null; client: { id: string; name: string }; pitchedBy: { id: string; name: string };
  pitchedAt: string; status: string; subject: string | null; notes: string | null; lastUpdate: string | null; lastUpdateAt: string | null;
  followUpAt: string | null; nextAction: string | null; createdAt: string;
};
/** CONTACT = same person pitched recently; OUTLET = same outlet already worked for the same client. */
export type Overlap = { id: string; reason: "CONTACT" | "OUTLET"; contactName: string | null; outlet: string | null; subject: string | null; client: string; pitchedBy: string; pitchedById: string; pitchedAt: string; status: string };

export type PitchChange = { field: string; from: string | null; to: string | null; fromText?: string; toText?: string };
export type PitchUpdateRow = { id: string; kind: string; source: string; note: string | null; transcript: string | null; changes: PitchChange[]; createdAt: string; user: { id: string; name: string } | null };

export const PITCH_FIELD_LABELS: Record<string, string> = {
  clientId: "Cliente", pitchedById: "Responsable", outlet: "Medio", contactName: "Contacto", subject: "Propuesta", pitchedAt: "Fecha del pitch",
  status: "Estatus", followUpAt: "Próximo seguimiento", nextAction: "Acción pendiente", notes: "Notas",
};

/** What a voice note said about one pitch, once Claude organized it. Null = not mentioned. */
export type VoiceItem = {
  clientId: string | null; clientHeard: string | null; pitchId: string | null; responsibleId: string | null;
  outlet: string | null; contactName: string | null; subject: string | null; status: PitchStatus | null;
  lastUpdate: string | null; pitchedAt: string | null; followUpAt: string | null; nextAction: string | null;
};
export type VoiceSaved = { state: "saved"; created: boolean; pitch: PitchRow; updateId: string; warnings: Overlap[] };
/** CLIENT: which client? · TARGET: outlet or contact missing · MATCH: is it the pitch a teammate already has open? */
export type VoicePending = { state: "pending"; ask: "CLIENT" | "TARGET" | "MATCH"; item: VoiceItem; matches: Overlap[] };
export type VoiceOutcome = VoiceSaved | VoicePending;

export const nameKey = (s: string | null | undefined) => (s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const OUTLET_NOISE = new Set(["la", "el", "los", "las", "de", "del", "en", "tv", "the", "y", "revista", "programa"]);
const outletTokens = (s: string | null | undefined) => nameKey(s).split(" ").filter((t) => t && !OUTLET_NOISE.has(t));
/** "Despierta América" = "UNIVISION DESPIERTA AMERICA": one name holds every word of the other. */
export function sameOutlet(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = outletTokens(a), y = outletTokens(b);
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((t) => long.includes(t));
}

/** "Productora · Despierta América", whichever of the two there is. */
export const pitchTarget = (p: { outlet: string | null; contactName: string | null }) => [p.outlet, p.contactName].filter(Boolean).join(" · ") || "Sin medio";
export const dayText = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
