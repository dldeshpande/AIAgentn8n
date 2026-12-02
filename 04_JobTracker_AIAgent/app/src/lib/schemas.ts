import { z } from "zod";

export const STATUSES = [
  "saved", "applied", "screening", "interviewing", "offer",
  "accepted", "declined", "rejected", "withdrawn", "ghosted",
] as const;
export type AppStatus = (typeof STATUSES)[number];

/** Kanban columns (open pipeline). Closed statuses are shown in a collapsed "Closed" column. */
export const BOARD_COLUMNS: AppStatus[] = ["saved", "applied", "screening", "interviewing", "offer"];
export const CLOSED_STATUSES: AppStatus[] = ["accepted", "declined", "rejected", "withdrawn", "ghosted"];
export const ACTIVE_STATUSES: AppStatus[] = ["applied", "screening", "interviewing", "offer"];

export const STATUS_LABEL: Record<AppStatus, string> = {
  saved: "Saved", applied: "Applied", screening: "Screening", interviewing: "Interviewing",
  offer: "Offer", accepted: "Accepted", declined: "Declined", rejected: "Rejected",
  withdrawn: "Withdrawn", ghosted: "Ghosted",
};

const optionalText = (max: number) =>
  z.string().trim().max(max).transform((v) => (v === "" ? null : v)).nullable().optional();
const optionalDate = z
  .union([z.iso.datetime({ offset: true }), z.iso.date(), z.literal(""), z.null()])
  .transform((v) => (v ? new Date(v).toISOString() : null))
  .optional();
const money = z.number().nonnegative().max(100_000_000).nullable().optional();

export const ApplicationInput = z
  .object({
    company: z.string().trim().min(1).max(200),
    title: z.string().trim().min(1).max(200),
    status: z.enum(STATUSES).default("saved"),
    location: optionalText(200),
    remote_type: z.enum(["onsite", "hybrid", "remote"]).nullable().optional(),
    salary_min: money,
    salary_max: money,
    salary_currency: z.string().trim().length(3).toUpperCase().nullable().optional(),
    salary_period: z.enum(["year", "month", "day", "hour"]).nullable().optional(),
    source: optionalText(50),
    source_url: z.url({ protocol: /^https?$/ }).nullable().optional().or(z.literal("").transform(() => null)),
    application_url: z.url({ protocol: /^https?$/ }).nullable().optional().or(z.literal("").transform(() => null)),
    job_description: optionalText(50_000),
    jd_summary: optionalText(2_000),
    skills_required: z.array(z.string().trim().min(1).max(80)).max(60).optional(),
    skills_nice: z.array(z.string().trim().min(1).max(80)).max(60).optional(),
    applied_at: optionalDate,
    deadline_at: optionalDate,
    priority: z.number().int().min(0).max(3).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    extraction_meta: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .refine((v) => v.salary_min == null || v.salary_max == null || v.salary_min <= v.salary_max, {
    message: "salary_min must be ≤ salary_max",
    path: ["salary_min"],
  });
export type ApplicationInput = z.output<typeof ApplicationInput>;

/** PATCH: every field optional; `version` required for optimistic locking. */
export const ApplicationPatch = z.object({
  version: z.number().int().positive(),
  fields: z
    .object({
      company: z.string().trim().min(1).max(200),
      title: z.string().trim().min(1).max(200),
      location: optionalText(200),
      remote_type: z.enum(["onsite", "hybrid", "remote"]).nullable(),
      salary_min: money,
      salary_max: money,
      salary_currency: z.string().trim().length(3).toUpperCase().nullable(),
      salary_period: z.enum(["year", "month", "day", "hour"]).nullable(),
      source: optionalText(50),
      source_url: z.url({ protocol: /^https?$/ }).nullable().or(z.literal("").transform(() => null)),
      application_url: z.url({ protocol: /^https?$/ }).nullable().or(z.literal("").transform(() => null)),
      job_description: optionalText(50_000),
      jd_summary: optionalText(2_000),
      skills_required: z.array(z.string().trim().min(1).max(80)).max(60),
      skills_nice: z.array(z.string().trim().min(1).max(80)).max(60),
      applied_at: optionalDate,
      deadline_at: optionalDate,
      priority: z.number().int().min(0).max(3),
      tags: z.array(z.string().trim().min(1).max(40)).max(20),
    })
    .partial(),
});

export const StatusChange = z.object({
  to_status: z.enum(STATUSES),
  stage_order: z.number().optional(),
});

export const NoteInput = z.object({ body: z.string().trim().min(1).max(10_000) });

export const EventInput = z.object({
  type: z.enum(["interview", "assessment", "deadline", "other"]),
  title: optionalText(200),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }).nullable().optional(),
  location: optionalText(200),
  meeting_url: z.url({ protocol: /^https?$/ }).nullable().optional().or(z.literal("").transform(() => null)),
  confirmed: z.boolean().optional(),
  prep_notes: optionalText(5_000),
});

export const ContactInput = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.email().nullable().optional().or(z.literal("").transform(() => null)),
  title: optionalText(200),
  linkedin_url: z.url().nullable().optional().or(z.literal("").transform(() => null)),
  role: z.enum(["recruiter", "hiring_manager", "referrer", "interviewer", "other"]).default("recruiter"),
});

export const CommunicationInput = z.object({
  direction: z.enum(["inbound", "outbound"]),
  channel: z.enum(["email", "phone", "linkedin", "in_person", "other"]).default("email"),
  subject: optionalText(300),
  body_text: optionalText(20_000),
  occurred_at: z.iso.datetime({ offset: true }).optional(),
  contact_id: z.uuid().nullable().optional(),
});

export const TaskAction = z.object({
  action: z.enum(["done", "dismiss", "snooze"]),
  snooze_days: z.number().int().min(1).max(30).optional(),
});

export const ProfilePatch = z
  .object({
    timezone: z.string().min(1).max(64).refine((tz) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Unknown timezone"),
    follow_up_days: z.number().int().min(1).max(60),
    stale_days: z.number().int().min(3).max(120),
    ghost_days: z.number().int().min(3).max(120),
    target_roles: z.array(z.string().trim().min(1).max(80)).max(10),
  })
  .partial();
