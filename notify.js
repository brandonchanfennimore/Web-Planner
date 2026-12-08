// Sends text to your Discord channel as the bot (DISCORD_BOT_TOKEN + DISCORD_CHANNEL_ID in .env).
// Every alert and digest goes through notify(), so swapping or adding
// another output later (ntfy, SMS) only touches this file.
// Uses Discord's REST API (no live connection), so short scripts like `npm run summary` exit normally.
import { REST, Routes } from 'discord.js';

const LIMIT = 2000; // Discord's max characters per message
let rest;

// Split long text into <=2000-char pieces, preferring to break at newlines.
export function chunk(text, limit = LIMIT) {
  const parts = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut <= 0) cut = limit; // no newline nearby: hard cut
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) parts.push(rest);
  return parts;
}

// source picks the channel: whatsapp / brightspace / troubleshoot / calendar get their own if set, everything else the main one.
// ping: @-mention you (DISCORD_USER_ID). Other mentions in the text never ping.
export async function notify(text, source, ping = false) {
  const env = process.env;
  const token = env.DISCORD_BOT_TOKEN;
  const channel = { whatsapp: env.DISCORD_CHANNEL_WHATSAPP, brightspace: env.DISCORD_CHANNEL_SCHOOL, troubleshoot: env.DISCORD_CHANNEL_TROUBLESHOOT, calendar: env.DISCORD_CHANNEL_CALENDAR }[source] || env.DISCORD_CHANNEL_ID;
  if (!token || !channel) throw new Error('DISCORD_BOT_TOKEN or DISCORD_CHANNEL_ID missing from .env');
  const me = ping && env.DISCORD_USER_ID;
  if (me) text = `<@${me}> ${text}`;
  rest ??= new REST().setToken(token); // handles Discord's rate limits (429) automatically

  for (const content of chunk(text)) {
    await rest.post(Routes.channelMessages(channel), {
      // allowed_mentions: stops pasted WhatsApp text like "@everyone" from pinging the server
      body: { content, allowed_mentions: { parse: [], users: me ? [me] : [] } },
    });
  }
}

// alerts.source for something answered in a scope: #usg / #coursework feed, or #everything
export const sourceOf = (scope) => ({ whatsapp: 'whatsapp', school: 'brightspace' })[scope] ?? 'everything';

// #coursework alerts that may mention a new date: the Discord bot scans them and offers Add all / Pick / Skip.
// Set by startDiscordBot (it owns the buttons); unset in short scripts, so nothing is offered there.
const OFFER_KINDS = new Set(['announcement', 'class-chats', 'mention', 'reply', 'keyword']);
let offer;
export const setOffer = (fn) => { offer = fn; };

// Save to the database first (so nothing is lost if Discord is down), then post.
export async function alert(source, kind, text, ping = false) {
  const { db } = await import('./db.js');
  db.prepare('INSERT INTO alerts (source, kind, text) VALUES (?, ?, ?)').run(source, kind, text);
  await notify(text, source, ping);
  // not awaited: a slow or failed scan never holds up or breaks the alert itself
  if (offer && source === 'brightspace' && OFFER_KINDS.has(kind)) offer(text, kind).catch((err) => console.error('Date scan failed:', err.message));
}

// Test: npm run test:discord
if (import.meta.main) {
  const assert = (await import('node:assert')).strict;
  assert.deepEqual(chunk('short'), ['short']);
  const long = ('x'.repeat(1500) + '\n').repeat(3);
  assert.ok(chunk(long).every((p) => p.length <= LIMIT));
  assert.equal(chunk('y'.repeat(4500)).join(''), 'y'.repeat(4500));
  assert.equal(sourceOf('whatsapp'), 'whatsapp');
  assert.equal(sourceOf('school'), 'brightspace');
  assert.equal(sourceOf('all'), 'everything');
  if (process.argv[2] === 'unit') { console.log('notify unit ok'); process.exit(0); }

  await notify(`✅ Test from your notifier bot — ${new Date().toLocaleString()}`);
  console.log('Sent. Check Discord.');
}
