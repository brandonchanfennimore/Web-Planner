// WhatsApp: READ-ONLY. This file never calls anything that sends a WhatsApp message.
// - Saves every message from the watched groups to the database.
// - Instant Discord alert when you're @mentioned, replied to, or a keyword appears.
// - runDigest(): sends unsummarized messages to Claude Haiku and posts the summary.
import wwebjs from 'whatsapp-web.js';
import QRCode from 'qrcode';
import Anthropic from '@anthropic-ai/sdk';
import { readFileSync, rmSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { db } from './db.js';
import { alert, notify, sourceOf } from './notify.js';
import { calendarText, dueText, fmt, setSetting, setting } from './brightspace.js';

const { Client, LocalAuth } = wwebjs;

// Fix for wwebjs issue #201946 (same idea as their PR #201958, not yet released):
// a short-lived iframe can close mid-setup, making page.exposeFunction fail with "Target closed",
// and then 'ready' never fires. Retry that call up to 5x, 250ms apart.
// ponytail: wraps a library internal; delete this class once a wwebjs release includes the fix.
class PatchedLocalAuth extends LocalAuth {
  async afterBrowserInitialized() {
    await super.afterBrowserInitialized();
    const page = this.client.pupPage;
    const original = page.exposeFunction.bind(page);
    page.exposeFunction = async (name, fn) => {
      for (let i = 1; ; i++) {
        try {
          return await original(name, fn);
        } catch (err) {
          if (/already exists/i.test(err.message)) return; // an earlier try got through
          if (i >= 5 || !/Target closed/i.test(err.message)) throw err;
          console.error(`WhatsApp: exposeFunction(${name}) hit "Target closed", retry ${i}`);
          await new Promise((r) => setTimeout(r, 250));
          if (await page.evaluate((n) => !!window[n], name).catch(() => false)) return;
        }
      }
    };
  }
}
// Watched group chats, each tied to a channel: { 'Office Hours': 'usg', 'CSCI 235 GC': 'coursework' }.
// WA_GROUPS from .env (all usg) until the first /groups change, then the map saved in the database.
const groupMap = () => JSON.parse(setting('wa_groups') ?? 'null') ??
  Object.fromEntries((process.env.WA_GROUPS || '').split('|').map((s) => s.trim()).filter(Boolean).map((g) => [g, 'usg']));
export const groups = () => Object.keys(groupMap());
// Chats tied to #coursework, as JSON for SQL: chat IN (SELECT value FROM json_each(?))
export const schoolChats = () => JSON.stringify(Object.entries(groupMap()).filter(([, c]) => c === 'coursework').map(([g]) => g));

// /groups add|remove|list. Adding checks the name against your real WhatsApp groups when connected.
// Adding a watched chat again with another channel moves it.
export function groupsCommand(sub, name = '', channel = 'usg') {
  const map = groupMap();
  const save = () => setSetting('wa_groups', JSON.stringify(map));
  if (sub === 'list') {
    const names = Object.keys(map);
    return names.length ? '👀 **Watched WhatsApp chats**\n' + names.map((g) => `• ${g} → #${map[g]}`).join('\n') : 'No chats watched. Add one with `/groups add`.';
  }
  if (sub === 'add') {
    const real = wa.groupNames?.find((g) => g.toLowerCase() === name.trim().toLowerCase());
    if (wa.groupNames && !real) return `⚠️ No WhatsApp group called "${name}". Pick one from the list as you type.`;
    name = real ?? name.trim();
    if (map[name] === channel) return `Already watching **${name}** for #${channel}.`;
    const moved = map[name];
    map[name] = channel;
    save();
    if (!moved) wa.backfillGroup?.(name);
    return `👀 ${moved ? 'Moved' : 'Now watching'} **${name}** → #${channel}.${real ? '' : " WhatsApp isn't connected, so I couldn't check the name is exact."}`;
  }
  if (!map[name]) return `⚠️ Not watching "${name}".`;
  delete map[name];
  save();
  return `🙈 Stopped watching **${name}**. Its saved messages stay.`;
}
const AUTH_DIR = new URL('./.wwebjs_auth', import.meta.url).pathname;
const LABEL = { mention: 'You were mentioned', reply: 'Someone replied to you', keyword: 'Keyword match' };

// Keywords from .env plus any added to the database (e.g. by the spreadsheet bot)
export function keywords() {
  const fromEnv = (process.env.KEYWORDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const fromDb = db.prepare('SELECT word FROM keywords').all().map((r) => r.word);
  return [...new Set([...fromEnv, ...fromDb])];
}

// Other people who share my keyword, e.g. NOT_ME=Brandon M. Prefix match, so "Brandon M" also covers "Brandon Mitchell".
export const notMe = () => (process.env.NOT_ME || '').split(',').map((s) => s.trim()).filter(Boolean);

// Whole-word, case-insensitive: "brandon" matches "@Brandon!" but not "brandons". NOT_ME names are blanked first.
export function matchKeyword(text, words, others = notMe()) {
  for (const o of others) text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'giu'), ' ');
  return words.find((w) => {
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'iu').test(text);
  });
}

