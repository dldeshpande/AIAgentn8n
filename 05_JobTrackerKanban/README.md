# Job Tracker — Kanban

A dark, glassy Kanban board for your job hunt. No account, no server: everything is stored in your browser (localStorage). Next.js 16 + React 19 + TypeScript, plain CSS, no UI or chart libraries.

## Features

**Board**
- Six stages: Wishlist → Applied → Follow-up → Interview → Offer → Rejected, each with its own color, a count, a "+" quick-add and an empty drop zone.
- Drag cards between columns. Pick **Custom order** in the sort menu to reorder cards inside a column too.
- On touch screens, use the card's `⋯` menu to move it. With the keyboard, focus a card and press `Shift`+`←`/`→`.
- Cards show an initials avatar, a priority stripe, location/remote, salary range, applied date and tags.

**Details modal**: company, role, stage, priority, link, location, remote, salary range, applied and follow-up dates, contact, tags (with suggestions) and notes. Every stage change is logged in a timeline. Deleting a job can be undone.

**Search, sort, filter**: search across company, role, location, notes and tags. Sort by newest, oldest, company, priority or custom order. Filter chips for priority, remote, "needs action" and tag.

**Reminders**: cards show badges when a follow-up is due, overdue or coming up within 2 days. Cards with no change for 14+ days are marked stale. The 🔔 count in the header filters to the jobs that need action.

**Insights tab**: response rate, interview rate, average days from applying to first interview, a pipeline funnel, applications per week (last 8 weeks) and a reminders list.

**Discover (AI job search with Groq)**: a third tab that searches live openings across companies.
- Type what you want in plain English ("remote senior React engineer at a fintech"). Groq turns it into title, skill, location and remote filters.
- Listings come from companies' official public job boards: [Greenhouse](https://developers.greenhouse.io/job-board.html), [Lever](https://github.com/lever/postings-api) and [Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api). No scraping, and no key needed for these.
- About 40 companies are built in (Stripe, Airbnb, Figma, Anthropic, OpenAI, Notion, Spotify…). Add any other company by pasting its Greenhouse, Lever or Ashby careers link.
- Groq scores the top matches 0–100 against your search and an optional "About me", with a one-line reason, a short summary, seniority and tech stack.
- **Save to Wishlist** opens the Add job form prefilled (company, role, link, location, remote, salary, tags, notes) so you can review it first.
- Pay is only shown when the posting itself states it. Any salary the AI reports is dropped unless every number appears in the posting.
- Posting text is sent to Groq as data, and the prompt tells it to ignore instructions inside postings. The model has no tools, and its output is validated (unknown ids dropped, scores clamped).
- Without `GROQ_API_KEY`, Discover still works as a keyword search.

**Data**: Export downloads a JSON backup. Import validates and sanitizes the file, then lets you merge it with your current jobs or replace them.

**Polish**: light/dark theme toggle (remembered), keyboard shortcuts, responsive layout with snap-scrolling columns on phones.

| Shortcut | Action |
|---|---|
| `N` | New job |
| `/` | Focus search |
| `B` / `I` / `D` | Board / Insights / Discover |
| `Shift`+`←`/`→` | Move focused card to the previous/next stage |
| `Esc` | Close dialog |

## Run

Requires Node 22+.

```bash
npm install
npm run dev        # http://localhost:3000
```

```bash
npm test           # unit tests (board logic + Discover: job-board parsing, Groq handling, ranking, input checks)
npm run typecheck
npm run build
```

## Groq setup

1. Create a key at [console.groq.com/keys](https://console.groq.com/keys).
2. Local: copy `.env.example` to `.env.local` and set `GROQ_API_KEY`.
3. Vercel: Project → Settings → Environment Variables → add `GROQ_API_KEY`, then redeploy.

The key is only read on the server (`src/server/groq.ts`). The browser only learns whether AI is on.

On Groq's free tier each model allows about 8,000 tokens per minute. One AI search uses roughly 5–7k, so expect about three full AI searches a minute. When the main model is rate limited, the search falls back to `GROQ_MODEL_FAST`, then to keyword results, and says so on screen. Raise `GROQ_RANK_LIMIT` on a paid plan to rank more than the top 20 matches.

## Deploy

Import the repo in Vercel and set the project's **Root Directory** to `05_JobTrackerKanban`. The board is a static page; Discover adds two serverless API routes (`/api/search`, `/api/companies`), which Vercel runs automatically.

Or deploy from this folder with the CLI: `npx vercel deploy --prod`.

**Private deploy.** Keep the site private with Vercel's built-in **Deployment Protection → Vercel Authentication** (Project → Settings → Deployment Protection). Visitors then see a "You Need Access" page and must sign in with a Vercel account you approve. The setting "Standard Protection" (`all_except_custom_domains`) covers every `*.vercel.app` URL, including production. If you add a custom domain, that domain stays public unless you protect all deployments (paid plans) or add an in-app login. Protection also covers `/api/*`, so nobody outside can use your Groq quota.

## Layout

| Path | What |
|---|---|
| `src/app/page.tsx` | Page: header, stat tiles, filters, tabs, dialogs, toast, shortcuts |
| `src/components/Board.tsx`, `JobCard.tsx` | Columns, drag & drop, cards |
| `src/components/JobModal.tsx` | Add/edit form and stage timeline |
| `src/components/StatsView.tsx` | Insights tab (SVG charts) |
| `src/lib/logic.ts` | Pure logic: filters, sorting, reminders, stats, moves, import/export |
| `src/lib/store.ts` | `useJobs` hook: localStorage persistence, undo |
| `src/components/DiscoverView.tsx` | Discover tab: search, company picker, results |
| `src/app/api/search/route.ts`, `src/server/*` | Search API: job-board fetchers, Groq client, ranking pipeline, input checks and rate limit |
| `tests/logic.test.ts`, `tests/discover.test.ts` | Vitest tests (no network) |
