# Dashboard website: design

Date: 2026-12-04. Status: draft, waiting for approval.

## Why

The Discord bot works the way Brandon wants. What it doesn't do is look good: everything arrives as Discord text, emoji grids and scrolling channels. He wants one clean page that shows everything at once and lets him do the everyday actions there. Discord stays for the instant @ alerts (and, for now, the rarely used setup commands).

## Goals

- A white, single-page dashboard that shows what the Discord channels show, as separate modules.
- Do the everyday actions from the page: log purchases, log habits, add and finish assignments/events, ask questions.
- Modules can be rearranged by drag, and any module can be opened full screen in a split view.
- Reachable from anywhere (phone, laptop) behind a password.

## Non-goals (this version)

- Setup commands on the website: `/courses`, `/resource`, `/scan`, `/groups`, `/connect`, `/stop`, `/start`, `/restart`, `/update`. They keep working in Discord. A settings page may come later.
- `/channel` and `/visualize`: they only change Discord behavior. Not on the website.
- Moving the backend off the PC. The PC is on 24/7 already for WhatsApp; the site is allowed to be down when the PC is.
- Removing anything from the Discord bot. Every slash command keeps working. The only bot change: `/ask` and `/summary` replies are also saved to `alerts` (see Feeds).
- Mobile-first layout. Desktop first; it should not break on a phone, but it doesn't need its own layout.

## Anti-goals

- Discord-formatted text on the page (`**bold**`, emoji bar grids, `<@id>`). The API returns data; the page draws it.
- Anyone without the password reading the data. It holds private WhatsApp messages, spending and the Anthropic key's spend.
- The web server taking the Discord bot or WhatsApp down with it.

## Constraints

- The bot runs on WSL (`~/projects/dashboard`, `npm start` = `node --env-file=.env index.js`), Node 26, ES modules, built-in `node:sqlite`. Data is `data.db`.
- Existing house style: small files, plain functions, self-checks at the bottom of each file under `if (import.meta.main)`. No test framework.
- Existing dependencies: `@anthropic-ai/sdk`, `discord.js`, `node-ical`, `qrcode`, `whatsapp-web.js`. The backend should need no new dependency.

## Approaches considered

1. **Code fully on Cloudflare Workers + D1.** Site works when the PC is off. Rejected: about 2,000 lines rewritten, two copies of the data, and WhatsApp still needs the PC, which is on 24/7 anyway.
2. **API inside the existing bot process, reached through a tunnel (chosen).** `index.js` starts an HTTP server next to the Discord bot. Routes call the functions the slash commands already call. One process to run; `/ask`, WhatsApp state and digests are already in memory.
3. **Separate API process on the PC.** Isolates crashes, but two things to keep alive, no view of live WhatsApp state, and `/ask` imports `whatsapp.js`, which must not start a second Chrome. Rejected in favor of 2, with errors caught per request.

Hosting: Brandon chose **Vercel** for the website (he knows it) over serving it from the PC. **Tailscale Funnel** gives the PC a permanent public HTTPS address without owning a domain (a Cloudflare Tunnel needs one for a fixed address).

## Architecture

```
Browser ──► <name>.vercel.app            React + Vite, static build of web/
              │  /api/*  (vercel.json rewrite, same origin, no CORS)
              ▼
            https://<pc>.<tailnet>.ts.net   Tailscale Funnel → localhost:PORT
              ▼
            index.js process: Discord bot + WhatsApp + timers + NEW web.js (node:http)
              ▼
            data.db
```

- `web.js` (new, repo root): `node:http` server on `WEB_PORT` (default 8787), bound to `127.0.0.1` (Funnel forwards to it; nothing else on the LAN can reach it). Started from `index.js` with `startWebServer()`.
- Every handler is wrapped: an exception returns `500 {error}` and is logged; it never reaches `process`.
- `web/` (new): the Vite + React app. Vercel project root = `web/`. `web/vercel.json` rewrites `/api/:path*` to `https://<funnel-host>/api/:path*`.

## Security

- `.env` gets `WEB_PASSWORD` (long, random). Every `/api/*` route except `POST /api/login` requires `Authorization: Bearer <token>`.
- `POST /api/login {password}` compares with `crypto.timingSafeEqual` and returns a token: an HMAC of a timestamp with `WEB_PASSWORD`, valid 30 days. No session table.
- Login attempts limited globally (e.g. 10 per 10 minutes, in memory) because the endpoint is public. Global, not per IP: every request arrives via Vercel and Funnel, so client IPs aren't reliable. (Builder's call.)
- The page stores the token in `localStorage` and shows a login screen on any 401.
- Request bodies are capped (e.g. 64 KB) and every input is validated before it reaches a function (the existing functions already validate most fields, e.g. `addSpend` rejects price ≤ 0).