// A message that @'s several people (e.g. Office Hours task lists): keep only the lines about me.
// A section starts at a line with an @mention and runs until the next one; lines before the first are dropped.
// mine(line) = is this line's mention me. Nothing found = whole message, so nothing is ever lost.
export function myPart(text, mine) {
  let keep = false;
  const out = text.split('\n').filter((line) => {
    if (/@\S/.test(line)) keep = mine(line);
    else if (/^\s*-{3,}\s*$/.test(line)) keep = false; // a ----- divider ends a section
    return keep;
  });
  return out.join('\n').trim() || text;
}

// My @ tokens in message text: WhatsApp writes mentions as @<number> (phone or LID)
async function myTokens(msg) {
  const me = (await msg.getMentions().catch(() => [])).find((c) => c.isMe);
  return [me?.id?.user, wa.client?.info?.wid?.user].filter(Boolean).map((u) => `@${u}`);
}

async function whyAlert(msg) {
  try {
    if (msg.mentionedIds.length && (await msg.getMentions()).some((c) => c.isMe)) return 'mention';
    if (msg.hasQuotedMsg && (await msg.getQuotedMessage())?.fromMe) return 'reply';
  } catch (err) {
    console.error('mention/reply check failed, falling back to keywords:', err.message);
  }
  return matchKeyword(msg.body, keywords()) ? 'keyword' : null;
}

async function authorName(msg) {
  try {
    const c = await msg.getContact();
    return c.pushname || c.name || c.number || msg.author;
  } catch {
    return msg.author || 'Unknown';
  }
}

const insertMsg = db.prepare(`
  INSERT OR IGNORE INTO wa_messages (id, chat, author, body, from_me, ts, alert_reason)
  VALUES (?, ?, ?, ?, ?, ?, ?)`);

async function onMessage(msg) {
  const chat = await msg.getChat();
  if (!chat.isGroup || !groups().includes(chat.name)) return;
  await saveMessage(msg, chat.name);
}

// backfill = loading history at startup: save it, but don't fire instant alerts
async function saveMessage(msg, chatName, { backfill = false } = {}) {
  const author = msg.fromMe ? 'Me' : await authorName(msg);
  const body = msg.body || `[${msg.type}]`; // e.g. [image] with no caption
  const reason = !backfill && !msg.fromMe ? await whyAlert(msg) : null;
  const ts = new Date(msg.timestamp * 1000).toISOString();

  const { changes } = insertMsg.run(msg.id._serialized, chatName, author, body, msg.fromMe ? 1 : 0, ts, reason);
  if (reason && changes) {
    const source = JSON.parse(schoolChats()).includes(chatName) ? 'brightspace' : 'whatsapp'; // #coursework or #usg
    let text = body; // the full message is still saved for digests and /ask
    if (msg.mentionedIds?.length > 1) {
      const tokens = await myTokens(msg);
      // a real @ of me wins; the name keyword only counts if no line has my @ token (so "@Brandon M" isn't me)
      text = myPart(body, (line) => tokens.some((t) => line.includes(t)));
      if (text === body) text = myPart(body, (line) => !!matchKeyword(line, keywords()));
    }
    // WhatsApp stores @'s as numbers ("@15551234567"); show names instead
    const mentions = await msg.getMentions().catch(() => []);
    const named = (t, me) => mentions.reduce((s, c) => s.replaceAll(`@${c.id.user}`, `@${c.isMe ? me : c.pushname || c.name || c.number}`), t);
    // Claude reads the recent chat and says what it wants from me; the trimmed message is the fallback
    let note;
    try {
      const recent = db.prepare('SELECT * FROM wa_messages WHERE chat = ? AND ts <= ? AND id != ? ORDER BY ts DESC LIMIT 20').all(chatName, ts, msg.id._serialized).reverse();
      const { for_you } = await summarize([...recent, { chat: chatName, ts, author, body: named(body, 'me'), from_me: 0 }],
        `Recent messages in ${chatName}. The last one (from ${author}) ${reason === 'reply' ? 'replies to me' : 'mentions me'}.` +
        ` In for_you, say what it asks or tells me (my task, time, place, deadline); in a section listing several people, only mine`);
      note = forYouText(for_you);
    } catch (err) {
      console.error('mention summary failed, sending the message instead:', err.message);
    }
    await alert(source, reason, `🔔 **${LABEL[reason]}** in *${chatName}* (from ${author})\n${note ?? named(text, 'you')}`, true);
  }
  return changes;
}

