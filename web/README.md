# Dashboard website

The page you open in a browser. All data comes from the bot (`../web.js`), which runs on the PC:

```
Browser -> <name>.vercel.app (this folder, built by Vercel)
          /api/*  rewritten by vercel.json
        -> https://<pc>.<tailnet>.ts.net  (Tailscale Funnel)
        -> web.js on 127.0.0.1:8787, inside `npm start`
```

When the PC is off the page loads but every module says "PC offline".

## One-time setup

### 1. Password (on the PC)

Add to `~/projects/dashboard/.env`, then restart the bot (`/restart` in Discord):

```
WEB_PASSWORD=<32+ random characters, e.g. from: openssl rand -base64 32>
```

The bot log then says `Website API on http://127.0.0.1:8787`. Without the password the website API stays off and the bot runs as before.

### 2. Tailscale Funnel (inside WSL, not Windows)

```
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up                # log in with the link it prints
sudo tailscale funnel --bg 8787  # prints https://<pc>.<tailnet>.ts.net
```

Funnel must be allowed for your tailnet; the command prints a link to turn it on if it isn't.
Make `tailscaled` start with WSL: systemd must be on (`/etc/wsl.conf` has `[boot]` `systemd=true`), then
`sudo systemctl enable --now tailscaled`. The funnel setting (`--bg`) survives restarts.

Check from any device: `https://<pc>.<tailnet>.ts.net/api/status` should answer `{"error":"Log in first."}`.

### 3. Point the website at the PC

In `vercel.json`, replace `FUNNEL-HOST.ts.net` with the address from step 2 (keep `/api/:path*`). Commit and push.

### 4. Vercel

New project from this GitHub repo. Root Directory: `web`. Framework preset: Vite. No environment variables needed.
Every push to `main` redeploys.

## Local development (on the PC, bot running)

```
cd web
npm install
npm run dev      # http://localhost:5173, /api goes to localhost:8787
npm run check    # self-check for src/text.js
```
