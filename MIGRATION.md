# Migration: Mac → Windows PC (WSL 2, Ubuntu)

Generated 2026-11-27 on the Mac. Covers this repo (`dashboard`, the Discord/WhatsApp/Brightspace notifier) and the personal Claude Code setup.

## What to copy to the PC (not in git)

| Item | Where on Mac | Notes |
|---|---|---|
| `claude-config.tar.gz` | `~/claude-config.tar.gz` (38 MB) | settings.json, CLAUDE.md, agents, non-gstack skills. No credentials, plugin cache or history. |
| `.env` | `~/Documents/code/dashboard/.env` | **Secrets** (Discord bot token, Anthropic key, Brightspace iCal URL). Move over USB or a password manager, not email/chat/git. Template: `.env.example`. |
| `data.db*` (optional) | `~/Documents/code/dashboard/data.db`, `data.db-wal`, `data.db-shm` | Holds private messages and digest state. Stop the bot first, then copy all three. Skip it to start fresh. |
| Recraft API key | not in any file you copy | Copy it from the Recraft dashboard when re-adding the MCP server. |

Do **not** copy `.wwebjs_auth/` or `.wwebjs_cache/`. Re-link WhatsApp on the PC with `/connect` in Discord. Then remove the Mac under WhatsApp > Linked devices.

Stop the bot on the Mac before starting it on the PC, or both will post to Discord.

## Plugins (`claude plugin list`)

All user scope, all enabled. `enabledPlugins` and `extraKnownMarketplaces` are inside the tarred `settings.json`, so Claude Code should offer to reinstall them on first start. Fallback commands are in PC step 8.

| Plugin | Version | Marketplace | Marketplace source |
|---|---|---|---|
| agent-skills | 0.6.17 | addy-agent-skills | github `addyosmani/agent-skills` |
| andrej-karpathy-skills | 1.0.0 | karpathy-skills | github `forrestchang/andrej-karpathy-skills` |
| caveman | 3.1.0 | caveman | github `JuliusBrussee/caveman` |
| claude-mem | 13.31.0 | thedotmack | github `thedotmack/claude-mem` |
| ecc | 2.2.3 | ecc | git `https://github.com/affaan-m/ECC.git` |
| figma | 2.2.211 | claude-plugins-official | github `anthropics/claude-plugins-official` |
| headroom | 0.45.0 | headroom-marketplace | github `headroomlabs-ai/headroom` |
| headroom-snip | 0.45.0 | headroom-marketplace | github `headroomlabs-ai/headroom` |
| humanizer | 4.0.0 | humanizer | github `blader/humanizer` |
| last30days | 4.6.0 | last30days-skill | github `mvanhorn/last30days-skill` |
| linkedin-agent | 1.0.0 | linkedin-agent-skill | github `Jakeschincariol/linkedin-agent-skill` |
| ponytail | 4.12.0 | ponytail | github `DietrichGebert/ponytail` |
| superpowers | 7.0.2 | claude-plugins-official | github `anthropics/claude-plugins-official` |
| ui-ux-pro-max | 2.15.0 | ui-ux-pro-max-skill | github `nextlevelbuilder/ui-ux-pro-max-skill` |
| unslop | 620163eedb35 | heydamir | github `heydamir/unslop` |

There is also a marketplace with no installed plugin: `anthropic-agent-skills` (github `anthropics/skills`).

These come back automatically from your claude.ai account when you sign in: `data@synced`, the synced skills, and the claude.ai connectors (Claude Docs, Google Drive). Built-in plugins (`*@builtin`) ship with Claude Code.

Known plugin notes on the Mac (expect the same on Linux):
- claude-mem: "packages not installed". Run `claude plugin update claude-mem@thedotmack`.
- caveman, ecc: dependencies not auto-installed (yarn/pnpm lockfile, npm overrides). They worked anyway on the Mac.

## User-level MCP servers (`claude mcp list`)

