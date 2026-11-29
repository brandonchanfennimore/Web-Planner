// /ask: answers a question from the saved WhatsApp messages and/or Brightspace assignments.
// scope 'whatsapp' = #usg, 'school' = #coursework, anything else = both.
import Anthropic from '@anthropic-ai/sdk';
import { readFileSync } from 'node:fs';
import { db } from './db.js';
import { fmt } from './brightspace.js';

const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

function whatsappContext() {
  // shortcut: last 14 days only, so the prompt stays small; widen if older questions matter
  const rows = db.prepare('SELECT * FROM wa_messages WHERE ts >= ? ORDER BY chat, ts').all(iso(Date.now() - 14 * DAY));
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
    SELECT title, kind, course, due, description, done FROM assignments
    WHERE due >= ? AND due < ? ORDER BY due`).all(iso(Date.now() - 30 * DAY), iso(Date.now() + 120 * DAY));
  return '# Brightspace calendar (30 days back to 120 days ahead)\n' + rows.map((a) =>
    `- ${fmt(a.due)} [${a.kind ?? 'Due'}] ${a.course}: ${a.title}${a.done ? ' (marked done)' : ''}` +
    (a.description ? `\n  ${a.description.replace(/\s+/g, ' ').slice(0, 800)}` : '')).join('\n');
}

export async function ask(question, scope) {
  const parts = [];
  if (scope !== 'school') parts.push(whatsappContext());
  if (scope !== 'whatsapp') parts.push(schoolContext());

  const system =
    readFileSync(new URL('./about-me.md', import.meta.url), 'utf8') +
    `\n\nNow: ${new Date().toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}.` +
    `\n\nAnswer my question using only the data below. Messages from "Me" are mine.` +
    ` Say who said it and when (e.g. "Sunisha said at 2:10 PM the event is at 4 PM").` +
    ` If the data doesn't answer it, say so plainly. Never invent details. Keep it short.` +
    `\n\n${parts.join('\n\n')}`;

  const res = await new Anthropic().messages.create({
    model: 'claude-sonnet-5-5',
    max_tokens: 1500,
    system,
    messages: [{ role: 'user', content: question }],
  });
  return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim() || 'No answer.';
}

// Test: node --env-file=.env ask.js "when is the next assignment due?" [whatsapp|school]
if (import.meta.main) console.log(await ask(process.argv[2] ?? 'What is due this week?', process.argv[3]));
