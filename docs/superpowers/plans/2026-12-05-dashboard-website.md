# Dashboard Website Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A password-protected, single-page dashboard (Vercel) that shows and edits what the Discord bot shows, served by a small JSON API inside the bot process.

**Architecture:** `web.js` (`node:http`, no new dependency) starts from `index.js` next to the Discord bot. Its routes call the functions the slash commands already use, plus new row-returning read functions. `web/` is a Vite + React app. Vercel rewrites `/api/*` to the PC's Tailscale Funnel address, so the page and the API share an origin.

**Tech Stack:** Node 24+ ES modules, `node:http`, `node:crypto`, `node:sqlite`; React 19, Vite, `@dnd-kit/core` + `@dnd-kit/sortable` (web only).

**Spec:** `docs/superpowers/specs/2026-12-04-dashboard-website-design.md` (read it with this plan).

**Commits:** the user commits; tasks have no commit steps.

## Global Constraints

- The backend adds no dependency to the root `package.json`. Only `web/package.json` gets new packages.
- House style: small files, plain functions, a self-check at the bottom of each backend file under `if (import.meta.main)`. No test framework.
- Every Discord slash command keeps working. The only bot change is Task 1.
- The server binds `127.0.0.1`, port `WEB_PORT` (default `8787`).
- Every `/api/*` route except `POST /api/login` needs `Authorization: Bearer <token>`. The token is an HMAC of a timestamp with `WEB_PASSWORD`, valid 30 days. There is no session table.
- Login is limited globally to 10 attempts per 10 minutes, in memory.
- Request bodies are capped at 64 KB. Every input is validated before it reaches a function.
- A handler exception returns `500 {error}` and is logged. It never reaches `process`.
- The API returns data, never Discord text, except `{ok: true, message}` after writes. Times are ISO UTC. Money is in integer cents.
- Dates and times typed on the page are sent as typed and parsed on the server by `parseWhen` (TZ from `.env`).
- Ask feeds use these sources: `#usg` → `whatsapp`, `#coursework` → `brightspace`, everything else → `everything`.
- The page is white and clean, desktop first. It must not break on a phone.

## Review Focus

1. **WhatsApp text in feeds is untrusted.** A message like `<img src=x onerror=alert(1)>` must show as text, never run. Pinned in Task 5 (`renderMarkdown` escapes before formatting).
2. **Functions that return `⚠️ …` instead of throwing.** `addSpend` with price 0 and `addHabit` for a duplicate return a warning string. The API must answer `400 {error}`, not `{ok: true}`. Pinned in Task 4.
3. **Bad typed dates (`13/45`, `tomorrow`).** `parseWhen` throws. The page must show that message, not a bare "500". Pinned in Task 4 (handler errors keep `err.message`).
4. **Discord down while the website asks.** `alert()` saves the row, then `notify()` throws. The job must still finish with the answer. Pinned in Task 4.
5. **Missing or short `WEB_PASSWORD`, or port 8787 in use.** The bot must keep running; only the web server stays off, with a logged reason. Pinned in Task 3.

---

### Task 1: Feeds match the Discord channels

**Files:**
- Modify: `notify.js` (add `sourceOf`)
- Modify: `discordbot.js:481-487` (`/ask` handler)
- Modify: `whatsapp.js:452-475` (`summarizeSince`), plus its self-check

**Interfaces:**
- Produces: `sourceOf(scope: 'whatsapp'|'school'|'all'|string) → 'whatsapp'|'brightspace'|'everything'` in `notify.js`.

- [ ] **Step 1: Write the failing checks**

In `notify.js` self-check, before the Discord send:
```js
assert.equal(sourceOf('whatsapp'), 'whatsapp');
assert.equal(sourceOf('school'), 'brightspace');
assert.equal(sourceOf('all'), 'everything');
```
In `whatsapp.js` self-check, inside the `unit` branch before `process.exit(0)`:
```js
const before = db.prepare('SELECT max(id) m FROM alerts').get().m ?? 0;
await summarizeSince(0, 'school'); // 0 hours: no messages, no Claude call
const row = db.prepare('SELECT * FROM alerts WHERE id > ?').get(before);
assert.equal(row.source, 'brightspace'); assert.equal(row.kind, 'summary');
db.prepare('DELETE FROM alerts WHERE id = ?').run(row.id);
```

