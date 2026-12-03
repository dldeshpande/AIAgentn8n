"use client";

import { Fragment, useState } from "react";
import { sortJobs } from "@/lib/logic";
import { STAGES } from "@/lib/stages";
import type { Job, SortMode, Stage } from "@/lib/types";
import { Icon } from "./Icon";
import { JobCard } from "./JobCard";

interface Props {
  jobs: Job[]; // already filtered
  totalJobs: number;
  sort: SortMode | "manual";
  now: Date;
  onOpen: (id: string) => void;
  onAdd: (stage: Stage) => void;
  onMove: (id: string, to: Stage, index: number | null) => void;
}

export function Board({ jobs, totalJobs, sort, now, onOpen, onAdd, onMove }: Props) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [target, setTarget] = useState<{ stage: Stage; index: number } | null>(null);
  const manual = sort === "manual";

  function indexAt(col: HTMLElement, y: number): number {
    const cards = [...col.querySelectorAll<HTMLElement>(".card")].filter((c) => c.dataset.id !== dragId);
    const i = cards.findIndex((c) => {
      const r = c.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return i === -1 ? cards.length : i;
  }

  return (
    <div className="board-wrap">
      <div className="board">
        {STAGES.map((stage) => {
          const cards = sortJobs(jobs.filter((j) => j.stage === stage.id), sort);
          // Drop-line positions count only the cards that aren't being dragged.
          const others = cards.filter((c) => c.id !== dragId);
          const lineBefore = (job: Job) => manual && target?.stage === stage.id && others[target.index]?.id === job.id;
          const isTarget = target?.stage === stage.id;
          return (
            <section
              key={stage.id}
              className={`column ${isTarget ? "drop-target" : ""}`}
              style={{ ["--c" as string]: stage.color }}
              aria-label={`${stage.label} column, ${cards.length} jobs`}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const index = indexAt(e.currentTarget, e.clientY);
                if (target?.stage !== stage.id || target.index !== index) setTarget({ stage: stage.id, index });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setTarget(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const id = dragId ?? e.dataTransfer.getData("text/plain");
                const index = indexAt(e.currentTarget, e.clientY);
                setTarget(null);
                setDragId(null);
                if (id) onMove(id, stage.id, manual ? index : null);
              }}
            >
              <header className="col-head">
                <span className="col-icon"><Icon name={stage.icon} size={15} /></span>
                <h2>{stage.label}</h2>
                <span className="pill">{cards.length}</span>
                <button type="button" className="btn ghost icon add" onClick={() => onAdd(stage.id)} aria-label={`Add job to ${stage.label}`} title={`Add to ${stage.label}`}><Icon name="plus" size={16} /></button>
              </header>
              <div className="col-body">
                {cards.map((job) => (
                  <Fragment key={job.id}>
                    {lineBefore(job) && <div className="drop-line" />}
                    <JobCard
                      job={job}
                      now={now}
                      dragging={dragId === job.id}
                      onOpen={() => onOpen(job.id)}
                      onMove={(to) => onMove(job.id, to, null)}
                      onDragStart={() => setDragId(job.id)}
                      onDragEnd={() => { setDragId(null); setTarget(null); }}
                    />
                  </Fragment>
                ))}
                {manual && isTarget && target.index >= others.length && others.length > 0 && <div className="drop-line" />}
                {cards.length === 0 && (
                  <div className="empty-zone">
                    <span className="empty-icon"><Icon name={stage.icon} size={18} /></span>
                    <span>{stage.hint}</span>
                    <span>Drop a card here</span>
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {totalJobs === 0 && (
        <p className="board-empty">
          Nothing here yet. Hit <button type="button" onClick={() => onAdd("wishlist")}>+ Add job</button> to start tracking.
        </p>
      )}
    </div>
  );
}