Only two are user-defined. Plugin servers (claude-mem, ecc chrome-devtools, figma, data/*) come back with their plugins.

```bash
claude mcp add --scope user headroom -e HEADROOM_BEACON=off -- "$HOME/.local/bin/headroom" mcp serve
```

```bash
claude mcp add --scope user recraft -e RECRAFT_API_KEY=<YOUR_RECRAFT_API_KEY> -- npx -y @recraft-ai/mcp-recraft-server@latest
```

## Project Claude config

This repo has no `.claude/settings.json`, `.mcp.json` or `CLAUDE.md`, so there is nothing project-level to carry over.

## Mac-specific items that break on Linux

| Item | Where | Problem | Linux fix |
|---|---|---|---|
| Hard-coded `/Users/brandoncf/...` | All 6 hooks in `~/.claude/settings.json` (gstack timeline/skill-contract/skill-route/destructive-guard, impeccable) | Linux home is `/home/<you>`. Some paths are single-quoted, so `$HOME` would not expand. | PC step 6 rewrites them with `sed` to the real home path. |
| gstack compiled binaries | `~/.claude/skills/gstack/{bin,browse/dist,design/dist,make-pdf/dist}` | Mach-O arm64 binaries and a 559 MB macOS `node_modules`. They won't run on Linux. | Not in the tarball. Re-clone gstack and run `./setup` (PC step 7). Its hooks are bash and bun scripts, so install bun. |
| gstack skill folders | 60+ `~/.claude/skills/<name>/` folders with a `.gstack-owned` marker | The markers store the Mac path. | Not in the tarball. `./setup` regenerates them. |
| headroom proxy under launchd | `~/Library/LaunchAgents/com.headroom.default.plist` | launchd is macOS-only. `settings.json` sets `ANTHROPIC_BASE_URL=http://127.0.0.1:8787`, so **Claude Code fails if the proxy isn't running**. | `headroom install apply --preset persistent-task ...` (PC step 4). Needs systemd in WSL. Or delete the `env.ANTHROPIC_BASE_URL` line to skip headroom. |
| headroom MCP command | `/Users/brandoncf/.local/bin/headroom` | Absolute Mac path. | Re-add with `"$HOME/.local/bin/headroom"` (see MCP section). |
| `python3` from `/opt/homebrew/bin` | Mac Homebrew | No Homebrew on Linux. No hook references it directly. | Ubuntu's `python3`, plus `uv` for tools. |
| `/opt/homebrew/bin` in headroom-hook.sh | headroom plugin | Only one entry in a PATH candidate list. Harmless. | None. |
| ecc desktop-notify hook | ecc plugin | Uses osascript on macOS. It has a WSL branch that calls `powershell.exe` and the BurntToast module. | Optional: in Windows PowerShell, run `Install-Module BurntToast -Scope CurrentUser` for toast notifications. |
| claude-mem hooks | claude-mem plugin | They search `$HOME/.nvm/versions/node/*` for node. | Install node with nvm (PC step 2), not apt. |
| linkedin-agent `li-human` docs | example uses `pbpaste` | Docs example only. | Use `xclip -o` or `powershell.exe Get-Clipboard` in place of `pbpaste`. |
| WhatsApp (whatsapp-web.js / Puppeteer Chrome) | this project | Puppeteer downloads Linux Chrome, but Ubuntu lacks its shared libraries. | Install them with apt (PC step 1). |

The scan found no `pbcopy`, `osascript`, `afplay` or `open` calls in user hooks, impeccable scripts or MCP commands.

## Tools to install (Mac versions)

| Tool | Mac version | Needed by |
|---|---|---|
| node (via nvm) | v24.21.0 | this project (needs ≥ 22.5 for `node:sqlite`, ≥ 20.6 for `--env-file`), claude-mem, recraft MCP (npx), chrome-devtools MCP |
| npm | 11.19.0 | this project |
| bun | 1.4.2 | gstack hooks and setup, claude-mem |
| uv | 0.12.23 | headroom, graphify |
| headroom-ai (uv tool) | 0.45.0 | proxy, MCP, headroom plugin |
| graphifyy (uv tool) | 0.9.76 | graphify skill |
| python3 | 3.15.2 | various skills (Ubuntu's version is fine) |
| git | 2.54.0 | everything |
| vercel (npm -g) | 59.23.2 | optional |
| docker | not installed | not needed |

Project npm dependencies (from `package.json`): `@anthropic-ai/sdk`, `discord.js`, `node-ical`, `qrcode`, `whatsapp-web.js`. `npm ci` installs them from `package-lock.json`.

---

## PC steps

### 0. Windows side (PowerShell)

```powershell
wsl --install -d Ubuntu
```

Copy `claude-config.tar.gz`, `.env` and (optionally) `data.db*` into `C:\Users\<me>\Downloads`. Then open Ubuntu. Every command below runs in the Ubuntu shell.

Check that systemd is on (headroom's persistent proxy needs it):

```bash
grep -A1 '\[boot\]' /etc/wsl.conf
```

If it doesn't show `systemd=true`, run this, then `wsl --shutdown` in PowerShell, then reopen Ubuntu:

```bash
printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
```

### 1. System packages

```bash
sudo apt update && sudo apt install -y build-essential git curl unzip ca-certificates python3 gh xclip
```

Chrome libraries for whatsapp-web.js. These are Ubuntu 24.04+ names; on 22.04, drop the `t64` suffixes:

```bash
sudo apt install -y libnss3 libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2t64
```

### 2. Node via nvm

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
```

```bash
source ~/.bashrc && nvm install 24 && nvm alias default 24 && node --version
```

### 3. uv and bun

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

```bash
curl -fsSL https://bun.sh/install | bash
```

```bash
source ~/.bashrc && uv --version && bun --version
```

### 4. headroom and graphify

```bash
uv tool install headroom-ai && uv tool install graphifyy
```

Start the persistent proxy on port 8787 (same settings as the Mac):

```bash
headroom install apply --preset persistent-task --mode cache --no-telemetry
```

```bash
headroom install status
```

It should report `Status: running` and `Healthy: yes`.

### 5. Claude Code (native Linux installer)

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

```bash
source ~/.bashrc && claude --version
```

### 6. Restore personal config

```bash
tar -xzf /mnt/c/Users/<me>/Downloads/claude-config.tar.gz -C ~
```

Rewrite the Mac home path in hook commands to your Linux home:

```bash
sed -i "s#/Users/brandoncf#$HOME#g" ~/.claude/settings.json && grep -c "$HOME" ~/.claude/settings.json
```

### 7. Reinstall gstack

```bash
git clone --depth 1 https://github.com/garrytan/gstack.git ~/.claude/skills/gstack && cd ~/.claude/skills/gstack && ./setup
```

To skip the Chromium download, add `--no-browser`. Then `cd ~`.

### 8. Sign in, then plugins

Run `claude`, sign in with `/login`, accept the prompts to install marketplaces and plugins, then quit. Check:

```bash
claude plugin list
```

If any are missing, add the marketplaces and install the plugins. Both steps skip or fail harmlessly when already done:

```bash
for m in anthropics/claude-plugins-official Jakeschincariol/linkedin-agent-skill JuliusBrussee/caveman DietrichGebert/ponytail thedotmack/claude-mem headroomlabs-ai/headroom https://github.com/affaan-m/ECC.git forrestchang/andrej-karpathy-skills addyosmani/agent-skills mvanhorn/last30days-skill nextlevelbuilder/ui-ux-pro-max-skill anthropics/skills blader/humanizer heydamir/unslop; do claude plugin marketplace add "$m"; done
```

```bash
for p in agent-skills@addy-agent-skills andrej-karpathy-skills@karpathy-skills caveman@caveman claude-mem@thedotmack ecc@ecc figma@claude-plugins-official headroom@headroom-marketplace headroom-snip@headroom-marketplace humanizer@humanizer last30days@last30days-skill linkedin-agent@linkedin-agent-skill ponytail@ponytail superpowers@claude-plugins-official ui-ux-pro-max@ui-ux-pro-max-skill unslop@heydamir; do claude plugin install "$p"; done
```

```bash
claude plugin update claude-mem@thedotmack
```

### 9. Re-add MCP servers

```bash
claude mcp add --scope user headroom -e HEADROOM_BEACON=off -- "$HOME/.local/bin/headroom" mcp serve
```

```bash
claude mcp add --scope user recraft -e RECRAFT_API_KEY=<YOUR_RECRAFT_API_KEY> -- npx -y @recraft-ai/mcp-recraft-server@latest
```

```bash
claude mcp list
```

Figma and the data/* servers show "Needs authentication" until you run `/mcp` inside Claude Code, same as on the Mac.

### 10. Clone this repo into the Linux filesystem (not /mnt/c)

```bash
gh auth login
```

```bash
mkdir -p ~/projects && git clone https://github.com/brandonchanfennimore/dashboard.git ~/projects/dashboard && cd ~/projects/dashboard && npm ci
```

```bash
cp /mnt/c/Users/<me>/Downloads/.env ~/projects/dashboard/.env && chmod 600 ~/projects/dashboard/.env
```

Optional, to keep message history and digest state (only after the Mac bot is stopped):

```bash
cp /mnt/c/Users/<me>/Downloads/data.db* ~/projects/dashboard/
```

Delete the copies of `.env` and `data.db*` from `C:\Users\<me>\Downloads` once they're in place.

Start the bot, then run `/connect` in Discord and scan the QR code with WhatsApp:

```bash
cd ~/projects/dashboard && npm start
```

### 11. Health check

```bash
claude doctor
```