- [ ] **Step 2: Run and confirm the failures**

Run: `node --env-file=.env whatsapp.js unit`. Expected: FAIL, `'summary' !== 'brightspace'`.

- [ ] **Step 3: Implement**

- Add `sourceOf` to `notify.js`.
- In `summarizeSince`, insert `(sourceOf(scope), 'summary', text)`.
- In the Discord `/ask` handler, after `ask()` returns, insert `(sourceOf(scopeOf(i.channelId)), 'ask', '❓ **q**\nanswer')` into `alerts`. Insert only, no `notify`.

- [ ] **Step 4: Run and confirm the passes**

Run: `node --env-file=.env whatsapp.js unit`. Expected: `whatsapp unit ok`. `node --check notify.js discordbot.js` passes.

---

### Task 2: Row-returning read functions

**Files:**
- Modify: `habits.js` (add `rangeStart`, `habitsData`, self-check)
- Modify: `spending.js` (`inRange` uses `rangeStart`; add `spendingData`, self-check)
- Modify: `add.js` (add `calendarRows`, self-check under `import.meta.main`)

**Interfaces:**
- Consumes: existing `counts`, `streak`, `dayKey`, `lastWeek`, `yearStart`, `typeOf`.
- Produces:
  - `rangeStart(range: 'day'|'week'|'month'|'year', now = new Date()) → 'YYYY-MM-DD'`. This is the start map now inside `spending.js` `inRange`, moved to `habits.js` and reused there.
  - `habitsData(range = 'month', now) → [{name, goal, streak, today, days: {'YYYY-MM-DD': count}}]`, sorted by name. `days` only holds keys from `rangeStart(range)` to today. `today` is today's count.
  - `spendingData(range = 'month', now) → {range, label, total, need, want, perType: {type: cents}, perDay: {day: cents}, purchases: [{id, item, cents, type, need: boolean, day}], types: SPEND_TYPES}`. Purchases are newest first.
  - `calendarRows(days = 30, now) → [{ref, type, title, course, location, due}]`, sorted by `due`. It covers local midnight today to +`days`. `ref` is `'t:'+uid` or `'e:'+id`. `type` is `typeOf(row)` or `'event'`. Use the same filter as `calendarText` with scope `all`. Unset fields are `null`.

- [ ] **Step 1: Write the failing checks**

`habits.js` self-check (inside the `try`, test habit exists):
```js
const d = habitsData('week').find((x) => x.name === name);
assert.equal(d.goal, 2); assert.equal(d.today, 0);
assert.ok(Object.keys(d.days).every((k) => k >= rangeStart('week')));
assert.equal(rangeStart('month', new Date(2026, 11, 5, 12)), '2026-12-01');
```
`spending.js` self-check (after the two adds):
```js
const s = spendingData('day');
assert.equal(s.purchases.filter((p) => p.item === tag).length, 2);
assert.equal(s.total, s.need + s.want); assert.equal(typeof s.purchases[0].need, 'boolean');
```
`add.js` new self-check:
```js
const now = new Date();
addEvent({ title: '__test_cal', date: `${now.getMonth() + 1}/${now.getDate()}`, time: '11:58pm' });
const rows = calendarRows(1);
const ev = rows.find((r) => r.title === '__test_cal');
assert.equal(ev.type, 'event'); assert.match(ev.ref, /^e:\d+$/);
deleteItem(ev.ref);
assert.ok(rows.every((r, i) => !i || rows[i - 1].due <= r.due));
console.log('add ok');
```

- [ ] **Step 2: Run and confirm the failures**

Run `node --env-file=.env habits.js`, `node --env-file=.env spending.js` and `node --env-file=.env add.js`. Expected: each FAILs with `... is not defined`.

