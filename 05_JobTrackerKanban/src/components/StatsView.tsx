"use client";

import { useState } from "react";
import { computeStats, funnel, reminderLabel, reminders, weeklyApplications } from "@/lib/logic";
import { STAGES } from "@/lib/stages";
import type { Job } from "@/lib/types";
import { fmtShort } from "./JobCard";

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

export function StatsView({ jobs, now, onOpen }: { jobs: Job[]; now: Date; onOpen: (id: string) => void }) {
  const stats = computeStats(jobs, now);
  const reach = funnel(jobs);
  const maxReach = Math.max(1, ...Object.values(reach));
  const weekly = weeklyApplications(jobs, now, 8);
  const due = jobs
    .map((j) => ({ job: j, rs: reminders(j, now) }))
    .filter((x) => x.rs.length)
    .sort((a, b) => (a.job.followUpAt ?? "9999").localeCompare(b.job.followUpAt ?? "9999"));

  return (
    <div className="insights">
      <div className="panel wide">
        <div className="kpis">
          <Kpi value={pct(stats.responseRate)} label="Response rate" hint="Got an interview, offer or rejection" />
          <Kpi value={pct(stats.interviewRate)} label="Interview rate" hint={`${stats.interviews} of ${stats.applied} applied`} />
          <Kpi value={stats.avgDaysToInterview === null ? "—" : `${stats.avgDaysToInterview.toFixed(1)}d`} label="Avg. time to interview" hint="From applied date to first interview" />
          <Kpi value={String(stats.reminders)} label="Need action" hint="Follow-ups due or stale cards" />
        </div>
      </div>

      <div className="panel">
        <h3>Pipeline funnel</h3>
        <p className="desc">How many jobs ever reached each stage.</p>
        {STAGES.map((s) => (
          <div key={s.id} className="funnel-row" style={{ ["--c" as string]: s.color }}>
            <span>{s.label}</span>
            <div className="funnel-track" title={`${s.label}: ${reach[s.id]}`}>
              <div className="funnel-bar" style={{ width: `${(reach[s.id] / maxReach) * 100}%` }} />
            </div>
            <span className="n">{reach[s.id]}</span>
          </div>
        ))}
      </div>

      <div className="panel">
        <h3>Applications per week</h3>
        <p className="desc">Last 8 weeks, by date applied.</p>
        <WeeklyChart data={weekly} />
      </div>

      <div className="panel wide">
        <h3>Reminders</h3>
        <p className="desc">Follow-ups coming up or overdue, and cards with no change for 14+ days.</p>
        {due.length === 0 ? (
          <p className="muted">You&apos;re all caught up. 🎉</p>
        ) : (
          <ul className="upcoming">
            {due.map(({ job, rs }) => (
              <li key={job.id}>
                <span className="dot" style={{ width: 8, height: 8, borderRadius: "50%", background: STAGES.find((s) => s.id === job.stage)!.color }} aria-hidden />
                <button type="button" onClick={() => onOpen(job.id)}>{job.role} · {job.company}</button>
                <span className="when">
                  {rs.map((r) => <span key={r.kind} className={`badge ${r.kind}`} style={{ marginLeft: 4 }}>{reminderLabel(r)}</span>)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Kpi({ value, label, hint }: { value: string; label: string; hint: string }) {
  return (
    <div className="kpi">
      <div className="val">{value}</div>
      <div className="lbl">{label}</div>
      <div className="lbl" style={{ color: "var(--faint)", fontSize: 11 }}>{hint}</div>
    </div>
  );
}

function WeeklyChart({ data }: { data: { weekStart: string; count: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 520, H = 200, padL = 28, padB = 24, padT = 10;
  const max = Math.max(4, ...data.map((d) => d.count));
  const ticks = [0, Math.round(max / 2), max];
  const slot = (W - padL) / data.length;
  const barW = Math.min(36, slot - 10);
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Applications per week bar chart">
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={padL} x2={W} y1={y(t)} y2={y(t)} />
            <text className="axis-label" x={padL - 8} y={y(t) + 4} textAnchor="end">{t}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = padL + i * slot + (slot - barW) / 2;
          const top = y(d.count);
          const h = H - padB - top;
          const r = Math.min(4, h);
          return (
            <g key={d.weekStart}>
              <rect className="bar-hit" x={padL + i * slot} y={padT} width={slot} height={H - padT - padB}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
              {d.count > 0 && (
                <path className={`bar ${hover === i ? "active" : ""}`} pointerEvents="none"
                  d={`M${x},${H - padB} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${H - padB} Z`} />
              )}
              <text className="axis-label" x={x + barW / 2} y={H - 6} textAnchor="middle">{fmtShort(d.weekStart)}</text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: `${((padL + hover * slot + slot / 2) / W) * 100}%`, top: `${(y(data[hover].count) / H) * 100}%` }}>
          Week of {fmtShort(data[hover].weekStart)}: <strong>{data[hover].count}</strong> applied
        </div>
      )}
      <table className="sr-only">
        <thead><tr><th>Week of</th><th>Applications</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.weekStart}><td>{d.weekStart}</td><td>{d.count}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