// On startup, load recent history so /summary covers time before the bot started
// and messages sent while it was down. Older than one digest window = mark as already digested.
async function backfill(chats) {
  // Messages after the last digest still need summarizing; anything older counts as done.
  const last = db.prepare('SELECT MAX(created_at) AS t FROM wa_digests').get().t;
  const digestCutoff = last ? Date.parse(last) : Date.now() - 4 * 60 * 60 * 1000;
  for (const chat of chats) {
    try {
      const msgs = await chat.fetchMessages({ limit: 200 });
      let added = 0;
      for (const m of msgs) added += await saveMessage(m, chat.name, { backfill: true });
      db.prepare('UPDATE wa_messages SET digested = 1 WHERE chat = ? AND digested = 0 AND ts < ?')
        .run(chat.name, new Date(digestCutoff).toISOString());
      console.log(`backfill ${chat.name}: fetched ${msgs.length}, new ${added}`);
    } catch (err) {
      console.error(`backfill ${chat.name} failed:`, err.message);
    }
  }
}

// ---------- Connection ----------
// The bot process never exits because of WhatsApp. Instead `wa.status` tracks the link,
// and /connect in Discord relinks it (shows the QR in chat). Events: 'qr', 'ready'.
//   starting      -> restoring saved login
//   qr            -> waiting for you to scan
//   ready         -> connected
//   stuck         -> loading hung for 5 min (saved login usually damaged)
//   disconnected  -> logged out / connection lost
export const wa = Object.assign(new EventEmitter(), { status: 'off', qr: null, client: null, since: Date.now() });

function setStatus(status) {
  wa.status = status;
  wa.since = Date.now();
  console.log('WhatsApp status:', status);
  wa.emit('status', status);
}

export async function stopWhatsApp() {
  const old = wa.client;
  wa.client = null; // events from the old client are ignored from now on
  if (old) await old.destroy().catch((err) => console.error('WhatsApp close failed:', err.message));
}

// /stop: close WhatsApp and show it as paused until /start or a restart
export async function pauseWhatsApp() {
  await stopWhatsApp();
  setStatus('paused');
}

