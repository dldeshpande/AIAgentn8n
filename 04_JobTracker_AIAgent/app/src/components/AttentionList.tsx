"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";

interface Item {
  id: string;
  application_id: string | null;
  kind: string;
  title: string;
  reason: string | null;
  due_at: string;
}

export function AttentionList({ items }: { items: Item[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(id: string, body: object) {
    setBusy(id);
    setError(null);
    try {
      await api(`/api/v1/tasks/${id}`, { body });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function draft(item: Item) {
    setBusy(item.id);
    setError(null);
    try {
      await api(`/api/v1/applications/${item.application_id}/followup-draft`, { body: {} });
      router.push("/approvals");
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  if (items.length === 0) return <p className="muted">You're all caught up. 🎉</p>;
  return (
    <div>
      {error && <p className="error">{error}</p>}
      {items.map((item) => (
        <div key={item.id} className="attention-item row between">
          <div className="stack" style={{ gap: 2, flex: 1, minWidth: 240 }}>
            <div className="row">
              <span className={`dot ${item.kind}`} />
              {item.application_id ? (
                <Link href={`/applications/${item.application_id}`}><strong>{item.title}</strong></Link>
              ) : (
                <strong>{item.title}</strong>
              )}
            </div>
            {item.reason && <span className="muted small">{item.reason}</span>}
          </div>
          <div className="row">
            {item.kind === "follow_up" && item.application_id && (
              <button className="primary" disabled={busy === item.id} onClick={() => draft(item)}>
                ✦ Draft follow-up
              </button>
            )}
            <button disabled={busy === item.id} onClick={() => act(item.id, { action: "done" })}>Done</button>
            <button disabled={busy === item.id} onClick={() => act(item.id, { action: "snooze", snooze_days: 3 })}>
              Snooze 3d
            </button>
            <button className="link" disabled={busy === item.id} onClick={() => act(item.id, { action: "dismiss" })}>
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
