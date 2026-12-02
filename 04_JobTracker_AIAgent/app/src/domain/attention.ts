/**
 * Attention Queue ranking — deterministic and explainable.
 * score = kind weight + overdue bonus (2 points/day, capped at 20).
 */

export const KIND_WEIGHT: Record<string, number> = {
  event: 100,
  deadline: 90,
  follow_up: 70,
  custom: 60,
  stale: 40,
  missing_info: 20,
};

export interface RankableTask {
  kind: string;
  due_at: Date | string;
}

export function attentionScore(t: RankableTask, now: Date): number {
  const due = new Date(t.due_at).getTime();
  const overdueDays = Math.max(0, (now.getTime() - due) / 86_400_000);
  return (KIND_WEIGHT[t.kind] ?? 50) + Math.min(20, Math.floor(overdueDays) * 2);
}

export function rankAttention<T extends RankableTask>(items: T[], now: Date): (T & { score: number })[] {
  return items
    .map((t) => ({ ...t, score: attentionScore(t, now) }))
    .sort((a, b) => b.score - a.score || new Date(a.due_at).getTime() - new Date(b.due_at).getTime());
}