// fresh: delete the saved login first (forces a new QR). quiet: don't post "needs linking"
// to Discord (used when /connect started this and is already showing the QR).
// attempt: start-up retries (page loaded too slowly)
export async function connectWhatsApp({ fresh = false, quiet = false, attempt = 1 } = {}) {
  await stopWhatsApp();
  if (fresh) rmSync(AUTH_DIR, { recursive: true, force: true });
  setStatus('starting');

  const client = new Client({
    authStrategy: new PatchedLocalAuth(), // session saved in .wwebjs_auth/
    // Default is 30s. Restoring a saved login loads all of WhatsApp Web's local data first,
    // which can take longer; at 30s the library silently gives up and hangs ("auth timeout").
    authTimeoutMs: 3 * 60 * 1000,
    // Puppeteer would otherwise force-kill Chrome on stop, corrupting the saved session.
    // stopWhatsApp() closes it properly instead.
    puppeteer: { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false },
  });
  wa.client = client;
  const current = () => wa.client === client;

  // Watchdog: WhatsApp Web sometimes hangs while loading. Flag it instead of sitting silent.
  let watchdog;
  const armWatchdog = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      if (!current() || wa.status === 'ready') return;
      setStatus('stuck');
      notify('⚠️ WhatsApp got stuck loading (saved login is probably damaged). Run `/connect` to relink.', 'troubleshoot').catch(console.error);
    }, 5 * 60 * 1000);
  };
  armWatchdog();

  client.on('qr', async (qr) => {
    if (!current()) return;
    clearTimeout(watchdog); // waiting for you to scan isn't a hang
    wa.qr = qr;
    if (wa.status !== 'qr') {
      setStatus('qr');
      if (!quiet) notify('⚠️ WhatsApp needs linking. Run `/connect` in Discord to get the QR code.', 'troubleshoot').catch(console.error);
    }
    wa.emit('qr', qr);
    console.log(await QRCode.toString(qr, { type: 'terminal', small: true })); // fallback if Discord is down
  });

  client.on('authenticated', () => {
    if (!current()) return;
    console.log('WhatsApp: logged in, loading chats...');
    armWatchdog(); // loading after a scan can hang too
  });
  client.on('loading_screen', (pct, m) => current() && console.log(`WhatsApp: loading ${pct}% ${m}`));

  client.on('ready', async () => {
    if (!current() || wa.status === 'ready') return; // WhatsApp sometimes fires 'ready' twice
    clearTimeout(watchdog);
    wa.qr = null;
    setStatus('ready');
    wa.emit('ready');
    const chats = (await client.getChats()).filter((c) => c.isGroup);
    const watched = groups();
    const names = chats.map((c) => c.name);
    wa.groupNames = names; // for /groups add
    wa.backfillGroup = (name) => backfill(chats.filter((c) => c.name === name)); // /groups add loads history right away
    backfill(chats.filter((c) => watched.includes(c.name)));
    console.log('All your groups:\n  ' + names.join('\n  '));
    const missing = watched.filter((g) => !names.includes(g));
    // "Connected" is shown by the status channel name; only speak up if a chat is missing
    if (missing.length) {
      await notify(`⚠️ WhatsApp chats not found (fix with /groups): ${missing.join(', ')}`, 'troubleshoot').catch(console.error);
    }
  });

  client.on('message_create', (msg) => current() && onMessage(msg).catch((err) => console.error('WhatsApp message error:', err)));

  const lost = (why) => {
    if (!current()) return;
    clearTimeout(watchdog);
    setStatus('disconnected');
    console.error('WhatsApp', why);
    notify(`⚠️ WhatsApp ${why}. Run \`/connect\` to relink.`, 'troubleshoot').catch(console.error);
  };
  client.on('auth_failure', (m) => lost(`login failed (${m})`));
  client.on('disconnected', (reason) => lost(`disconnected (${reason})`));

  // WhatsApp Web sometimes loads too slowly ("Waiting failed: 30000ms exceeded"). Retry a few times.
  client.initialize().catch((err) => {
    if (!current()) return;
    if (attempt < 3) {
      console.error(`WhatsApp start attempt ${attempt} failed (${err.message}); retrying in 10s`);
      setTimeout(() => current() && connectWhatsApp({ quiet, attempt: attempt + 1 }), 10_000);
    } else {
      lost(`failed to start after ${attempt} tries (${err.message})`);
    }
  });
}

// ---------- AI digest ----------

// One bullet point, tagged with its chat so the code can group them
const POINT = {
  type: 'object',
  properties: { chat: { type: 'string', description: 'Exact chat name' }, text: { type: 'string' } },
  required: ['chat', 'text'],
  additionalProperties: false,
};

// Nested list grouped by chat:
// - **Chat A**
//   - point
export const tree = (points, none) =>
  [...Map.groupBy(points, (p) => p.chat)]
    .map(([chat, ps]) => `- **${chat}**\n` + ps.map((p) => `  - ${p.text}`).join('\n'))
    .join('\n') || none;

const DIGEST_SCHEMA = {
  type: 'object',
  properties: {
    for_you: {
      type: 'array',
      items: POINT,
      description: 'Each thing I need to know or act on, one short sentence each, with its due date/time if one is mentioned. Empty if nothing.',
    },
    summary: {
      type: 'array',
      items: POINT,
      description: 'Everything else, one short point per topic. Empty if nothing.',
    },
  },
  required: ['for_you', 'summary'],
  additionalProperties: false,
};

