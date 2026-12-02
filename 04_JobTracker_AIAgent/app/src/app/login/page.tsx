"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { api } from "@/lib/client";

const ERRORS: Record<string, string> = {
  invalid_token: "That sign-in link is invalid or has expired. Request a new one.",
};

function LoginForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<{ sent?: boolean; devLink?: string; error?: string; busy?: boolean }>({
    error: ERRORS[params.get("error") ?? ""],
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState({ busy: true });
    try {
      const r = await api<{ devLink?: string }>("/api/auth/login", { body: { email } });
      setState({ sent: true, devLink: r.devLink });
    } catch (err) {
      setState({ error: (err as Error).message });
    }
  }

  return (
    <div className="card" style={{ maxWidth: 420, margin: "10vh auto" }}>
      <h1>Pathwise</h1>
      <p className="muted">Your job search, organised — with an assistant that tells you what to do next.</p>
      {state.sent ? (
        <div className="stack">
          <p>Check your email for a sign-in link.</p>
          {state.devLink && (
            <p className="notice small">
              Development mode: <a href={state.devLink}>sign in now</a>
            </p>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="stack">
          <label>
            Email
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </label>
          <button className="primary" disabled={state.busy}>Send sign-in link</button>
          {state.error && <p className="error">{state.error}</p>}
        </form>
      )}
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
