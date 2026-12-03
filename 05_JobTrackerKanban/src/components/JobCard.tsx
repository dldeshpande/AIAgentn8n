"use client";

import { useEffect, useRef, useState } from "react";
import { formatSalary, initials, reminderLabel, reminders } from "@/lib/logic";
import { STAGES } from "@/lib/stages";
import { Icon } from "./Icon";
import type { Job, Stage } from "@/lib/types";

export function avatarColor(company: string): string {
  let h = 0;
  for (const ch of company.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `linear-gradient(135deg, hsl(${h} 60% 48%), hsl(${(h + 40) % 360} 60% 38%))`;
}

const BADGE_ICON = { overdue: "alert", today: "clock", soon: "bell", stale: "hourglass" } as const;

interface Props {
  job: Job;
  now: Date;
  dragging: boolean;
  onOpen: () => void;
  onMove: (to: Stage) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

export function JobCard({ job, now, dragging, onOpen, onMove, onDragStart, onDragEnd }: Props) {
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  const salary = formatSalary(job.salaryMin, job.salaryMax);
  const idx = STAGES.findIndex((s) => s.id === job.stage);

  return (
    <div
      ref={ref}
      className={`card ${dragging ? "dragging" : ""}`}
      data-id={job.id}
      data-priority={job.priority}
      draggable
      tabIndex={0}
      role="button"
      aria-label={`${job.role} at ${job.company}. Press Enter to open, Shift+Arrow keys to move between stages.`}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", job.id);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest(".card-move, .move-menu")) return;
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); }
        if (e.shiftKey && e.key === "ArrowRight" && idx < STAGES.length - 1) { e.preventDefault(); onMove(STAGES[idx + 1].id); }
        if (e.shiftKey && e.key === "ArrowLeft" && idx > 0) { e.preventDefault(); onMove(STAGES[idx - 1].id); }
      }}
    >
      <div className="card-top">
        <div className="avatar" style={{ background: avatarColor(job.company) }} aria-hidden>{initials(job.company)}</div>
        <div className="card-title">
          <div className="role">{job.role}</div>
          <div className="company">{job.company}</div>
        </div>
      </div>

      {(job.location || job.remote || salary || job.appliedAt) && (
        <div className="card-meta">
          {(job.location || job.remote) && <span><Icon name="pin" size={13} /> {[job.location, job.remote ? "Remote" : null].filter(Boolean).join(" · ")}</span>}
          {salary && <span><Icon name="money" size={13} /> {salary}</span>}
          {job.appliedAt && job.stage !== "wishlist" && <span><Icon name="calendar" size={13} /> {fmtShort(job.appliedAt)}</span>}
        </div>
      )}

      {job.tags.length > 0 && (
        <div className="tags">{job.tags.slice(0, 4).map((t) => <span key={t} className="tag">{t}</span>)}</div>
      )}

      {reminders(job, now).length > 0 && (
        <div className="badges">
          {reminders(job, now).map((r) => (
            <span key={r.kind} className={`badge ${r.kind}`}><Icon name={BADGE_ICON[r.kind]} size={12} /> {reminderLabel(r)}</span>
          ))}
        </div>
      )}

      <button
        type="button"
        className="btn ghost card-move"
        aria-label="Move to stage"
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((m) => !m)}
      ><Icon name="more" size={16} /></button>
      {menu && (
        <div className="move-menu" role="menu">
          {STAGES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="menuitem"
              disabled={s.id === job.stage}
              onClick={() => { setMenu(false); onMove(s.id); }}
            >
              <span style={{ color: s.color, display: "inline-flex" }}><Icon name={s.icon} size={14} /></span> {s.id === job.stage ? `In ${s.label}` : `Move to ${s.label}`}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function fmtShort(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