## API

All JSON. Times are ISO UTC; the page formats them in the browser's time zone. New read functions return rows, not text; the existing Discord text functions stay untouched for the bot.

| Route | Does | Uses |
|---|---|---|
| `GET /api/calendar?days=30` | Assignments (not done, not "Available") and events in the next N days, sorted, each with `type` (assignment/exam/quiz/task/event…), `course`, `due`, `id` | same query as `calendarText`, plus `typeOf` from `add.js` |
| `POST /api/items` `{type, title, date, time, course?, location?, notes?}` | Add assignment/exam/task/event | `addTask` / `addEvent` (`parseWhen` handles date/time) |
| `POST /api/items/:ref/done` · `/abandon` · `DELETE /api/items/:ref` | Finish / abandon / delete | `finishItem`, `abandonItem`, `deleteItem` |
| `GET /api/habits?range=week\|month\|year` | Each habit: `name`, `goal`, `streak`, `today`, and `{day: count}` for the range | `habits.js` `counts`, `streak` |
| `POST /api/habits` `{name, goal}` · `POST /api/habits/:name/log` `{amount?, date?}` | Add habit / tally | `addHabit`, `logHabit` |
| `GET /api/spending?range=day\|week\|month\|year` | Totals, need/want, per type, per day, and the purchase list | same data as `spendingView` / `listSpending` |
| `POST /api/spending` · `PATCH /api/spending/:id` · `DELETE /api/spending/:id` · `POST /api/spending/undo` | Add / edit / delete / undo | `addSpend`, `editSpend`, `deleteSpend`, `undoSpend` |
| `GET /api/feed/:channel?before=<id>` | Newest 50 messages of `usg` (alerts source `whatsapp`) or `coursework` (source `brightspace`) | `alerts` table |
| `POST /api/ask` `{channel, question}` → `{job}` · `GET /api/ask/:job` | Start an answer, then poll until done | see below |
| `GET /api/status` | WhatsApp status (`wa.status`), so the page can show "WhatsApp paused/offline" | `wa` from `whatsapp.js` |

Where the existing function returns Discord text (e.g. `addSpend` returns a confirmation string), the route returns `{ok: true, message}` and the page shows `message` as a small toast after stripping markdown, then refetches the module.

### Ask

