# Dashboard website: handoff (2026-12-06)

Built on the Mac, to be finished and run on the PC. Related docs:

- Design: [specs/2026-12-04-dashboard-website-design.md](specs/2026-12-04-dashboard-website-design.md)
- Plan (8 tasks, all done): [plans/2026-12-05-dashboard-website.md](plans/2026-12-05-dashboard-website.md)
- Setup steps for Tailscale + Vercel: [../../web/README.md](../../web/README.md)

## Status

All 8 plan tasks are built and checked on the Mac. A fresh code review found nothing critical. The one important issue it found and the two minor issues raised to important are fixed. **Nothing is committed yet.**

## What was built

**Backend (inside the bot, no new dependencies)**

- `web.js` (new): JSON API, started from `index.js` with `startWebServer()`.
  - Listens on `127.0.0.1:WEB_PORT` (default 8787).
  - Protected by `WEB_PASSWORD`: `POST /api/login` returns a token valid for 30 days.
  - Login is limited to 10 tries per 10 minutes. Request bodies are capped at 64 KB.
  - If `WEB_PASSWORD` is missing or shorter than 16 characters, or the port is busy, it logs why and stays off. The Discord bot keeps running.
  - Routes:
    - `/api/calendar`, `/api/items*`: Daily digest items, add / done / abandon / delete.
    - `/api/habits*`: habits data, add a habit, log one.
    - `/api/spending*`: totals and purchases, add / edit / delete / undo.
    - `/api/feed/usg`, `/api/feed/coursework`: the two channel feeds.
    - `/api/ask`: starts a question; the page polls `/api/ask/:job` until it's answered.
    - `/api/status`: WhatsApp status.
- New data functions for the website:
  - `calendarRows` in `add.js`.
  - `rangeStart` and `habitsData` in `habits.js`.
  - `spendingData` in `spending.js`.
  - `sourceOf` in `notify.js`.
- Discord changes: `/ask` answers and `/summary` recaps are now also saved to `alerts` under the channel's source:
  - `whatsapp` for #usg.
  - `brightspace` for #coursework.
  - `everything` for everywhere else.

  This is what makes the website feeds match Discord. Nothing is posted twice.
- `.env.example`: added `WEB_PASSWORD` and `WEB_PORT`. `package.json`: added the `check:web` script.

**Website (`web/`, Vite + React)**

- Login page; clock and date; WhatsApp status pill; ask bar.
  - Ask bar syntax: `/ask #usg ...`, `#coursework ...`, or no tag for #everything.
  - Answers to #everything show in a panel under the bar. #usg and #coursework answers land in their feed.
- Boxes: Daily digest, Habits, Spending, USG chat, Coursework.
- Each box has a grip (⠿) to drag and rearrange it; the keyboard works too: Space, arrows, Space.
- ⤢ opens a box in a split full screen. Drag its grip to swap sides; ⤡ closes it. The order and side are saved in the browser.
- Shows "PC offline" when the API can't be reached. Works at phone width.
- Feed text is escaped before display, so WhatsApp messages can never inject HTML or scripts.

## To get it running on the PC

Full steps are in `web/README.md`. In short:

0. Bring over the 2026-12-07 `whatsapp.js` change and add `NOT_ME=Brandon M` to the PC's `.env`. Without it, plain-text "Brandon M" (someone else) triggers the `brandon` keyword alert.
1. Add `WEB_PASSWORD=<32+ random characters>` to the PC's `.env` (for example from `openssl rand -base64 32`) and restart the bot. The log should say `Website API on http://127.0.0.1:8787`.
2. Install Tailscale inside WSL, run `sudo tailscale up`, then `sudo tailscale funnel --bg 8787`. Make `tailscaled` start with WSL (systemd).
3. Put the `https://<pc>.<tailnet>.ts.net` address from step 2 into `web/vercel.json` in place of `FUNNEL-HOST.ts.net`.
4. Create a Vercel project from the repo: Root Directory `web`, framework Vite.

Local development on the PC (bot running): `cd web && npm install && npm run dev`, then open http://localhost:5173.

## Still to check on the PC

These couldn't be tested on the Mac: they need the live bot, real data, or would spend Claude credits.

