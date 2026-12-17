import type { BadgeTone } from "@/components/ui/badge";

/** Wish list of prospective clients: the stages, in order. Shared by browser and server. */
export const PROSPECT_STAGES = ["WISH", "CONTACTED", "TALKING", "WON", "LOST"] as const;
export type ProspectStageKey = (typeof PROSPECT_STAGES)[number];

export const STAGE_LABEL: Record<ProspectStageKey, string> = {
  WISH: "Por contactar",
  CONTACTED: "Contactado",
  TALKING: "En conversación",
  WON: "Cerrado",
  LOST: "Descartado",
};
export const STAGE_TONE: Record<ProspectStageKey, BadgeTone> = { WISH: "neutral", CONTACTED: "info", TALKING: "warning", WON: "success", LOST: "outline" };

export type Prospect = {
  id: string;
  name: string;
  category: string | null;
  contact: string | null;
  notes: string | null;
  stage: ProspectStageKey;
  finder: { id: string; name: string } | null;
  closer: { id: string; name: string } | null;
  createdBy: { id: string; name: string } | null;
};