The search bar takes `/ask #usg <question>`, `/ask #coursework <question>` or `/ask <question>` (= #everything). The `/ask` prefix is optional.

| Tag | `ask()` scope | Discord channel (follow-up memory + where it's posted) | Shown on the page |
|---|---|---|---|
| `#usg` | `whatsapp` | `DISCORD_CHANNEL_WHATSAPP` | top of the USG chat module |
| `#coursework` | `school` | `DISCORD_CHANNEL_SCHOOL` | top of the Coursework module |
| none / `#everything` | `all` | `DISCORD_CHANNEL_ID` | a panel that drops down under the search bar |

`POST /api/ask` starts the work and returns a job id at once; the page polls `GET /api/ask/:job` every 2 s (jobs kept in memory for 10 minutes). This keeps every request short, so Vercel's proxy timeout never hits a 10–60 s answer. (Builder's call.)

The job runs `ask(question, scope, discordChannelId)` (so follow-ups are shared with Discord's `/ask` in that channel), then `alert(source, 'ask', '❓ **question**\nanswer')` with source `whatsapp` / `brightspace` / `everything` (any source not in `notify`'s map posts to `DISCORD_CHANNEL_ID`; `alerts.source` can't be empty). `alert` saves it to `alerts` (so it appears in the feed) and posts it to Discord without a ping. While the answer loads (10–60 s with thinking), the module shows the question with a spinner.

## The page

```
 3:42 PM                                              [ /ask #usg when is the meeting?  🔍 ]
 Thursday, December 4
┌────────────────┐┌──────────────────────────────────────────────────────────────┐
│ ⠿ Daily digest ⤢││ ⠿ Habits                     week · month · year   ＋  ⤢ │
│                ││  Gym   ▢▢■■▢■■■▢■■■■…   🔥 4                                 │
│ Thu Dec 4      ││  Read  ■▢■■■▢▢■■■■■■…   🔥 9                                 │
│  ☐ CS235 HW5   │└──────────────────────────────────────────────────────────────┘
│  ☐ Meet Ana    │┌──────────────────┐┌───────────────────┐┌───────────────────┐
│ Fri Dec 5      ││ ⠿ Spending  ＋ ⤢ ││ ⠿ USG chat      ⤢ ││ ⠿ Coursework    ⤢ │
│  ☐ GERMN quiz  ││ $214 this month  ││ 8 PM digest …     ││ 📚 digest …       │
│ ＋              ││ need 140 want 74 ││ 🔔 mention …      ││ ❓ when is…        │
└────────────────┘└──────────────────┘└───────────────────┘└───────────────────┘
```

- White background, time (live, minute precision) and date top left, search bar top right.
- **Daily digest** (tall, left): what the 8 AM #everything digest shows, live: next 30 days of assignments and events grouped by day. Each row: checkbox (done), menu (abandon, delete). `＋` opens an add form (type, title, date, time, course or location).
- **Habits** (wide): one row per habit, GitHub-style squares, shade = count / goal, streak, today's count. Range switch week/month/year (default month, like `/habit view`). Click today's square or a `+1` button to log. `＋` adds a habit.
- **Spending** (short): range total, need vs want, per-type breakdown, per-day heat, recent purchases. `＋` adds a purchase (item, price, type from `SPEND_TYPES`, need/want, date). Each purchase can be edited or deleted; an undo button removes the last one.
- **USG chat / Coursework** (short): newest-first feed of what those Discord channels received: digests, mention alerts, USG sheet changes, ask answers (from the website and from Discord), `/summary` recaps. Older items load on scroll. The text is stored as Discord markdown; the page renders the small subset used (`**bold**`, `*italic*`, `` `code` ``, line breaks, bullet lines) into HTML. Mentions and Discord-only syntax are stripped.
- Data refreshes every 60 s and after every action. Modules show "PC offline" if the API is unreachable.

### Rearranging

- Every module has a grip icon (⠿). Pressing and holding it (drag starts after ~150 ms or ~5 px) picks the module up; the other modules slide out of the way to make room, like moving iPhone apps. Dropping sets the new order.
- Layout is a CSS grid; each module keeps its own size (digest: tall, habits: wide, others: short) and the grid reflows around the new order.
- Library: `@dnd-kit/core` + `@dnd-kit/sortable` (web only). Keyboard dragging (space to pick up, arrows to move) comes with it.
- The order is saved in `localStorage`.

### Full screen (split view)

- `⤢` on a module opens split view: the dashboard shrinks to one half, the full module fills the other half (default: dashboard left, module right).
- In full view, the module's grip lets him drag it to the other side; the dashboard swaps over.
- `⤡` (minimize) closes split view and returns to the normal grid.
- Only one module is full screen at a time. Opening another replaces it.
- The side choice is saved in `localStorage`.
- Full modules show more: all range options, the full purchase list, the whole feed.

### Feeds match the Discord channels (Brandon: yes)

Today Discord's `/ask` reply (`discordbot.js` ~line 483) and `/summary` reply (~line 627) are not in `alerts` with a channel's source (`summarizeSince` saves source `summary`). Change:
- Discord `/ask`: after answering, `INSERT INTO alerts` with source from the channel (`whatsapp` for #usg, `brightspace` for #coursework, `everything` otherwise), kind `ask`. Insert only; the reply itself still goes through the interaction, so nothing is posted twice.
- `summarizeSince`: save with the scope's source (`whatsapp` / `brightspace` / `everything`) and kind `summary` instead of source `summary`.

## Time zone

Dates and times typed on the page (`12/4`, `3pm`) are sent as typed and parsed on the server by the existing `parseWhen` in `TZ` from `.env`, same as Discord. (Builder's call.)

## Running it

- `.env` additions: `WEB_PASSWORD`, `WEB_PORT` (optional).
- Tailscale inside WSL only (not on Windows; Brandon confirmed it isn't installed there): install with the official script, `sudo tailscale up`, `sudo tailscale funnel --bg 8787`. The WSL machine gets its own `<name>.<tailnet>.ts.net`; that address goes into `web/vercel.json`. `tailscaled` must start with WSL (systemd service) so the address survives a restart.
- Vercel: new project from this repo, root directory `web/`, framework Vite.
- Local dev: `npm run dev` in `web/` with Vite's `server.proxy` sending `/api` to `localhost:8787`.

## Testing

- `web.js` self-check (`node --env-file=.env web.js`): starts the server on a random port, checks 401 without a token, login with wrong/right password, one read route and one write route against test rows (cleaned up, like `spending.js` does).
- Ask-bar parser: small assert-based check in the web app (`#usg`, `#coursework`, no tag, with and without `/ask`).
- Manual: drag, full screen, minimize, swap sides in a browser.

## Left to the builder

- Component structure, styling details within "white, clean", fonts, icons.
- Exact JSON field names.
- Markdown subset renderer (hand-rolled, about 20 lines; no library needed).
- Whether the habit/spending charts are CSS grids or SVG.