- [ ] **Step 3: Implement the four functions per Interfaces.** `spendingData` reuses `inRange`. `rangeStart('day')` is today.

- [ ] **Step 4: Run and confirm the passes.** Expected: `habits ok`, `spending ok`, `add ok`.

---

### Task 3: `web.js` server, auth and read routes

**Files:**
- Create: `web.js`
- Modify: `index.js` (call `startWebServer()` after `startDiscordBot()`)
- Modify: `.env.example` (add `WEB_PASSWORD=` with a comment about 32+ random characters, and `WEB_PORT=`)
- Modify: `package.json` (add the `"check:web": "node --env-file=.env web.js"` script)

**Interfaces:**
- Consumes: Task 2's functions, `db`, and `wa` from `whatsapp.js`.
- Produces:
  - `startWebServer({port = WEB_PORT ?? 8787, host = '127.0.0.1'} = {}) → Promise<http.Server | null>`. It resolves `null` and logs the reason when `WEB_PASSWORD` is missing or shorter than 16 characters, or the port is busy. It never throws.
  - `makeToken(now = Date.now()) → string` (`<ms>.<hex hmac>`). `checkToken(token, now) → boolean` (good HMAC via `timingSafeEqual` and age < 30 days).
  - Routes, all JSON:
    - `POST /api/login {password}` → `{token}`, or 401. A wrong-length password must not throw. Compare HMACs of both strings with `timingSafeEqual`. The 11th attempt within 10 minutes gets 429.
    - `GET /api/calendar?days=30` → `{items: calendarRows(days)}`, with `days` clamped to 1..90.
    - `GET /api/habits?range=month` → `{range, habits: habitsData(range)}`. The range must be week, month or year, otherwise 400.
    - `GET /api/spending?range=month` → `spendingData(range)`. The range must be day, week, month or year.
    - `GET /api/feed/:channel?before=<id>`: `usg` reads `alerts.source = 'whatsapp'` and `coursework` reads `'brightspace'`. Any other channel gets 404. It returns `{items: [{id, kind, text, created_at}], more}`, newest 50 with `id < before`.
    - `GET /api/status` → `{whatsapp: wa.status}`.
  - The router is a list of `[method, RegExp, handler(ctx)]` with `ctx = {params, query, body}`. An unknown route gets 404 `{error}`. A body over 64 KB gets 413. Invalid JSON gets 400. A handler throw gets 500 `{error: err.message}` and `console.error`.