// Ask Claude what in these messages concerns me. Returns { for_you: string[], summary: string }.
// earlier = today's previous wa_digests rows, so follow-ups to a morning topic make sense at 4 PM.
async function summarize(rows, heading, earlier = []) {
  let transcript = '';
  let lastChat = null;
  for (const r of [...rows].sort((a, b) => a.chat.localeCompare(b.chat) || a.ts.localeCompare(b.ts))) {
    if (r.chat !== lastChat) transcript += `\n## ${r.chat}\n`;
    lastChat = r.chat;
    transcript += `[${fmt(r.ts)}] ${r.from_me ? 'Me' : r.author}: ${r.body}\n`;
  }

  const system =
    readFileSync(new URL('./about-me.md', import.meta.url), 'utf8') +
    `\n\nMy keywords / events I'm assigned to: ${keywords().join(', ')}` +
    (notMe().length ? `\n\nThese are other people, not me: ${notMe().join(', ')}` : '') +
    `\n\nNow: ${new Date().toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}.` +
    `\n\nYou read my WhatsApp group chats and tell me what concerns me. Messages from "Me" are mine.` +
    ` Be brief. Never invent details that aren't in the messages.`;

  const client = new Anthropic(); // reads ANTHROPIC_API_KEY from .env
  const res = await client.messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 4000,
    system,
    messages: [{ role: 'user', content: earlierText(earlier) + `${heading}:\n${transcript}` }],
    output_config: { format: { type: 'json_schema', schema: DIGEST_SCHEMA } },
  });
  if (res.stop_reason !== 'end_turn') throw new Error(`Claude stopped early: ${res.stop_reason}`);
  const { for_you, summary } = JSON.parse(res.content.find((b) => b.type === 'text').text);
  return { for_you, summary: tree(summary, 'Nothing else.') };
}

const forYouText = (points) => tree(points, '✅ Nothing for you.');

const earlierText = (earlier) => !earlier.length ? '' :
  `Earlier summaries from today, for context only: use them to understand topics that continue, ` +
  `but don't repeat old points unless there's something new.\n\n` +
  earlier.map((d) => `[${fmt(d.created_at)}]\nFor me:\n${forYouText(JSON.parse(d.for_you))}\nOther:\n${d.summary}`).join('\n\n') +
  '\n\n---\n\n';

// Digests since local midnight of the day these messages started (so the 12 AM run still sees that day's).
function digestsSameDay(firstTs) {
  const dayStart = new Date(firstTs);
  dayStart.setHours(0, 0, 0, 0);
  return db.prepare('SELECT created_at, for_you, summary FROM wa_digests WHERE created_at >= ? ORDER BY created_at').all(dayStart.toISOString());
}

