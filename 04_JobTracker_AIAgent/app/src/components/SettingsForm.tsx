"use client";

import { useState } from "react";
import { api } from "@/lib/client";

interface Settings {
  timezone: string;
  follow_up_days: number;
  stale_days: number;
  ghost_days: number;
}

export function SettingsForm({ initial }: { initial: Settings }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: Number(e.target.value) });

  return (
    <form
      className="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/api/v1/me/profile", { method: "PATCH", body: v });
          setMsg("Saved.");
        } catch (err) {
          setMsg((err as Error).message);
        }
      }}
    >
      <h2>Reminders</h2>
      <label>Suggest a follow-up this many days after applying
        <input type="number" min={1} max={60} value={v.follow_up_days} onChange={num("follow_up_days")} />
      </label>
      <label>Flag an application as inactive after this many days without activity
        <input type="number" min={3} max={120} value={v.stale_days} onChange={num("stale_days")} />
      </label>
      <label>Suggest "Ghosted" this many days after your last follow-up (you always confirm)
        <input type="number" min={3} max={120} value={v.ghost_days} onChange={num("ghost_days")} />
      </label>
      <label>Timezone
        <input value={v.timezone} onChange={(e) => setV({ ...v, timezone: e.target.value })} />
      </label>
      <div className="row">
        <button className="primary">Save</button>
        <button type="button" onClick={() => setV({ ...v, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}>
          Use this device's timezone
        </button>
      </div>
      {msg && <p className="small">{msg}</p>}
    </form>
  );
}