- [ ] **Step 1: Write the self-check** at the bottom of `web.js` under `if (import.meta.main)`:
```js
process.env.WEB_PASSWORD ||= 'self-check-password-0123456789';
const server = await startWebServer({ port: 0 });
const base = `http://127.0.0.1:${server.address().port}`;
const call = (path, opts = {}) => fetch(base + path, { ...opts, headers: { 'content-type': 'application/json', ...opts.headers } });
assert.equal((await call('/api/status')).status, 401);
assert.equal((await call('/api/login', { method: 'POST', body: '{"password":"x"}' })).status, 401);
const { token } = await (await call('/api/login', { method: 'POST', body: JSON.stringify({ password: process.env.WEB_PASSWORD }) })).json();
const auth = { authorization: `Bearer ${token}` };
assert.equal(checkToken(makeToken(Date.now() - 31 * 864e5)), false);
assert.ok(Array.isArray((await (await call('/api/calendar', { headers: auth })).json()).items));
assert.equal((await call('/api/habits?range=nope', { headers: auth })).status, 400);
assert.equal((await call('/api/feed/nope', { headers: auth })).status, 404);
assert.equal((await call('/api/status', { method: 'POST', headers: auth, body: 'x'.repeat(70_000) })).status, 413);
// Task 4's checks go here (they need logins left before the limit)
for (let i = 0; i < 10; i++) await call('/api/login', { method: 'POST', body: '{"password":"x"}' });
assert.equal((await call('/api/login', { method: 'POST', body: '{"password":"x"}' })).status, 429);
assert.equal(await startWebServer({ port: server.address().port }), null); // busy port: null, no throw
server.close(); console.log('web ok'); process.exit(0);
```

- [ ] **Step 2: Run and confirm the failure.** Run `npm run check:web`. Expected: FAIL, `startWebServer is not defined`.

- [ ] **Step 3: Implement `web.js` per Interfaces and add the `index.js` call.**

- [ ] **Step 4: Run and confirm the pass.** Expected: `web ok`. Then run `npm start` and check that the bot logs show the web server listening on 127.0.0.1:8787.

---

### Task 4: Write routes and ask jobs

**Files:**
- Modify: `web.js`

**Interfaces:**
- Consumes: `addTask`, `addEvent`, `finishItem`, `abandonItem`, `deleteItem` (add.js); `addHabit`, `logHabit` (habits.js); `addSpend`, `editSpend`, `deleteSpend`, `undoSpend`, `SPEND_TYPES` (spending.js); `ask` (ask.js); `alert`, `sourceOf` (notify.js).
- Produces (all need auth):
  - `POST /api/items {type, title, date, time?, course?, location?, notes?}`. `type` is one of `assignment exam quiz project task event`. `event` calls `addEvent`, anything else `addTask`. `title` is 1–200 characters.
  - `POST /api/items/:ref/done` · `POST /api/items/:ref/abandon` · `DELETE /api/items/:ref`. `:ref` is URL-encoded (`t:manual:123`).
  - `POST /api/habits {name, goal?}` · `POST /api/habits/:name/log {amount?, date?}`. `amount` is an integer from -100 to 100, default 1. `goal` is an integer from 1 to 100.
  - `POST /api/spending {item, price, type, need, date?}` · `PATCH /api/spending/:id` (same fields, all optional) · `DELETE /api/spending/:id` · `POST /api/spending/undo`. `price` is a number from 0 to 100000, `type` must be in `SPEND_TYPES`, and `need` is `need` or `want`.
  - Write responses: `{ok: true, message}`. A function message starting with `⚠️` gives `400 {error: message}`. Bad input gives `400 {error}` naming the field.
  - `POST /api/ask {channel: 'usg'|'coursework'|'everything', question}` → `{job}`. `question` is 1–2000 characters. The job calls `asker.run(question, scope, discordChannelId)` with these mappings:
    - `usg`: scope `whatsapp`, channel `DISCORD_CHANNEL_WHATSAPP`.
    - `coursework`: scope `school`, channel `DISCORD_CHANNEL_SCHOOL`.
    - `everything`: scope `all`, channel `DISCORD_CHANNEL_ID`.

    It then calls `alert(sourceOf(scope), 'ask', '❓ **q**\nanswer')` in its own try/catch, so a Discord failure is logged and the job still finishes.
  - `GET /api/ask/:job` → `{status: 'running'|'done'|'error', channel, question, answer?, error?}`, or 404. Jobs live in a `Map` and are deleted 10 minutes after they finish.
  - `export const asker = { run: ask }`, so the self-check can swap in a fake.

- [ ] **Step 1: Add the self-check lines** where Task 3's check marks them:
```js
const post = (path, body) => call(path, { method: 'POST', headers: auth, body: JSON.stringify(body) });
assert.equal((await post('/api/spending', { item: '__test_web', price: 0, type: 'grocery', need: 'need' })).status, 400);
assert.equal((await post('/api/spending', { item: '__test_web', price: 1, type: 'nope', need: 'need' })).status, 400);
assert.match((await (await post('/api/items', { type: 'task', title: 'x', date: '13/45' })).json()).error, /date/i);
assert.equal((await (await post('/api/spending', { item: '__test_web', price: 2.5, type: 'grocery', need: 'want' })).json()).ok, true);
db.prepare("DELETE FROM spending WHERE item = '__test_web'").run();
assert.equal((await post('/api/ask', { channel: 'nope', question: 'hi' })).status, 400);
asker.run = async () => 'fake answer';
const started = await (await post('/api/ask', { channel: 'usg', question: '__test_ask' })).json();
let j; do { j = await (await call(`/api/ask/${started.job}`, { headers: auth })).json(); } while (j.status === 'running');
assert.equal(j.answer, 'fake answer'); // done even if Discord failed in alert()
db.prepare("DELETE FROM alerts WHERE text LIKE '❓ **__test_ask**%'").run();
```
The self-check posts the fake ask to Discord #usg once. That is acceptable.

- [ ] **Step 2: Run and confirm the failure.** Run `npm run check:web`. Expected: FAIL, 404 on `/api/spending` POST.

- [ ] **Step 3: Implement the routes and jobs per Interfaces.**

- [ ] **Step 4: Run and confirm the pass.** Expected: `web ok`.

---

### Task 5: Web app shell: login, header, ask bar, text helpers, deploy config

**Files:**
- Create: `web/package.json` (`"type": "module"`; deps `react`, `react-dom`, `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`; dev deps `vite`, `@vitejs/plugin-react`; scripts `dev`, `build`, `check: "node text.check.js"`)
- Create: `web/index.html`, `web/vite.config.js` (`server.proxy: {'/api': 'http://localhost:8787'}`), `web/vercel.json`
- Create: `web/src/main.jsx`, `web/src/App.jsx`, `web/src/Login.jsx`, `web/src/api.js`, `web/src/text.js`, `web/src/styles.css`
- Create: `web/text.check.js`
- Create: `web/README.md` (the spec's "Running it" steps: Tailscale in WSL with systemd, `tailscale funnel --bg 8787`, putting the host into `vercel.json`, the Vercel project with root `web/` and framework Vite, local dev)
- Modify: `.gitignore` (add `web/node_modules/`, `web/dist/`)

**Interfaces:**
- Produces:
  - `web/vercel.json`: `{"rewrites": [{"source": "/api/:path*", "destination": "https://FUNNEL-HOST.ts.net/api/:path*"}]}`. Explain the placeholder in the README.
  - `api(path, {method = 'GET', body} = {}) → Promise<json>` in `api.js`:
    - Sends `Bearer localStorage.token`.
    - On 401: clears the token, dispatches `window` event `'logout'`, and throws.
    - On a network error or a 502/503/504: throws `Error('offline')`.
    - On another non-2xx: throws `Error(json.error)`.
    - After any successful non-GET: dispatches `window` event `'refresh'`.
  - `useData(path) → {data, error, reload}` (in `api.js`): fetches on mount, every 60 s, and on `'refresh'`.
  - `renderMarkdown(text) → htmlString` in `text.js`:
    - First HTML-escapes `& < > " '`.
    - Then removes `<@…>`, `<@&…>`, `<#…>` and `<t:…>` (as their escaped forms).
    - Then converts `**b**`, `*i*`, `` `c` ``, lines starting `• `/`- ` to bullets, and `\n` to `<br>`.
  - `stripMarkdown(text) → string` for toasts.
  - `parseAsk(input) → {channel: 'usg'|'coursework'|'everything', question}`. An optional leading `/ask`, then an optional `#usg|#coursework|#everything` tag (case-insensitive), then the rest trimmed.
  - `App.jsx`:
    - With no token: shows `<Login>`, which posts `/api/login` and stores the token.
    - Header, top left: a live clock (`h:mm AM`, updates each minute) and below it the date (`Thursday, December 4`).
    - Ask bar, top right. Submit calls `parseAsk`, posts `/api/ask`, and polls `/api/ask/:job` every 2 s.
    - App state `asks: {usg, coursework, everything}`. Each is `{question, status, answer, error}`.
    - `everything` renders a drop-down panel under the bar with a close button.
    - A toast area shows `stripMarkdown(message)` after writes, and errors.
    - It renders the module grid (Tasks 6–8). Until Task 8, show them in a plain fixed-order grid.

