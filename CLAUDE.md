# AITRACK — notes for Claude

A Thai monthly income/expense tracker. The owner speaks Thai: reply in Thai, and keep all UI text in Thai.
Live at https://atiwits-porsche.github.io/AITRACK/ (GitHub Pages serves `main` as is, so merging to `main` deploys).

## Rules from the owner

- Work on a `claude/...` branch. **Never push to `main` without the owner's explicit OK for that specific change**; their usual go-ahead is "เปิด PR แล้ว merge เลย" (open a PR, then merge it) or "push to main". An OK for an earlier change does not carry over.
- No force pushes. Open PRs only when asked.
- `js/config.js` holds the Supabase URL and the **publishable/anon key only**, which is public by design. Never put a `service_role` or secret key in the repo, and tell the owner not to send one.
- Keep the owner's email and personal data out of commits, PRs and requests to outside services.
- Show the result before asking to merge: run the tests, then send screenshots at iPhone size (the owner uses iPhone Safari and a desktop browser).

## Stack

- Static vanilla JS, **no build step, no dependencies**. Classic `<script>` tags, so it also works from `file://`. Don't add a bundler or framework.
- Hash routing: `#/route/param`. The routes are in the `ROUTES` object in `js/app.js`: home, categories (`#/categories/<id>` is the category detail page), summary (monthly), week, quarter, year, insights, plan, settings.
- Supabase: supabase-js@2 UMD loaded from jsdelivr, email/password auth, Row Level Security per user, realtime.
- `sw.js` uses network-first for app files (`cache: 'no-cache'`) and cache-first for the pinned supabase-js file. **Bump `CACHE` in `sw.js` whenever app files change**, so phones pick up the new version. The app reloads itself once the new worker takes over.

## Files

| File | What it holds |
|---|---|
| `js/utils.js` | Pure helpers (no DOM), unit-tested in Node: money and date formatting, month/quarter/week aggregation, `suggestIcon`, `EMOJI_GROUPS`. Exposed as `window.AIUtils` and via `module.exports`. |
| `js/store.js` | In-memory data plus a localStorage cache (per-user namespace), default categories, plan, category menus, sample data, import/export. Exposed as `window.AIStore`. |
| `js/cloud.js` | Supabase auth, offline-tolerant sync queue, pull, realtime. Exposed as `window.AICloud`. |
| `js/charts.js` | Small SVG bar and donut charts. |
| `js/app.js` | All rendering, the entry dialog (`#txDialog`), the icon picker (`#iconDialog`) and actions (the `data-act` attribute plus the `actions` map). |
| `supabase/schema.sql` | Tables `transactions` and `user_settings`, RLS and realtime. Idempotent: the owner re-runs it in the SQL Editor after schema changes. |

## Data model

- A transaction is `{id, type: 'income'|'expense', amount, categoryId, date: 'YYYY-MM-DD', time: 'HH:MM'|'', note, createdAt}`. The Supabase column for `time` is `time_of_day`.
- Entries recorded from the monthly plan have ids starting with `plan-`; sample data ids start with `sample-`.
- Categories (`{id, name, icon, other?, menus?}`), the budget and the plan are stored in one `user_settings` row: `categories` (jsonb), `budget` and `plan`.
- **Prefer storing new per-category data on the category object** (as `menus: [{id, name, price}]` does): it syncs without a schema change, and older app versions keep unknown fields.
- `cloud.js` copes with a database that lacks the newer columns and shows an upgrade notice. Keep that working whenever a column is added.

## Conventions

- Charts follow the dataviz rules already in `css/style.css`:
  - fixed category colors (`--s1`…`--s8`, `--s-other`)
  - the `--c-income` / `--c-expense` pair
  - status colors always paired with an icon and words, never color alone
- Food logic: `isFoodCat()` matches id `food` or a name containing กิน/อาหาร/ข้าว/มื้อ/food.
- Weeks run Monday to Sunday (`U.weekStart`).
- Local edits don't re-render the page automatically; only remote changes schedule a render. After changing data, call `render()`, or set `pendingRender = true` while a dialog is open.
- Escape all user text with `esc()` (`U.escapeHTML`) before putting it in HTML.

## Testing

```bash
npm test            # unit tests for js/utils.js (node:test)
npm run test:e2e    # Playwright: two "devices" against a mock Supabase (tests/e2e/mock-supabase.js)
```

- The e2e suite covers sign-in, sync, realtime, offline, menus, the week page and local-only mode. Add a step there for each new synced feature.
- Run it with `NODE_OPTIONS=` set to empty if Playwright misbehaves.
- In a cloud session, use the preinstalled Chromium via `require('playwright')`.
- To see the app by hand:
  1. Serve the repo root (`python3 -m http.server`).
  2. Stub `js/config.js` with `window.AITRACK_CONFIG={}` and set `localStorage['aitrack.mode']='local'`.
  3. Call `AIStore.loadSample()` for data.
- jsdelivr may be blocked in the sandbox; local mode works without it.

## Supabase project

The project is on the free plan and pauses after about a week without activity. The app then shows "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ต" (can't reach the server, check your internet). A scheduled task pings it twice a week. If it is paused anyway, the owner restores it from the Supabase dashboard.
