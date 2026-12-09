# Web-Planner

A personal assistant for school and club life. It is one Node.js program that:

- watches **Brightspace** (assignments, exams, quizzes, announcements) and **WhatsApp** group chats,
- posts alerts, digests and summaries to **Discord**, and answers questions there with Claude,
- tracks **habits, spending and sleep**,
- serves a private **website** that shows all of it in one place.

Everything is stored in one SQLite file (`data.db`) on the PC that runs the bot.

![Web-Planner, dark theme](docs/screenshots/web-planner-dark.png)

> Screenshots use made-up demo data.

## The website

The website is a grid of modules. Drag a module by its grip to move it, and drag its edges to resize it. The layout is saved in the browser. Each module can open full screen, with the rest of the grid beside it.

| Module | What it shows |
|---|---|
| **Daily digest** | Everything due in the next 7 days. Check items off, abandon them, edit or delete them, or add new ones with **+**. |
| **Calendar** | A 6-week grid starting this week. Dots are coloured by type (exam, project, quiz, event, assignment/task). Full screen shows titles. Click a day to see its items. |
| **Spending** | Total for the day, week, month or year, split into need and want, plus a heatmap and totals per category. Log a purchase with **+**. |
| **Sleep** | Hours slept per night, as a line chart for the week, month or year. Log last night at the bottom. |
| **Habits** | One row per habit, with rounded day squares, weekday headers, a streak count and a **−1 / count / +1** stepper for today. |
| **Team chat** | The bot's digests, mentions and briefs for your team or project WhatsApp groups. |
| **School chat** | Brightspace changes, announcements and digests of your class WhatsApp groups. |

![Calendar full screen, light theme](docs/screenshots/calendar-full.png)

### Search bar

The bar at the top asks the bot questions:

- `when is the meeting?` or `/ask when is the meeting?` asks across everything.
- Start with a channel tag to ask only the team chats or only the school chats. The answer appears in that channel's module.
- `/credits` shows about how much Anthropic API credit is left.
- Any other `/command` shows "Unknown command" and sends nothing.

While an answer is open, the rest of the page blurs until you close it.

![/credits answer with the page blurred](docs/screenshots/credits-popup.png)

### Other details

- **Theme and accent colour:** the gear icon at the top right. Light, dark or follow the system.
- **Weather:** current temperature from Open-Meteo (no key needed). The browser asks for your location once.
- **Status:** a pill appears if WhatsApp is not connected, and "PC offline" appears if the bot can't be reached.
- **Phone:** the grid becomes one column and the controls get bigger for touch.

<img src="docs/screenshots/phone.png" alt="Web-Planner on a phone" width="300">

![Web-Planner, light theme](docs/screenshots/web-planner-light.png)

## The Discord bot

Run `/help` in Discord for the full list. The main commands are:

| Area | Commands |
|---|---|
| School | `/calendar` (day, week or month), `/course`, `/courses`, `/exams`, `/assignments`, `/quizzes`, `/projects`, `/task`, `/event`, `/finished`, `/abandon` |
| Questions | `/ask`, `/resource` (links and files the bot reads for `/ask`), `/scan` (find due dates in a saved resource) |
| WhatsApp | `/connect` (QR code), `/summary`, `/groups` (which chats are watched), `/stop`, `/start` |
| Tracking | `/spend`, `/spending`, `/habit`, `/channel` (pin `/spend` or `/habit` to one channel) |
| Bot | `/credits`, `/visualize`, `/update` (pull from GitHub and restart), `/restart`, `/help` |

### What runs by itself

- **Brightspace calendar:** checked every few hours. New and changed items are posted to the school channel.
- **Brightspace announcements:** checked every hour from each course's RSS feed. New posts go to the school channel with a ping.
- **WhatsApp:** messages from watched groups are saved. Mentions, replies and keywords alert right away. Digests are posted at fixed times.
- **8 AM:** three digests. The team channel gets team chats and tasks, the school channel gets class chats and coursework, and the main channel gets all tasks and events.

## How it fits together

```
Brightspace (iCal + RSS) ──┐
WhatsApp (whatsapp-web.js) ┼─> bot on the PC (index.js) ──> Discord
Anthropic API (/ask) ──────┘        │
                                    ├─ data.db (SQLite)
                                    └─ website API (web.js, 127.0.0.1:WEB_PORT)
                                               ▲
browser ──> Vercel (web/, React) ──/api──> Tailscale Funnel
```

- The website's static files are on **Vercel**. `web/vercel.json` rewrites `/api/*` to the PC's Tailscale Funnel address.
- The API listens on localhost only. Every route except login needs the token you get from `WEB_PASSWORD`. Logins are rate limited.

## Project layout

| Path | What it is |
|---|---|
| `index.js` | Entry point. Starts Discord, WhatsApp, the website API and the timed jobs. |
| `discordbot.js` | Slash commands and their handlers. |
| `brightspace.js` | Calendar (iCal) and announcements (RSS) checks. |
| `whatsapp.js` | WhatsApp client, keyword alerts and digests. |
| `ask.js` | `/ask`: answers questions with Claude over your messages, calendar and resources. |
| `add.js` | Tasks, events, courses and resources. |
| `habits.js`, `spending.js`, `sleep.js` | Trackers. |
| `credits.js` | `/credits` estimate (Anthropic Admin API cost report). |
| `web.js` | Website API. |
| `db.js` | SQLite schema (`data.db`). |
| `notify.js` | Posting to Discord. |
| `usgsheet.js` | Reads a team spreadsheet into tasks. |
| `web/` | The website (React, Vite, BoardUI components). Setup: [`web/README.md`](web/README.md). |
| `docs/` | Design spec, plans, handoff notes and screenshots. |

## Setup

Needs Node.js 22.5 or newer (it uses the built-in `node:sqlite`).

1. Install:
   ```sh
   npm install
   cd web && npm install
   ```
2. Copy `.env.example` to `.env` and fill it in. It lists every setting with a comment. The main ones are:
   - `DISCORD_BOT_TOKEN` and the channel IDs
   - `ANTHROPIC_API_KEY` for `/ask`
   - `BRIGHTSPACE_ICAL` and `BRIGHTSPACE_NEWS` (one RSS link per course, separated by spaces)
   - `WA_GROUPS`, `KEYWORDS` and `NOT_ME` for WhatsApp
   - `WEB_PASSWORD` (32+ random characters) and `WEB_PORT` for the website
   - `ANTHROPIC_ADMIN_KEY`, `API_CREDIT` and `API_CREDIT_SINCE` for `/credits`

   `.env` holds secrets, and the Brightspace links contain login tokens. Never commit or share it.
3. Start the bot:
   ```sh
   npm start
   ```
   On the PC it runs as the systemd user service `dashboard.service`.
4. Link WhatsApp with `/connect` in Discord and scan the QR code.

For the website (password, Tailscale Funnel, Vercel, local development), follow [`web/README.md`](web/README.md).

## Checks

Most files run their own asserts when run directly:

```sh
npm run check:web            # website API routes, auth, validation
npm run check:brightspace    # feed parser, then a live check
node credits.js              # cost math, then a live estimate if the admin key is set
cd web && npm run build      # the website builds
```

## More docs

- [`web/README.md`](web/README.md): website setup and deployment
- `docs/superpowers/specs/2026-12-04-dashboard-website-design.md`: website design
- `docs/superpowers/plans/2026-12-05-dashboard-website.md`: build plan
- `docs/superpowers/2026-12-06-website-handoff.md`: setup notes and open checks
- `MIGRATION.md`: moving the bot from the Mac to the Windows PC (WSL)