- [ ] **Step 1: Write `web/text.check.js`:**
```js
import assert from 'node:assert/strict';
import { parseAsk, renderMarkdown, stripMarkdown } from './src/text.js';
assert.deepEqual(parseAsk('/ask #usg when is the meeting?'), { channel: 'usg', question: 'when is the meeting?' });
assert.deepEqual(parseAsk('#Coursework hw due?'), { channel: 'coursework', question: 'hw due?' });
assert.deepEqual(parseAsk('what is due'), { channel: 'everything', question: 'what is due' });
assert.deepEqual(parseAsk('/ask what is due'), { channel: 'everything', question: 'what is due' });
assert.equal(renderMarkdown('<img src=x onerror=alert(1)>').includes('<img'), false);
assert.equal(renderMarkdown('**hi** <@123> `x`'), '<b>hi</b>  <code>x</code>');
assert.equal(stripMarkdown('✅ Added **HW5**'), '✅ Added HW5');
console.log('text ok');
```

- [ ] **Step 2: Run and confirm the failure.** Run `cd web && npm install && npm run check`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement the files per Interfaces.** Use a white background and a system font stack.

- [ ] **Step 4: Verify.**
  - `npm run check`: expected `text ok`.
  - `npm run build`: no errors.
  - With the bot running, `npm run dev`. A wrong password shows an error. The right one shows the header with the live clock. `#everything what is due` shows the panel with a spinner, then the answer.