- [ ] `node --env-file=.env add.js` passes. On the Mac it fails at an old `findCourses('cs235')` check only because the Mac's database copy has no courses.
- [ ] One real question from the ask bar, for example `#usg who is on setup?`: the spinner shows on top of the USG feed, then the answer appears, and Discord #usg gets the same post with no @.
- [ ] One `#everything` question: the panel under the ask bar shows the answer.
- [ ] Discord `/summary` in #coursework: the recap appears in the Coursework feed.
- [ ] Discord `/calendar week` and the Daily digest show the same items.
- [ ] Reordering boxes with a real mouse drag. Only the keyboard and simulated drags were tested.
- [ ] Vercel → Tailscale → PC end to end, including "PC offline" when the PC is off.

## Checks to run after changes

```
node --env-file=.env notify.js unit
node --env-file=.env whatsapp.js unit
node --env-file=.env habits.js
node --env-file=.env spending.js
node --env-file=.env add.js
npm run check:web
cd web && npm run check && npm run build
```

Expected last lines: `notify unit ok`, `whatsapp unit ok`, `habits ok`, `spending ok`, `add.js ok`, `web ok`, `text ok`, `✓ built`. Every check cleans up its own test rows. `check:web` never posts to Discord, because it blanks the bot token for its ask test.

## Decisions made during the build

- Built directly on `main`, no branch. Added `.superpowers/` and `.gstack/` (tool scratch folders) to `.gitignore`.
- `node notify.js unit` runs the check without sending a Discord test message. A plain `node notify.js` still sends one.
- Errors from the bot's own functions (bad date, unknown item, $0 price) return 400 with their message, so the page shows it. Real bugs still return 500 and are logged.
- The ask check pretends Discord is down instead of posting to #usg. This tests that an answer survives a Discord outage.
- An ask job is marked done only after its answer is saved, so the feed already has it when the page reloads.
- Didn't run `npm start` on the Mac, to avoid a second copy of the bot logging into Discord and WhatsApp.
- On the Mac, port 8787 was taken by another program, so testing used 8788. The Vite dev server's API target can be changed: `API=http://localhost:8788 npm run dev`.
- Habit squares: week and month are one row of days; year is the GitHub-style grid. The Discord month view is a Su–Sa calendar; the website's is not.
- A box opened full screen is removed from the grid while open, so it doesn't show twice.
- Bugs found and fixed while testing:
  - The year grid hid today's column.
  - The Spending title got squeezed to nothing.
  - The feed dropped loaded older messages every 60 s.
  - A `null` login body wrote a crash trace to the log.
  - The `whatsapp.js` check could delete a real alert on the live PC.

## Known small issues (not fixed)

- [ ] 10 wrong passwords lock login for 10 minutes for everyone. A scanner that finds the Funnel address could keep you locked out; browsers already logged in keep working. Possible fix: don't count attempts from requests that already carry a valid token.
- [ ] Switching ranges very fast (Habits or Spending) can briefly show the previous range's data. Fix: ignore stale replies in `useData` (`web/src/api.js`).
- [ ] If marking an item done fails, its checkbox stays ticked (`web/src/modules/Digest.jsx`).
- [ ] Asking a second question in the same channel while the first is still loading loses the first one's spinner (`web/src/App.jsx`, `runAsk`). Fix: tag each with its job id.
- [ ] The day-range code is duplicated in `Spending.jsx` and `Habits.jsx`. Export it once.
- [ ] Daily digest shows 7 days, and 30 only in full screen; the spec said 30. Change `days` in `Digest.jsx` if you want 30 always.
- [ ] `WEB_PASSWORD` check accepts 16+ characters, while the docs say to use 32+.
- [ ] Old `/summary` rows saved before this change (source `summary`) don't appear in any feed. Only new ones do.

## Update 2026-12-08: Calendar module + Brightspace announcements

Built on the Mac. **Not committed yet.** Commit and push from the Mac, then `git pull` on the PC.

### What changed

- **Calendar module** (`web/src/modules/Calendar.jsx`, new).
  - A 6-week Mon–Sun grid starting this week. It uses the same `/api/calendar` data as the Daily digest: assignments, tasks, exams, quizzes, projects and events.
  - Normal size shows coloured dots, one per item. Full screen shows titles. A legend sits under the grid.
  - Click a day to list its items, with the same check off / abandon / delete row as the digest (`Row` is now exported from `Digest.jsx`).
  - Registered in `App.jsx` and in `Grid.jsx` (`IDS`, default size 6×8). Styles are under `/* calendar */` in `web/src/styles.css`.
  - Checked in a browser on the Mac with test items (since deleted). `vite build` passes.
