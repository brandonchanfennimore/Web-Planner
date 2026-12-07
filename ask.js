// /ask: answers a question from the saved WhatsApp messages and/or Brightspace assignments,
// plus your /event items and the resources added in that channel.
// scope 'whatsapp' = #usg, 'school' = #coursework, anything else = both.
import Anthropic from '@anthropic-ai/sdk';
import { readFileSync } from 'node:fs';
import { db } from './db.js';
import { fmt } from './brightspace.js';
import { notify } from './notify.js';
import { coursesPrompt } from './add.js';
import { schoolChats } from './whatsapp.js';

const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
// shortcut: /ask sends everything; past ~50k tokens, switch to keyword search (send only matching messages/resource chunks)
const WARN_CHARS = 200_000;
let warned = false;

// #usg sees USG chats, #coursework sees class chats (/groups channel), anywhere else sees all
function whatsappContext(scope) {
  const which = { whatsapp: 'AND chat NOT IN (SELECT value FROM json_each(?))', school: 'AND chat IN (SELECT value FROM json_each(?))' }[scope];
  // shortcut: last 14 days only, so the prompt stays small; widen if older questions matter
  const rows = db.prepare(`SELECT * FROM wa_messages WHERE ts >= ? ${which ?? ''} ORDER BY chat, ts`)
    .all(iso(Date.now() - 14 * DAY), ...(which ? [schoolChats()] : []));
  let text = '# WhatsApp messages (last 14 days)\n';
  let lastChat = null;
  for (const r of rows) {
    if (r.chat !== lastChat) text += `\n## ${r.chat}\n`;
    lastChat = r.chat;
    text += `[${fmt(r.ts)}] ${r.from_me ? 'Me' : r.author}: ${r.body}\n`;
  }
  return rows.length ? text : '# WhatsApp messages\nNone saved in the last 14 days.\n';
}

function schoolContext() {
  const rows = db.prepare(`
    SELECT title, kind, course, due, description, done, hash FROM assignments
    WHERE due >= ? AND due < ? ORDER BY due`).all(iso(Date.now() - 30 * DAY), iso(Date.now() + 120 * DAY));
  return '# Brightspace calendar (30 days back to 120 days ahead)\n' + rows.map((a) =>
    `- ${fmt(a.due)} [${a.kind ?? 'Due'}] ${a.course}: ${a.title}${a.done === 2 ? ' (abandoned)' : a.done ? ' (marked done)' : ''}${a.hash === 'manual' ? ' (added by me)' : ''}` +
    (a.description ? `\n  ${a.description.replace(/\s+/g, ' ').slice(0, 800)}` : '')).join('\n');
}

function eventsContext() {
  const rows = db.prepare('SELECT * FROM events WHERE start >= ? ORDER BY start').all(iso(Date.now() - 30 * DAY));
  return '# My calendar (from /event)\n' + (rows.map((e) =>
    `- ${fmt(e.start)}: ${e.title}${e.location ? ` @ ${e.location}` : ''}${e.notes ? ` (${e.notes})` : ''}`).join('\n') || 'Nothing.');
}

// Resources added in this channel, plus ones added in general channels (which count everywhere).
// A general channel sees all of them, like it sees both WhatsApp and school.
function resourcesContext(scope) {
  const rows = scope === 'all'
    ? db.prepare('SELECT title, source, text FROM resources ORDER BY id').all()
    : db.prepare("SELECT title, source, text FROM resources WHERE scope IN (?, 'all') ORDER BY id").all(scope);
  return rows.map((r) => `# Resource: ${r.title} (${r.source})\n${r.text}`).join('\n\n');
}

const FOLLOWUPS = 3; // previous Q&As in the same channel, from the last hour

export async function ask(question, scope, channel = 'cli') {
  const parts = [];
  parts.push(whatsappContext(scope));
  if (scope !== 'whatsapp') parts.push(schoolContext());
  parts.push(eventsContext());
  const resources = resourcesContext(scope);
  if (resources) parts.push(resources);

  const system =
    readFileSync(new URL('./about-me.md', import.meta.url), 'utf8') +
    `\n\n${coursesPrompt()}` +
    `\n\nNow: ${new Date().toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}.` +
    `\n\nAnswer my question using only the data below. Messages from "Me" are mine.` +
    ` Say who said it and when (e.g. "Sunisha said at 2:10 PM the event is at 4 PM").` +
    ` If the data doesn't answer it, say so plainly. Never invent details. Keep it short.` +
    ` Earlier questions in this chat are only there so follow-ups make sense; if the data below disagrees with an earlier answer, the data wins.` +
    `\n\n${parts.join('\n\n')}`;

  if (system.length > WARN_CHARS && !warned) {
    warned = true; // once per bot run
    notify(`⚠️ /ask now sends ~${Math.round(system.length / 4000)}k tokens per question. Time to add keyword search (ask Claude Code: "build option 1").`, 'troubleshoot').catch(console.error);
  }

  const history = db.prepare('SELECT question, answer FROM asks WHERE channel = ? AND created_at >= ? ORDER BY id DESC LIMIT ?')
    .all(channel, iso(Date.now() - 60 * 60 * 1000), FOLLOWUPS).reverse();

  // Stalled socket (seen right after boot) otherwise hangs 10 min, the SDK default; on timeout it retries on a fresh connection
  const res = await new Anthropic({ timeout: 120_000 }).messages.create({
    model: 'claude-sonnet-5-5',
    max_tokens: 8000, // thinking counts toward this; 1500 left empty or cut-off answers
    system,
    messages: [...history.flatMap((h) => [{ role: 'user', content: h.question }, { role: 'assistant', content: h.answer }]),
      { role: 'user', content: question }],
  });
  const answer = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim() || `No answer (stop reason: ${res.stop_reason}).`;
  db.prepare('INSERT INTO asks (channel, question, answer) VALUES (?, ?, ?)').run(channel, question, answer);
  return answer;
}

// Test: node --env-file=.env ask.js "when is the next assignment due?" [whatsapp|school]
if (import.meta.main) console.log(await ask(process.argv[2] ?? 'What is due this week?', process.argv[3]));