---

### Task 6: Daily digest and Habits modules

**Files:**
- Create: `web/src/Module.jsx`, `web/src/modules/Digest.jsx`, `web/src/modules/Habits.jsx`

**Interfaces:**
- Consumes: `api`, `useData` (Task 5); `/api/calendar`, `/api/items*`, `/api/habits*` (Tasks 3–4).
- Produces:
  - `<Module title actions full onFull onMin gripProps offline>`. It is the frame: grip `⠿` (spread `gripProps` on it), title, `actions` slot, and `⤢` (or `⤡` when `full`). With `offline`, the body shows "PC offline".
  - Every module component takes `{full, gripProps, onFull, onMin}` and renders its own `<Module>`.
  - **Digest:** items grouped by local day. Each row has a checkbox (`POST …/done`) and a `⋯` menu (abandon, delete). `＋` opens a form: type select, title, date, time, plus course for tasks or location for events. Not full: 7 days. Full: `days=30`.
  - **Habits:** one row per habit with GitHub-style squares. Shade = `min(1, count/goal)`, in 5 steps. It shows `🔥 streak` and today `n/goal`, has a `+1` button, and clicking today's square also logs `+1`. The range switch offers week, month and year (default month). `＋` asks for a name and goal. Use CSS grid squares.

- [ ] **Step 1: Implement the three components and add them to the App grid.**
- [ ] **Step 2: Verify by hand in `npm run dev`:**
  - Add a task for tomorrow 3pm. It appears under tomorrow, and Discord `/calendar week` shows it too.
  - Check it off. It disappears.
  - A bad date shows a toast with the `parseWhen` message.
  - `+1` on a habit darkens today and updates the streak.
  - Switching the range redraws the squares.
  - Stopping the bot shows "PC offline" in both modules.

---

### Task 7: Spending and the USG / Coursework feeds

**Files:**
- Create: `web/src/modules/Spending.jsx`, `web/src/modules/Feed.jsx`

**Interfaces:**
- Consumes: `api`, `useData`, `renderMarkdown` (Task 5); `<Module>` (Task 6); `/api/spending*`, `/api/feed/:channel` (Tasks 3–4); App's `asks` state.
- Produces:
  - **Spending:**
    - Range switch: day, week, month, year (default month).
    - Total, need vs want, per-type list with emoji from `types`, and a per-day heat grid (darkest = biggest day).
    - Recent purchases: 5, or all when full. Each has edit (inline form) and delete. An undo button calls `POST /api/spending/undo`.
    - `＋` form: item, price, type select, need/want, optional date.
    - Show dollars as `(cents/100).toFixed(2)`.
  - **Feed `{channel: 'usg'|'coursework', pending, ...moduleProps}`:**
    - Newest-first items rendered with `renderMarkdown`, each with a relative time.
    - Scrolling to the bottom loads `?before=<last id>` while `more`.
    - `pending` (from `asks[channel]` while running) shows on top: the question with a spinner. When the job is done, it reloads.

