"use client";

/** Browser-side JSON fetch helper for the REST API. Throws ApiError with the server's message. */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: init.body === undefined ? undefined : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) window.location.href = "/login";
    const detail = Array.isArray(data.details)
      ? data.details.map((d: { path: string; message: string }) => `${d.path}: ${d.message}`).join("; ")
      : "";
    throw new ApiError(res.status, data.type ?? "error", [data.title ?? "Request failed", detail].filter(Boolean).join(" — "), data.details);
  }
  return data as T;
}

export const fmtDate = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";

export const fmtDateTime = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

/** ISO string → value for <input type="datetime-local"> / "date" in the browser's timezone. */
export const toLocalInput = (d: string | Date | null | undefined, kind: "date" | "datetime-local" = "date") => {
  if (!d) return "";
  const x = new Date(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  return kind === "date" ? date : `${date}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
};

/** Value from a date / datetime-local input → ISO string with offset (or null). */
export const fromLocalInput = (v: string) => (v ? new Date(v.length === 10 ? `${v}T12:00` : v).toISOString() : null);