// Scheduled digest: only messages not yet summarized, then marks them done.
// The 8 AM one is the morning brief: overnight messages plus USG tasks (/task add or /assignments add with course USG), sent even if no messages.
export async function runDigest(now = new Date()) {
  const morning = now.getHours() === 8;
  const rows = db.prepare('SELECT rowid, * FROM wa_messages WHERE digested = 0 AND chat NOT IN (SELECT value FROM json_each(?)) ORDER BY ts').all(schoolChats());
  if (!rows.length && !morning) { // nothing new: skip the API call, just say so
    const last = db.prepare("SELECT created_at FROM alerts WHERE source = 'whatsapp' AND kind IN ('digest', 'brief', 'quiet') ORDER BY id DESC LIMIT 1").get();
    const at = last ? new Date(last.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
    await alert('whatsapp', 'quiet', `💬 No new USG messages${at ? ` since ${at}` : ''}.`);
    return 0;
  }

  let body = 'No new messages.';
  if (rows.length) {
    const { for_you, summary } = await summarize(rows, 'Messages since the last summary', digestsSameDay(rows[0].ts));
    db.prepare('INSERT INTO wa_digests (message_count, for_you, summary) VALUES (?, ?, ?)')
      .run(rows.length, JSON.stringify(for_you), summary);
    // Mark done only after success, so a failed run retries the same messages next time
    db.prepare('UPDATE wa_messages SET digested = 1 WHERE rowid IN (SELECT value FROM json_each(?))').run(JSON.stringify(rows.map((r) => r.rowid)));
    body = `**For you**\n${forYouText(for_you)}\n\n**Everything else**\n${summary}`;
  }
  const since = rows.length ? ` (${rows.length} messages since ${fmt(rows[0].ts)})` : '';
  const text = morning
    ? `☀️ **Morning brief, ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}**${since}\n\n${body}\n\n📌 **USG tasks**\n${dueText(now, { usg: true })}`
    : `💬 **WhatsApp digest**${since}\n\n${body}`;
  await alert('whatsapp', morning ? 'brief' : 'digest', text); // no ping: the daily digest in #everything does that
  return rows.length;
}

// 8 AM in #coursework: summary of the class chats since the last one, then coursework due today and the next 2 weeks.
export async function classChatDigest(now = new Date()) {
  const rows = db.prepare('SELECT rowid, * FROM wa_messages WHERE digested = 0 AND chat IN (SELECT value FROM json_each(?)) ORDER BY ts').all(schoolChats());
  let body = '💬 No new class chat messages.';
  if (rows.length) {
    const { for_you, summary } = await summarize(rows, 'Class group chat messages since the last summary');
    db.prepare('UPDATE wa_messages SET digested = 1 WHERE rowid IN (SELECT value FROM json_each(?))').run(JSON.stringify(rows.map((r) => r.rowid)));
    body = `💬 **Class chats** (${rows.length} messages since ${fmt(rows[0].ts)})\n**For you**\n${forYouText(for_you)}\n\n**Everything else**\n${summary}`;
  }
  await alert('brightspace', 'class-chats', `📚 **Coursework digest, ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}**\n\n${body}\n\n${dueText(now)}`);
  return rows.length;
}

// 8 AM in #everything, the one digest that @'s you: every task and /event in the next 30 days. No Claude call.
export async function dailyDigest(now = new Date()) {
  const text = `🌅 **Daily digest, ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}**\n\n${calendarText('month', 'all', now)}`;
  await alert('calendar', 'daily', text, true); // #everything
  return 'sent';
}

// On-demand recap of the last N hours (npm run summary). Doesn't affect the scheduled digest.
// scope: 'whatsapp' = USG chats, 'school' = coursework chats, 'all' = every watched chat in one recap.
export async function summarizeSince(hours = 24, scope = 'whatsapp') {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const which = { whatsapp: 'AND chat NOT IN (SELECT value FROM json_each(?))', school: 'AND chat IN (SELECT value FROM json_each(?))' }[scope] ?? '';
  const rows = db.prepare(`SELECT * FROM wa_messages WHERE ts >= ? ${which} ORDER BY ts`).all(since, ...(which ? [schoolChats()] : []));

  let text = `📋 **${{ whatsapp: 'USG', school: 'Class chat' }[scope] ?? 'All chats'} recap, last ${hours}h**`;
  if (rows.length) {
    const { for_you, summary } = await summarize(rows, `Messages from the past ${hours} hours`);
    text += ` (${rows.length} messages)\n\n**For you**\n${forYouText(for_you)}\n\n**Everything else**\n${summary}`;
  } else {
    text += '\nNo messages in the watched chats.';
  }

  // Saved under the scope's channel, so the website's #usg / #coursework feed shows it like Discord does
  db.prepare('INSERT INTO alerts (source, kind, text) VALUES (?, ?, ?)').run(sourceOf(scope), 'summary', text);
  return text;
}

// Test: npm run wa:digest  (summarizes whatever is waiting in the database right now)
if (import.meta.main) {
  const assert = (await import('node:assert')).strict;
  assert.equal(matchKeyword('hey @Brandon!', ['brandon']), 'brandon');
  assert.equal(matchKeyword('brandons cat', ['brandon']), undefined);
  assert.equal(matchKeyword('Office hours: Brandon M 3-4pm', ['brandon'], ['Brandon M']), undefined);
  assert.equal(matchKeyword('Brandon Mitchell and Brandon C', ['brandon'], ['Brandon M']), 'brandon');
  assert.equal(matchKeyword('Who is on Spring Gala (setup)?', ['spring gala (setup)']), 'spring gala (setup)');
  const mine = (l) => l.includes('@111');
  const tasks = 'Tasks for Tuesday!\n@222 make the flyer\n@111 book the room\n- confirm by 5pm\n@333 order food';
  assert.equal(myPart(tasks, mine), '@111 book the room\n- confirm by 5pm');
  assert.equal(myPart('@222 and @111: set up chairs', mine), '@222 and @111: set up chairs');
  assert.equal(myPart('@222 do this', mine), '@222 do this'); // not found: whole message
  const before = db.prepare('SELECT max(id) m FROM alerts').get().m ?? 0;
  await summarizeSince(0, 'school'); // 0 hours: no messages, no Claude call
  const row = db.prepare('SELECT * FROM alerts WHERE id > ?').get(before);
  db.prepare("DELETE FROM alerts WHERE id > ? AND kind = 'summary' AND text LIKE '📋 **Class chat recap, last 0h**%'").run(before); // only the test's row: safe with the bot running
  assert.equal(row.source, 'brightspace');
  assert.equal(row.kind, 'summary');
  if (process.argv[2] === 'unit') { console.log('whatsapp unit ok'); process.exit(0); }
  console.log('messages summarized:', await runDigest());
}