- [ ] **Step 1: Implement both components and add them to the App grid** (`<Feed channel="usg">` titled "USG chat", `<Feed channel="coursework">` titled "Coursework").
- [ ] **Step 2: Verify by hand:**
  - Add a $3 grocery need. The total and the today square update, and Discord `/spending view` agrees.
  - Price 0 shows the server's "more than $0" toast.
  - Undo removes it.
  - `#usg who is on setup?` shows a spinner on top of the USG feed, then the answer as the newest item. Discord #usg got the same post, with no ping.
  - Run Discord `/summary` in #coursework. It appears in the Coursework feed.

---

### Task 8: Rearranging and full-screen split view

**Files:**
- Create: `web/src/Grid.jsx`
- Modify: `web/src/App.jsx`, `web/src/styles.css`

**Interfaces:**
- Consumes: the module components (Tasks 6–7).
- Produces:
  - Module ids: `digest`, `habits`, `spending`, `usg`, `coursework`. Sizes:
    - `digest` spans 2 rows.
    - `habits` spans 3 columns.
    - The rest span 1 × 1.
  - The grid has 4 columns, `grid-auto-flow: dense`. In split view it has 2 columns.
  - Under 700 px wide: 1 column, and split view stacks (module on top).
  - `<Grid order onOrder render={(id, gripProps) => node}>` uses `DndContext` + `SortableContext` (`rectSortingStrategy`).
    - Sensors: `PointerSensor` with `activationConstraint: {distance: 5}`, and `KeyboardSensor` with `sortableKeyboardCoordinates`.
    - Only the grip gets `listeners`/`attributes`.
    - `onDragEnd` calls `arrayMove` and saves `localStorage.order`.
    - A stored order that is missing ids or has unknown ones is repaired: keep the known ids, append the missing ones.
  - Split view: App state `full: id|null` and `side: 'left'|'right'` (from `localStorage.side`, default `'right'`).
    - `⤢` sets `full`. Opening another module replaces it. `⤡` clears it.
    - The full module renders with `full={true}` on its side. The dashboard grid fills the other half.
    - Dragging the full module's grip (`useDraggable`) past 25% of the window width toward the other side flips `side` and saves it.

- [ ] **Step 1: Implement per Interfaces.**
- [ ] **Step 2: Verify by hand:**
  - Drag spending before habits. The others slide aside, and the order survives a reload.
  - Space on a grip, then the arrows, then space moves a module by keyboard.
  - `⤢` on Habits gives the dashboard left and Habits right, with the year range available.
  - Drag Habits' grip left. The sides swap, and that survives a reload.
  - `⤡` returns to the grid.
  - A 390 px wide window shows one column with nothing cut off.

---

## Spec coverage

| Spec section | Where |
|---|---|
| Goals: modules, actions, drag, split view, password | Tasks 3–8 |
| Non-goals: setup commands stay in Discord, no mobile-first layout | Nothing built for them; Task 8 covers "not break on phone" |
| Anti-goals: no Discord text, no unauthenticated access, server can't crash the bot | Task 2 (rows), Task 3 (auth, wrapped handlers, never throws), Task 5 (markdown render) |
| Architecture, Security | Task 3 |
| API table | Tasks 2–4 |
| Ask | Task 4 (server), Task 5 (bar, panel), Task 7 (feed pending) |
| The page, Rearranging, Full screen | Tasks 5–8 |
| Feeds match Discord | Task 1 |
| Time zone | Task 4 (sent as typed, `parseWhen`) |
| Running it | Task 3 (`.env.example`), Task 5 (`README`, `vercel.json`, Vite proxy, `.gitignore`) |
| Testing | Self-checks in Tasks 1–5, manual steps in Tasks 6–8 |
