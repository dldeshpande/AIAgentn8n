import type { IconName } from "@/components/Icon";
import type { Priority, Stage } from "./types";

export interface StageInfo {
  id: Stage;
  label: string;
  icon: IconName;
  hint: string;
  color: string; // CSS variable holding the stage hue
}

export const STAGES: StageInfo[] = [
  { id: "wishlist", label: "Wishlist", icon: "bookmark", hint: "Saved, not applied yet", color: "var(--st-wishlist)" },
  { id: "applied", label: "Applied", icon: "send", hint: "Application submitted", color: "var(--st-applied)" },
  { id: "followup", label: "Follow-up", icon: "message", hint: "Pinged recruiter / referral", color: "var(--st-followup)" },
  { id: "interview", label: "Interview", icon: "users", hint: "In interview rounds", color: "var(--st-interview)" },
  { id: "offer", label: "Offer", icon: "award", hint: "Received an offer", color: "var(--st-offer)" },
  { id: "rejected", label: "Rejected", icon: "ban", hint: "Got a rejection", color: "var(--st-rejected)" },
];

export const STAGE_IDS: Stage[] = STAGES.map((s) => s.id);
export const stageInfo = (id: Stage): StageInfo => STAGES.find((s) => s.id === id)!;

/** Stages that are finished: reminders and staleness don't apply. */
export const CLOSED_STAGES: Stage[] = ["offer", "rejected"];

export const PRIORITIES: { id: Priority; label: string }[] = [
  { id: "high", label: "High" },
  { id: "medium", label: "Medium" },
  { id: "low", label: "Low" },
];
