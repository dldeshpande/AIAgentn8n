export type Stage = "wishlist" | "applied" | "followup" | "interview" | "offer" | "rejected";
export type Priority = "low" | "medium" | "high";

export interface StageChange {
  stage: Stage;
  at: string; // ISO timestamp
}

export interface Job {
  id: string;
  company: string;
  role: string;
  stage: Stage;
  order: number;
  url?: string;
  location?: string;
  remote?: boolean;
  salaryMin?: number;
  salaryMax?: number;
  contactName?: string;
  contactEmail?: string;
  priority: Priority;
  tags: string[];
  appliedAt?: string; // YYYY-MM-DD
  followUpAt?: string; // YYYY-MM-DD
  notes?: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO
  history: StageChange[];
}

export type SortMode = "newest" | "oldest" | "company" | "priority";

export interface Filters {
  query: string;
  priority: Priority | "all";
  tag: string | "all";
  remoteOnly: boolean;
  remindersOnly: boolean;
}

export const EMPTY_FILTERS: Filters = {
  query: "",
  priority: "all",
  tag: "all",
  remoteOnly: false,
  remindersOnly: false,
};
