"use client";

import Link from "next/link";
import { useState } from "react";
import { api, fmtDate, fmtDateTime } from "@/lib/client";
import { BOARD_COLUMNS, CLOSED_STATUSES, STATUS_LABEL, type AppStatus } from "@/lib/schemas";

export interface Card {
  id: string;
  company: string;
  title: string;
  status: AppStatus;
  stage_order: number;
  applied_at: string | null;
  deadline_at: string | null;
  last_activity_at: string;
  next_event_at: string | null;
  location: string | null;
  source: string | null;
}

const DAY = 86_400_000;

/** Badges come only from deterministic facts (dates), never from AI output. */
function badges(c: Card) {
  const out: { text: string; tone?: "warn" | "ok" }[] = [];
  const now = Date.now();
  if (c.next_event_at) out.push({ text: `📅 ${fmtDateTime(c.next_event_at)}`, tone: "ok" });
  if (c.status === "saved" && c.deadline_at) {
    const days = Math.ceil((new Date(c.deadline_at).getTime() - now) / DAY);
    if (days >= 0 && days <= 7) out.push({ text: `deadline ${days === 0 ? "today" : `in ${days}d`}`, tone: "warn" });
  }
  const idle = Math.floor((now - new Date(c.last_activity_at).getTime()) / DAY);
  if (c.status !== "saved" && idle >= 14) out.push({ text: `idle ${idle}d`, tone: "warn" });
  return out;
}

export function Board({ initial }: { initial: Card[] }) {
  const [cards, setCards] = useState(initial);
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);

  const columns: (AppStatus | "closed")[] = showClosed ? [...BOARD_COLUMNS, "closed"] : BOARD_COLUMNS;
  const inColumn = (col: AppStatus | "closed") =>
    cards
      .filter((c) => (col === "closed" ? CLOSED_STATUSES.includes(c.status) : c.status === col))
      .sort((a, b) => a.stage_order - b.stage_order);

  async function move(id: string, to: AppStatus) {
    const card = cards.find((c) => c.id === id);
    if (!card || card.status === to) return;
    const target = inColumn(to);
    const stage_order = target.length ? target[target.length - 1].stage_order + 1 : Date.now() / 1000;
    const previous = cards;
    setCards(cards.map((c) => (c.id === id ? { ...c, status: to, stage_order } : c))); // optimistic
    setError(null);
    try {
      await api(`/api/v1/applications/${id}/status`, { body: { to_status: to, stage_order } });
    } catch (e) {
      setCards(previous);
      setError((e as Error).message);
    }
  }

  return (
    <>
      <div className="row between" style={{ marginBottom: 12 }}>
        <span className="muted small">Drag a card to change its stage. Every change is recorded in its timeline.</span>
        <label className="row" style={{ flexDirection: "row", color: "var(--text)" }}>
          <input type="checkbox" style={{ width: "auto" }} checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
          Show closed
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="board">
        {columns.map((col) => (
          <div
            key={col}
            className={`column ${over === col ? "drop" : ""}`}
            onDragOver={(e) => {
              if (col === "closed") return;
              e.preventDefault();
              setOver(col);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              if (col !== "closed") move(e.dataTransfer.getData("text/plain"), col);
            }}
          >
            <h2>
              {col === "closed" ? "Closed" : STATUS_LABEL[col]} <span className="muted">{inColumn(col).length}</span>
            </h2>
            {inColumn(col).map((c) => (
              <div
                key={c.id}
                className="job-card"
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", c.id)}
              >
                <div className="company">{c.company}</div>
                <Link href={`/applications/${c.id}`}>{c.title}</Link>
                <div className="muted small">
                  {col === "closed" && <>{STATUS_LABEL[c.status]} · </>}
                  {c.applied_at ? `Applied ${fmtDate(c.applied_at)}` : c.location ?? ""}
                </div>
                <div className="row" style={{ marginTop: 6 }}>
                  {badges(c).map((b) => (
                    <span key={b.text} className={`chip ${b.tone ?? ""}`}>{b.text}</span>
                  ))}
                </div>
                {col !== "closed" && (
                  <select
                    aria-label="Move to stage"
                    className="small"
                    style={{ marginTop: 6 }}
                    value={c.status}
                    onChange={(e) => move(c.id, e.target.value as AppStatus)}
                  >
                    {[...BOARD_COLUMNS, ...CLOSED_STATUSES].map((s) => (
                      <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