- **Brightspace announcements** (`brightspace.js` → `checkAnnouncements`, `rssItems`, `plain`).
  - The calendar ICS has no announcements, so the bot now reads each course's Announcements RSS feed.
  - It runs hourly from `index.js`, only when `BRIGHTSPACE_NEWS` is set.
  - Each new announcement posts to #coursework with a ping (full text up to 1500 characters, plus the link). It is saved in `alerts`, so the website's Coursework feed shows it too.
  - New table `announcements` in `db.js`, created automatically.
  - The first read of each feed saves the old posts without posting them.
  - Error messages never include the feed URL, because the URL holds a login token.
  - The parser self-check passes: `node brightspace.js` runs the asserts before its live checks.
- `.env.example`: added `BRIGHTSPACE_NEWS=`.

### To do on the PC

1. `git pull`, then run `npm install` in `web/`. On the Mac, the build failed until `npm install` added the missing `allo-font` package.
2. Get each course's announcements RSS link: course home page → Announcements widget menu (⋯ or ▾) → **RSS**. Copy the link it opens.
3. Add all the links to the PC's `.env` on one line, separated by spaces:
   `BRIGHTSPACE_NEWS=https://.../d2l/le/news/rss/<id>/course?token=... https://...`
   Treat these links like passwords: each one holds a token.
4. `/restart` in Discord. The log should show `Brightspace announcements ok: 0` on the first run, because old posts are saved silently.
5. If a course has no RSS option, the school may have turned it off. Take a screenshot of the widget menu and continue from there.

### Still to check on the PC

- [ ] `node --env-file=.env brightspace.js` passes and prints `announcements posted: 0`.
- [ ] A new announcement appears in Discord #coursework within an hour, and in the website's Coursework feed.
- [ ] The Calendar module shows real Brightspace items, with the right colours for exams, quizzes and projects.
- [ ] Note: `WEB_PORT` on the PC is `8788` (8787 is the headroom proxy). Tailscale Funnel and `vite` must point at 8788: `sudo tailscale funnel --bg 8788`, `API=http://localhost:8788 npm run dev`.

### Prompt to continue on the PC

> Read docs/superpowers/2026-12-06-website-handoff.md, section "Update 2026-12-08". I pulled the code. Help me finish "To do on the PC" and the checks under it.

## Update 2026-12-08 (evening): `/credits` command

### What changed

- New file `credits.js`. The new `/credits` Discord command shows about how much Anthropic API credit is left.
  - Anthropic has no API for the remaining balance. The command takes the balance you enter in `.env` (`API_CREDIT`, as of `API_CREDIT_SINCE`) and subtracts the spend since then.
  - It gets the spend from the Admin API cost report (`GET /v1/organizations/cost_report`). That endpoint returns `amount` in cents, so the code divides by 100.
  - It is an estimate. The exact balance is at console.anthropic.com → Settings → Billing.
  - Spend is counted in whole UTC days. Spend earlier on the `API_CREDIT_SINCE` day is included, so the estimate can read a little low.
- `discordbot.js`: registers `/credits`. `/help` lists it automatically.
- `.env.example`: added `ANTHROPIC_ADMIN_KEY=`, `API_CREDIT=` and `API_CREDIT_SINCE=`.
- `node credits.js` passes its self-check. The command has not been run against the real API yet, because there was no admin key.

### To do on the PC

1. Create an admin key: console.anthropic.com → Settings → Admin keys. It starts with `sk-ant-admin`, and only an org admin can create one. Treat it like a password: it can manage the whole organization.
2. Add these three lines to the PC's `.env`. Use the current balance from the Billing page and today's date:
   ```
   ANTHROPIC_ADMIN_KEY=sk-ant-admin...
   API_CREDIT=25.00
   API_CREDIT_SINCE=2026-12-08
   ```
3. Run `node --env-file=.env credits.js`. It should print `ok` and then the credit estimate.
4. Run `/restart` in Discord, then `/credits`.
5. After every top-up, update `API_CREDIT` and `API_CREDIT_SINCE`.

### Prompt to continue on the PC

> Read docs/superpowers/2026-12-06-website-handoff.md, sections "Update 2026-12-08" and "Update 2026-12-08 (evening): `/credits` command". I pulled the code. Help me finish both "To do on the PC" lists and the checks.
