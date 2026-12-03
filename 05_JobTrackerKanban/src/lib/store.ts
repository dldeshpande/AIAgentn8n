"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isoDate, mergeJobs, moveJob, newId, sanitizeJob } from "./logic";
import type { Job, Stage } from "./types";

const KEY = "job-tracker-kanban:v1";

export function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export type JobDraft = Omit<Job, "id" | "order" | "createdAt" | "updatedAt" | "history">;

export function useJobs() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const deleted = useRef<Job | null>(null);

  useEffect(() => {
    const now = new Date();
    const stored = readLocal<unknown[]>(KEY, []);
    setJobs(Array.isArray(stored) ? stored.flatMap((r) => sanitizeJob(r, now) ?? []) : []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (loaded) setSaveFailed(!writeLocal(KEY, jobs));
  }, [jobs, loaded]);

  const add = useCallback((draft: JobDraft) => {
    const now = new Date();
    const stamp = now.toISOString();
    const job: Job = {
      ...draft,
      id: newId(),
      order: -1,
      appliedAt: draft.appliedAt ?? (draft.stage !== "wishlist" ? isoDate(now) : undefined),
      createdAt: stamp,
      updatedAt: stamp,
      history: [{ stage: draft.stage, at: stamp }],
    };
    // New cards go to the top of their column.
    setJobs((prev) => moveJob([job, ...prev], job.id, job.stage, 0, now));
    return job.id;
  }, []);

  const update = useCallback((id: string, draft: JobDraft) => {
    const now = new Date();
    setJobs((prev) => {
      const current = prev.find((j) => j.id === id);
      if (!current) return prev;
      const stageChanged = current.stage !== draft.stage;
      const next = prev.map((j) =>
        j.id === id ? { ...j, ...draft, stage: current.stage, updatedAt: now.toISOString() } : j);
      return stageChanged ? moveJob(next, id, draft.stage, 0, now) : next;
    });
  }, []);

  const move = useCallback((id: string, to: Stage, index: number | null) => {
    setJobs((prev) => moveJob(prev, id, to, index, new Date()));
  }, []);

  const remove = useCallback((id: string) => {
    setJobs((prev) => {
      deleted.current = prev.find((j) => j.id === id) ?? null;
      return prev.filter((j) => j.id !== id);
    });
  }, []);

  const undoRemove = useCallback(() => {
    const job = deleted.current;
    deleted.current = null;
    if (job) setJobs((prev) => (prev.some((j) => j.id === job.id) ? prev : [...prev, job]));
  }, []);

  const replaceAll = useCallback((incoming: Job[]) => setJobs(incoming), []);
  const merge = useCallback((incoming: Job[]) => setJobs((prev) => mergeJobs(prev, incoming)), []);

  return { jobs, loaded, saveFailed, add, update, move, remove, undoRemove, replaceAll, merge };
}
