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

**Data**: Export downloads a JSON backup. Import validates and sanitizes the file, then lets you merge it with your current jobs or replace them.

**Polish**: light/dark theme toggle (remembered), keyboard shortcuts, responsive layout with snap-scrolling columns on phones.

| Shortcut | Action |
|---|---|
| `N` | New job |
| `/` | Focus search |
| `B` / `I` | Board / Insights |
| `Shift`+`←`/`→` | Move focused card to the previous/next stage |
| `Esc` | Close dialog |

## Run

Requires Node 22+.

```bash
npm install
npm run dev        # http://localhost:3000
```

```bash
npm test           # unit tests for filtering, sorting, reminders, stats, moves, import validation
npm run typecheck
npm run build
```

## Deploy

The page is fully static, so it deploys to Vercel as-is: import the repo and set the project's **Root Directory** to `05_JobTrackerKanban`.

## Layout

| Path | What |
|---|---|
| `src/app/page.tsx` | Page: header, stat tiles, filters, tabs, dialogs, toast, shortcuts |
| `src/components/Board.tsx`, `JobCard.tsx` | Columns, drag & drop, cards |
| `src/components/JobModal.tsx` | Add/edit form and stage timeline |
| `src/components/StatsView.tsx` | Insights tab (SVG charts) |
| `src/lib/logic.ts` | Pure logic: filters, sorting, reminders, stats, moves, import/export |
| `src/lib/store.ts` | `useJobs` hook: localStorage persistence, undo |
| `tests/logic.test.ts` | Vitest tests |
