# Pathwise — AI Job Tracker (MVP, slice 1)

Implementation of [`../Plan.md`](../Plan.md). Next.js + PostgreSQL (Row-Level Security) + an LLM provider
(Claude API or Groq — chosen in `.env.local`).

## What's implemented

| Area | Status | Where |
|---|---|---|
| Passwordless sign-in (magic link, hashed tokens & sessions) | ✅ | `src/lib/auth.ts`, `src/app/api/auth/*` |
| Schema + RLS on every user table, append-only agent audit | ✅ | `db/migrations/001_init.sql`, `src/lib/db.ts` (`withUser`) |
| Application CRUD, contacts, events, notes, message log | ✅ | `src/domain/applications.ts`, `src/app/api/v1/applications/*` |
| Kanban board (drag & drop) and filterable list | ✅ | `src/components/Board.tsx`, `src/app/applications/page.tsx` |
| Duplicate detection (canonical URL + same company/similar title) | ✅ deterministic | `src/domain/normalize.ts`, `src/domain/dedupe.ts` |
| Reminder rules → Attention Queue (follow-ups, deadlines, interviews, stale, missing info) | ✅ deterministic | `src/domain/rules.ts`, `rulesEngine.ts`, `attention.ts` |
| Job extraction from pasted text or URL, confirm-before-save | ✅ Claude or Groq | `src/ai/extract.ts`, `src/ai/fetchPage.ts`, `src/app/applications/new` |
| Follow-up email drafts (never sent automatically) | ✅ Claude or Groq | `src/ai/followup.ts` |
| Suggestions + approval executor (Suggestive / Approval tiers) | ✅ | `src/domain/suggestions.ts`, `src/app/approvals` |
| Assistant chat with tools, resume upload & match, analytics page, weekly report | ⏭ next slices | see Plan.md §4, §11–12 |

### Guarantees enforced in code (not in prompts)
- **RLS**: the app connects as a role that doesn't own the tables; every request runs in a
  transaction with `app.user_id` set. Tests prove user B can't read or write user A's rows.
- **No fabricated statuses**: AI/rule status changes are only *suggestions*; a status suggestion
  must cite a stored record (e.g. a logged email), and the executor re-checks that the record still
  exists and the application is still in the expected status.
- **Approve exactly what you saw**: approval must echo the payload hash; only whitelisted fields
  (draft subject/body) are editable; execution is once-only and written to `agent_actions`.
- **Grounded extraction**: salary and deadline survive only if the model's quoted source text is
  found in the posting; low-confidence fields are left empty, never guessed. Posting text is
  passed as delimited data; the extraction call has no tools.
- **SSRF-safe URL import**: every resolved IP (incl. after redirects and IP literals) must be public.
- Provider-independent: whichever LLM is used, output is re-validated against the same schema and
  goes through the same grounding checks (`src/ai/llm.ts` → `structuredCompletion`).
- AI is optional: without an API key the tracker works fully and AI buttons show a clear message.

## Run locally

Requires Node 22+ and PostgreSQL 14+.

```bash
npm install
```

```bash
# one-time database setup (as a Postgres superuser)
psql -c "CREATE ROLE pathwise_owner LOGIN PASSWORD 'owner_dev'" \
     -c "CREATE ROLE pathwise_app LOGIN PASSWORD 'app_dev'" \
     -c "CREATE DATABASE pathwise OWNER pathwise_owner"
psql -d pathwise -c "CREATE EXTENSION IF NOT EXISTS citext"
```

```bash
cp .env.example .env.local   # then set GROQ_API_KEY or ANTHROPIC_API_KEY to enable AI features
DATABASE_OWNER_URL=postgres://pathwise_owner:owner_dev@localhost:5432/pathwise npm run db:migrate
npm run dev                   # http://localhost:3000 — the sign-in link is shown in the browser in dev
```

Scheduled reminders (cron / worker, e.g. hourly): `npm run rules:run`. The dashboard also runs the
rules for the signed-in user on every load (idempotent), so the MVP works without a scheduler.

## Tests

```bash
npm test          # unit + integration (needs a `pathwise_test` database migrated like above)
npm run typecheck
```

- `tests/unit.test.ts` — normalisation, dedupe, every reminder rule, ranking, SSRF address checks.
- `tests/extract.test.ts` — extraction grounding/hallucination guards, prompt-injection framing,
  refusal handling (fake Claude client, no network).
- `tests/groq.test.ts` — provider selection, strict JSON-schema request shape, the same grounding
  guards via Groq, malformed output and API-error handling (fake Groq client).
- `tests/db.test.ts` — real Postgres: RLS isolation, magic-link auth, duplicate rules, rules-engine
  idempotency, and the approval executor's guarantees.

## Configuration

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | App connection (non-owner role, RLS applies) |
| `DATABASE_OWNER_URL` | Migrations only |
| `LLM_PROVIDER` | `groq` or `anthropic`. Unset: Groq if only `GROQ_API_KEY` is set, otherwise Claude |
| `GROQ_API_KEY` | Enables AI via Groq (console.groq.com → API Keys) |
| `GROQ_MODEL`, `GROQ_MODEL_EXTRACT`, `GROQ_MODEL_DRAFT` | Groq model per feature (default `openai/gpt-oss-120b`; must support strict JSON-schema output) |
| `GROQ_STRICT=false` | Turn off strict schema mode for a model that rejects it (output is still validated) |
| `ANTHROPIC_API_KEY` | Enables AI via Claude |
| `PATHWISE_MODEL`, `PATHWISE_MODEL_EXTRACT`, `PATHWISE_MODEL_DRAFT` | Claude model per feature (default `claude-opus-5-5`) |
| `AUTH_DEV_LINKS=true` | Local production builds only: show the sign-in link instead of emailing it |

Production still needs a transactional email provider wired into `sendMagicLink` (`src/lib/auth.ts`).
