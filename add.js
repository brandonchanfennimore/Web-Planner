// Your own tasks, events and resources (things Brightspace / WhatsApp don't know about):
// /exams /assignments /quizzes /projects /task /event, /resource add, /finished, /abandon.
import Anthropic from '@anthropic-ai/sdk';
import { db } from './db.js';
import { fmt, groupByDay, tag } from './brightspace.js';

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_TEXT = 60_000; // chars kept per resource (~15k tokens), so /ask stays affordable

// '12/4', '12/4/2026', '2026-12-04' + '4pm', '4:30 pm', '16:00' -> Date in local time (TZ from .env).
// No year: the next upcoming one. No time: defaultTime.
export function parseWhen(date, time, defaultTime = '11:59pm', now = new Date()) {
  let y, mo, d;
  let m = date.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) [, y, mo, d] = m.map(Number);
  else if ((m = date.trim().match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) {
    [mo, d] = [+m[1], +m[2]];
    y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null;
  } else throw new Error(`Can't read date "${date}". Use 12/4, 12/4/2026 or 2026-12-04.`);

  const t = (time || defaultTime).trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!t) throw new Error(`Can't read time "${time}". Use 4pm, 4:30pm or 16:00.`);
  let h = +t[1];
  const min = +(t[2] ?? 0);
  if (t[3]) h = (h % 12) + (t[3] === 'pm' ? 12 : 0);
  if (h > 23 || min > 59) throw new Error(`Can't read time "${time}".`);

  const at = (year) => new Date(year, mo - 1, d, h, min);
  let when = at(y ?? now.getFullYear());
  if (!y && when < now - 24 * 60 * 60 * 1000) when = at(now.getFullYear() + 1); // "1/15" in December = next year
  if (when.getMonth() !== mo - 1 || when.getDate() !== d) throw new Error(`No such date "${date}".`);
  return when;
}

// assignment / quiz / exam / project -> assignments table, same place Brightspace items live
export function addTask(type, { title, date, time, course, notes }) {
  const due = parseWhen(date, time).toISOString();
  const now = new Date().toISOString();
  const kind = type[0].toUpperCase() + type.slice(1); // 'Exam' -> tag() shows 📝 EXAM
  db.prepare(`INSERT INTO assignments (uid, title, kind, course, course_full, due, description, hash, first_seen, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`)
    .run(`manual:${Date.now()}`, title, kind, course ?? 'Personal', course ?? '', due, notes ?? '', now, now);
  return `✅ Added ${kind.toLowerCase()} **${title}**${course ? ` (${course})` : ''}, due ${fmt(due)}.`;
}

export function addEvent({ title, date, time, location, notes }) {
  const start = parseWhen(date, time, '12:00am').toISOString();
  db.prepare('INSERT INTO events (title, start, location, notes) VALUES (?, ?, ?, ?)').run(title, start, location ?? null, notes ?? null);
  return `📅 **${title}**, ${fmt(start)}${location ? ` @ ${location}` : ''}${notes ? `\n${notes}` : ''}`;
}

// ---------- edit, delete, /finished ----------
// Items are picked from autocomplete; value is 't:<assignments.uid>' or 'e:<events.id>'.

// 'exam' / 'project' / 'quiz' / 'assignment' / 'task'. Ones you added keep the type you gave;
// Brightspace ones are guessed from the title (same rule as the EXAM/PROJECT/QUIZ tags).
const TAG_TYPE = { '📝 EXAM ': 'exam', '🛠️ PROJECT ': 'project', '❓ QUIZ ': 'quiz' };
export const typeOf = (t) => t.hash === 'manual' ? t.kind.toLowerCase() : TAG_TYPE[tag(`${t.title} ${t.kind ?? ''}`)] ?? 'assignment';

// /exams list etc.: unfinished ones of that type from today on
export function listTasks(type) {
  const rows = db.prepare(`SELECT * FROM assignments WHERE due >= ? AND done = 0 AND (kind IS NULL OR kind != 'Available') ORDER BY due`)
    .all(new Date(new Date().setHours(0, 0, 0, 0)).toISOString()).filter((r) => typeOf(r) === type);
  const label = { exam: '📝 Exams', project: '🛠️ Projects', quiz: '❓ Quizzes', assignment: '📚 Assignments', task: '✅ Tasks' }[type];
  return `**${label}** (upcoming)\n` + (rows.map((r) => `• ${fmt(r.due)}: **${r.title}** (${r.course})`).join('\n') || 'None 🎉');
}

// /event list: your calendar from today on
export function listEvents() {
  const rows = db.prepare('SELECT * FROM events WHERE start >= ? ORDER BY start').all(new Date(new Date().setHours(0, 0, 0, 0)).toISOString());
  return '**📅 Events** (upcoming)\n' + (rows.map((e) => `• ${fmt(e.start)}: **${e.title}**${e.location ? ` @ ${e.location}` : ''}`).join('\n') || 'None.');
}

// For the website: unfinished tasks and /event items from local midnight today to +days, as plain rows.
// Same filter as calendarText(range, 'all').
export function calendarRows(days = 30, now = new Date()) {
  const start = new Date(now).setHours(0, 0, 0, 0);
  const [from, to] = [new Date(start).toISOString(), new Date(start + days * 24 * 60 * 60 * 1000).toISOString()];
  const tasks = db.prepare(`SELECT * FROM assignments WHERE due >= ? AND due < ? AND done = 0 AND (kind IS NULL OR kind != 'Available')`)
    .all(from, to).map((t) => ({ ref: `t:${t.uid}`, type: typeOf(t), title: t.title, course: t.course || null, location: null, due: t.due }));
  const events = db.prepare('SELECT * FROM events WHERE start >= ? AND start < ?')
    .all(from, to).map((e) => ({ ref: `e:${e.id}`, type: 'event', title: e.title, course: null, location: e.location || null, due: e.start }));
  return [...tasks, ...events].sort((a, b) => a.due.localeCompare(b.due));
}

// Autocomplete choices matching what you've typed. tasks: undone ones from 30 days back on.
// type: only that kind ('event' = events only, else tasks of that type).
export function findItems(query, { events = true, undoneOnly = true, type } = {}) {
  if (type) events = type === 'event';
  const like = `%${query}%`;
  const tasks = db.prepare(`SELECT uid, title, course, due, kind, hash FROM assignments
    WHERE title LIKE ? AND due >= ? AND (kind IS NULL OR kind != 'Available') ${undoneOnly ? 'AND done = 0' : ''}
    ORDER BY due ${type ? '' : 'LIMIT 25'}`).all(like, new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
    .filter((t) => !type || typeOf(t) === type);
  if (type === 'event') tasks.length = 0;
  const evs = events ? db.prepare('SELECT id, title, start FROM events WHERE title LIKE ? AND start >= ? ORDER BY start LIMIT 25')
    .all(like, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()) : [];
  return [
    ...evs.map((e) => ({ name: `📅 ${e.title} · ${fmt(e.start)}`, value: `e:${e.id}` })),
    ...tasks.map((t) => ({ name: `📚 ${t.title} (${t.course}) · ${fmt(t.due)}`, value: `t:${t.uid}` })),
  ].slice(0, 25).map((c) => ({ ...c, name: c.name.slice(0, 100) })); // Discord limits
}

function getItem(ref) {
  const [kind, id] = [ref.slice(0, 2), ref.slice(2)];
  const row = kind === 't:' ? db.prepare('SELECT * FROM assignments WHERE uid = ?').get(id)
    : kind === 'e:' ? db.prepare('SELECT * FROM events WHERE id = ?').get(id) : null;
  if (!row) throw new Error('Not found. Pick an item from the list that pops up.');
  return { isTask: kind === 't:', id, row };
}

// Local date/time of an ISO string, in the forms parseWhen reads
const localDate = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; };
const localTime = (iso) => { const d = new Date(iso); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

export function finishItem(ref) {
  const { isTask, id, row } = getItem(ref);
  if (!isTask) throw new Error('Only tasks can be finished. Use `/event delete` for events.');
  db.prepare('UPDATE assignments SET done = 1 WHERE uid = ?').run(id);
  return `✅ Finished **${row.title}**. It's off your lists.`;
}

// done = 2: abandoned. Hidden from lists like finished (they all check done = 0), but /ask knows the difference.
export function abandonItem(ref) {
  const { isTask, id, row } = getItem(ref);
  if (!isTask) throw new Error('Only tasks can be abandoned. Use `/event delete` for events.');
  db.prepare('UPDATE assignments SET done = 2 WHERE uid = ?').run(id);
  return `🪦 Abandoned **${row.title}**. It's off your lists.`;
}

export function deleteItem(ref) {
  const { isTask, id, row } = getItem(ref);
  if (isTask && row.hash !== 'manual') {
    throw new Error(`**${row.title}** comes from Brightspace or the USG sheet and would come back on the next sync. Use \`/finished\` to hide it.`);
  }
  db.prepare(isTask ? 'DELETE FROM assignments WHERE uid = ?' : 'DELETE FROM events WHERE id = ?').run(id);
  return `🗑️ Deleted **${row.title}**.`;
}

// Only the fields you fill in change. A new date keeps the old time, and a new time keeps the old date.
export function editItem(ref, { title, date, time, course, location, notes }) {
  const { isTask, id, row } = getItem(ref);
  const old = isTask ? row.due : row.start;
  const when = date || time ? parseWhen(date ?? localDate(old), time ?? localTime(old)).toISOString() : old;
  if (isTask) {
    db.prepare('UPDATE assignments SET title = ?, due = ?, course = ?, description = ?, updated_at = ? WHERE uid = ?')
      .run(title ?? row.title, when, course ?? row.course, notes ?? row.description, new Date().toISOString(), id);
  } else {
    db.prepare('UPDATE events SET title = ?, start = ?, location = ?, notes = ? WHERE id = ?')
      .run(title ?? row.title, when, location ?? row.location, notes ?? row.notes, id);
  }
  return `✏️ Updated **${title ?? row.title}**: ${fmt(when)}.`;
}

// Re-downloads a saved link (daily recheck). Returns true if the page text changed.
export async function refreshResource(id) {
  const r = db.prepare('SELECT source, text FROM resources WHERE id = ?').get(id);
  const text = (await readLink(r.source)).text.slice(0, MAX_TEXT);
  if (text === r.text) return false;
  db.prepare('UPDATE resources SET text = ? WHERE id = ?').run(text, id);
  return true;
}

// ---------- scan a resource for dated tasks (/resource add in #coursework, /scan) ----------

const TASKS_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['assignment', 'quiz', 'exam', 'project'] },
          title: { type: 'string', description: 'Short name as written, e.g. "Project 3: Linked Lists"' },
          course: { type: 'string', description: 'Course code from my course list, e.g. "CSCI 235". Match platforms like WebAssign to the course they belong to.' },
          date: { type: 'string', description: 'Due/exam date, YYYY-MM-DD' },
          time: { type: ['string', 'null'], description: 'Due/exam time as 24h HH:MM if stated, else null' },
        },
        required: ['type', 'title', 'course', 'date', 'time'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
};

const dayOf = (iso) => new Date(iso).toLocaleDateString('en-CA'); // local YYYY-MM-DD
// shortcut: compares course numbers by prefix ("235" matches Brightspace's "23500"); exact text if no number
export const sameCourse = (a = '', b = '') => {
  const [x, y] = [a.match(/\d{3,5}/)?.[0], b.match(/\d{3,5}/)?.[0]];
  return x && y ? x.startsWith(y) || y.startsWith(x) : a.trim().toLowerCase() === b.trim().toLowerCase();
};
// 'Project 3: Linked Lists' -> 'project|3', '8.3 Homework- Series' -> 'homework|8.3'. Numbers matter: HW 8.3 isn't HW 8.4.
// Course codes in titles ('CS235 Final', 'CSCI 235 Exam') are dropped first: the course is compared separately.
const bare = (t) => t.replace(/\b[a-z]{2,4} ?\d{3,5}\b/gi, '').trim().toLowerCase() || t.toLowerCase(); // title was only a code: keep it
const titleKey = (t) => `${bare(t).match(/[a-z]+/)?.[0]}|${(bare(t).match(/\d+(\.\d+)?/g) ?? []).join(',')}`;
// Already on the list: same course, same day, and the titles look alike (same word + numbers, or one contains the other)
export const isDuplicate = (item, rows) => rows.some((r) => sameCourse(item.course, r.course) && dayOf(r.due) === dayOf(item.due) &&
  (titleKey(item.title) === titleKey(r.title) || bare(r.title).includes(bare(item.title)) || bare(item.title).includes(bare(r.title))));

// Returns upcoming items found in the resource that aren't already in assignments (Brightspace or added).
export async function scanResource(id) {
  const r = db.prepare('SELECT * FROM resources WHERE id = ?').get(id);
  if (!r) throw new Error('Resource not found.');
  return scanText(r.title, `# ${r.title} (${r.source})\n${r.text}`);
}

// Words that hint a text has something dated worth adding. Cheap gate before a Claude call on every alert.
export const mentionsDue = (text) => /\b(exams?|midterms?|finals?|quiz(zes)?|tests?|due|deadlines?|projects?|homework|hw|labs?|assignments?|essays?|papers?|presentations?)\b/i.test(text);

// Same as scanResource, for any text (announcement, chat alert, digest). source ends up in the task's notes.
export async function scanText(source, text) {
  const res = await new Anthropic().messages.create({
    model: 'claude-sonnet-5-5',
    max_tokens: 8000,
    system: `Today is ${new Date().toDateString()}. List every graded item with a due date or exam date in this text:` +
      ` assignments, homework, labs, quizzes, exams, projects. Use the date it's due or held, not the date it's assigned.` +
      ` Skip lectures, readings and holidays unless something is due. If the year isn't written, infer it from the term or today's date.` +
      ` Never invent items or dates.\n\n` + coursesPrompt(),
    messages: [{ role: 'user', content: text }],
    output_config: { format: { type: 'json_schema', schema: TASKS_SCHEMA } },
  });
  if (res.stop_reason !== 'end_turn') throw new Error(`Claude stopped early: ${res.stop_reason}`);
  const { items } = JSON.parse(res.content.find((b) => b.type === 'text').text);

  const existing = db.prepare('SELECT title, course, due FROM assignments WHERE due >= ?').all(new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString());
  const today = new Date().setHours(0, 0, 0, 0);
  const found = [];
  for (const it of items) {
    try { it.due = parseWhen(it.date, it.time ?? undefined).toISOString(); } catch { continue; } // unreadable date: drop
    if (new Date(it.due) < today || isDuplicate(it, existing) || isDuplicate(it, found)) continue;
    found.push({ ...it, source });
  }
  return found.sort((a, b) => a.due.localeCompare(b.due));
}

export const addFound = (it) => addTask(it.type, { title: it.title, date: it.date, time: it.time ?? undefined, course: it.course, notes: `From ${it.source}` });

// ---------- /course ----------

// Your courses (courses table), plus any other course with upcoming tasks.
export function courses() {
  const mine = db.prepare('SELECT code, name, notes FROM courses ORDER BY code').all();
  const other = db.prepare("SELECT DISTINCT course FROM assignments WHERE due >= ? AND done = 0 AND coalesce(course, '') != ''")
    .all(new Date().toISOString()).map((r) => r.course).filter((c) => !mine.some((m) => sameCourse(m.code, c)));
  return [...mine, ...other.map((code) => ({ code, name: '' }))];
}

// For AI prompts: one line per course
export const coursesPrompt = () => 'My courses:\n' + (db.prepare('SELECT * FROM courses ORDER BY code').all()
  .map((c) => `- ${c.code}: ${c.name}${c.notes ? `. ${c.notes}` : ''}`).join('\n') || 'None listed.');

// 'cs 235' / 'csci235' -> 'CS 235' / 'CSCI 235'
function courseCodeOf(code) {
  const m = code.trim().match(/^([a-z]{2,5}) ?(\d{3,5})$/i);
  if (!m) throw new Error(`Course code should look like "CSCI 235", not "${code}".`);
  return `${m[1].toUpperCase()} ${m[2]}`;
}

export function addCourse({ code, name, notes }) {
  code = courseCodeOf(code);
  if (db.prepare('SELECT 1 FROM courses WHERE code = ?').get(code)) throw new Error(`${code} is already a course. Use \`/courses edit\`.`);
  db.prepare('INSERT INTO courses (code, name, notes) VALUES (?, ?, ?)').run(code, name.trim(), notes ?? null);
  return `📘 Added **${code}: ${name.trim()}**.`;
}

// Only the fields you fill in change. A new code also renames it on tasks you added.
export function editCourse(course, { code, name, notes }) {
  const old = db.prepare('SELECT * FROM courses WHERE code = ?').get(course);
  if (!old) throw new Error(`${course} isn't in your course list. Use \`/courses add\`.`);
  const next = code ? courseCodeOf(code) : old.code;
  db.prepare('UPDATE courses SET code = ?, name = ?, notes = ? WHERE code = ?').run(next, name?.trim() || old.name, notes ?? old.notes, old.code);
  const moved = next === old.code ? 0 : db.prepare("UPDATE assignments SET course = ? WHERE hash = 'manual' AND course = ?").run(next, old.code).changes;
  return `✏️ Updated **${next}: ${name?.trim() || old.name}**${moved ? ` (moved ${moved} task${moved === 1 ? '' : 's'} to the new code)` : ''}.`;
}

export function removeCourse(course) {
  const { changes } = db.prepare('DELETE FROM courses WHERE code = ?').run(course);
  if (!changes) throw new Error(`${course} isn't in your course list.`);
  return `🗑️ Removed **${course}** from your courses. Its tasks stay (use \`/finished\` or \`/exams delete\` etc. for those).`;
}

export const coursesListText = () => '📘 **Your courses**\n' + (db.prepare('SELECT * FROM courses ORDER BY code').all()
  .map((c) => `• **${c.code}**: ${c.name}${c.notes ? ` (${c.notes})` : ''}`).join('\n') || 'None yet. Use `/courses add`.');

// "cs235", "235", "csci 23500" match by course number; "software design", "calc 2" by words
// (each typed word starts a word of the code/name; II counts as 2).
const ROMAN = { i: '1', ii: '2', iii: '3', iv: '4' };
const words = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).flatMap((w) => (ROMAN[w] ? [w, ROMAN[w]] : [w]));
export function findCourses(query) {
  const num = query.match(/\d{3,5}/)?.[0];
  const typed = words(query);
  return courses().filter((c) => num ? sameCourse(num, c.code) : typed.every((t) => words(`${c.code} ${c.name}`).some((w) => w.startsWith(t))));
}

export function courseText(query) {
  const c = findCourses(query)[0];
  if (!c) throw new Error(`No course matches "${query}". Add it with \`/courses add\`.`);
  const rows = db.prepare(`SELECT title, kind, course, due FROM assignments
    WHERE due >= ? AND done = 0 AND (kind IS NULL OR kind != 'Available') ORDER BY due`)
    .all(new Date(new Date().setHours(0, 0, 0, 0)).toISOString()).filter((a) => sameCourse(a.course, c.code));
  return `📘 **${c.code}${c.name ? `: ${c.name}` : ''}**, everything upcoming\n` + (groupByDay(rows) || 'Nothing due 🎉');
}

// Ask Claude to turn a PDF or image into plain text, once.
async function transcribe(bytes, mediaType) {
  const block = mediaType === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: mediaType, data: bytes.toString('base64') } }
    : { type: 'image', source: { type: 'base64', media_type: mediaType, data: bytes.toString('base64') } };
  const res = await new Anthropic().messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 16000,
    messages: [{ role: 'user', content: [block, { type: 'text', text:
      'Write out all the text content of this as plain text, keeping headings, dates, deadlines and tables (as simple rows). No commentary.' }] }],
  });
  return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

const htmlToText = (html) => html
  .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<\/(p|div|li|h\d|tr|br)>|<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
  .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// Downloads a link and turns it into text. Returns { text, title }.
async function readLink(url, name) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Couldn't open the link (HTTP ${res.status}).`);
  if (+res.headers.get('content-length') > MAX_BYTES) throw new Error('File is over 20 MB.');
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error('File is over 20 MB.');

  let text;
  const raw = bytes.toString('utf8');
  if (type === 'application/pdf' || /\.pdf$/i.test(name ?? new URL(url).pathname)) text = await transcribe(bytes, 'application/pdf');
  else if (/^image\/(png|jpeg|gif|webp)$/.test(type)) text = await transcribe(bytes, type);
  else if (type === 'text/html') text = htmlToText(raw);
  else if (type.startsWith('text/') || type === 'application/json') text = raw;
  else throw new Error(`Can't read ${type || 'this file type'}. PDFs, images, web pages and text files work.`);
  if (!text.trim()) throw new Error('Found no text in it (page may need a login or JavaScript).');

  const title = name || (type === 'text/html' && raw.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1].trim())
    || decodeURIComponent(new URL(url).pathname.split('/').pop()) || url;
  return { text, title };
}

// url: a link, or a Discord attachment's url. Reads it now and stores the text.
export async function addResource({ url, name, title, scope }) {
  const link = await readLink(url, name);
  const text = link.text;
  title ||= link.title;
  const cut = text.length > MAX_TEXT;
  const { lastInsertRowid: id } = db.prepare('INSERT INTO resources (title, source, scope, text) VALUES (?, ?, ?, ?)')
    .run(title, name ?? url, scope, text.slice(0, MAX_TEXT));
  return { id, reply: `📎 Saved **${title}** (${Math.min(text.length, MAX_TEXT).toLocaleString()} characters)${cut ? ', cut to the first 60k' : ''}. \`/ask\` in this channel can use it now.` };
}

// Test: node add.js
if (import.meta.main) {
  const assert = (await import('node:assert')).strict;
  const now = new Date(2026, 10, 29, 12, 0); // Nov 29 2026, noon
  const p = (d, t, def) => parseWhen(d, t, def, now);
  assert.deepEqual(p('12/4', '4pm'), new Date(2026, 11, 4, 16, 0));
  assert.deepEqual(p('2026-12-04', '4:30 PM'), new Date(2026, 11, 4, 16, 30));
  assert.deepEqual(p('12/4/26', '16:00'), new Date(2026, 11, 4, 16, 0));
  assert.deepEqual(p('1/15', '12am'), new Date(2027, 0, 15, 0, 0)); // next year
  assert.deepEqual(p('11/29', null), new Date(2026, 10, 29, 23, 59)); // today, default 11:59 PM
  assert.deepEqual(p('12/1', '12pm'), new Date(2026, 11, 1, 12, 0));
  assert.throws(() => p('2/30', '1pm'));
  assert.throws(() => p('tomorrow', '1pm'));
  assert.throws(() => p('12/4', '25:00'));
  assert.equal(htmlToText('<p>Hi &amp; bye</p><script>x</script><li>A</li>'), 'Hi & bye\nA');
  // edit / finish / delete on throwaway rows
  addTask('quiz', { title: 'zzTest quiz', date: '12/20', time: '3pm' });
  const ref = findItems('zzTest', { events: false })[0].value;
  editItem(ref, { time: '5:30pm' });
  assert.equal(localTime(getItem(ref).row.due), '17:30');
  assert.equal(localDate(getItem(ref).row.due).slice(0, 5), '12/20');
  abandonItem(ref);
  assert.equal(getItem(ref).row.done, 2);
  assert.equal(findItems('zzTest', { events: false }).length, 0);
  finishItem(ref);
  deleteItem(ref);
  assert.throws(() => getItem(ref));
  addEvent({ title: 'zzTest event', date: '12/21', time: '1pm' });
  const eref = findItems('zzTest')[0].value;
  assert.throws(() => finishItem(eref));
  deleteItem(eref);
  // calendarRows: plain rows for the website, today's event shows with type 'event' and a ref
  const today = new Date();
  addEvent({ title: 'zzTest cal', date: `${today.getMonth() + 1}/${today.getDate()}`, time: '11:58pm' });
  const cal = calendarRows(1);
  const ev = cal.find((r) => r.title === 'zzTest cal');
  deleteItem(ev.ref);
  assert.equal(ev.type, 'event');
  assert.match(ev.ref, /^e:\d+$/);
  assert.ok(cal.every((r, i) => !i || cal[i - 1].due <= r.due));
  // duplicate check: Brightspace '23500' vs schedule '235', same local day
  const due = new Date(2026, 11, 10, 23, 59).toISOString();
  assert.ok(mentionsDue('Exam 2 is on Thursday') && mentionsDue('HW due friday') && !mentionsDue('see you at lunch') && !mentionsDue('latest results'));
  assert.ok(isDuplicate({ title: 'Project 3', course: 'CSCI 235', due }, [{ title: 'Project 3: Linked Lists', course: 'CSCI 23500', due }]));
  assert.ok(isDuplicate({ title: 'Final Exam', course: 'CSCI 235', due }, [{ title: 'CS235 Final', course: 'CS 235', due }]));
  assert.ok(!isDuplicate({ title: 'Quiz 3', course: 'CSCI 235', due }, [{ title: 'Project 3', course: 'CSCI 23500', due }]));
  assert.ok(!isDuplicate({ title: 'Project 3', course: 'MATH 160', due }, [{ title: 'Project 3', course: 'CSCI 23500', due }]));
  // WebAssign: several homeworks due the same night, no course
  const hw = (t) => ({ title: t, course: '', due });
  assert.ok(!isDuplicate(hw('8.4 Homework- Other Convergence Tests'), [hw('8.3 Homework- The Integral & Comparison Tests')]));
  assert.ok(isDuplicate(hw('8.3 Homework'), [hw('8.3 Homework- The Integral & Comparison Tests')]));
  // courses: add / edit (rename moves added tasks) / remove, on a throwaway course
  addCourse({ code: 'zz 999', name: 'Test Course' });
  assert.throws(() => addCourse({ code: 'ZZ 999', name: 'Dup' }));
  assert.throws(() => addCourse({ code: 'Calc', name: 'Bad code' }));
  addTask('quiz', { title: 'zzTest course quiz', date: '12/20', course: 'ZZ 999' });
  assert.match(editCourse('ZZ 999', { code: 'zz998', notes: 'n' }), /moved 1 task/);
  const zq = findItems('zzTest course', { events: false })[0].value;
  assert.equal(getItem(zq).row.course, 'ZZ 998');
  deleteItem(zq);
  removeCourse('ZZ 998');
  assert.equal(findCourses('zz').length, 0);

  assert.equal(findCourses('cs235')[0]?.code, 'CSCI 235');
  assert.equal(findCourses('software design and analysis')[0]?.code, 'CSCI 235');
  assert.equal(findCourses('calc 2')[0]?.code, 'MATH 155');
  assert.equal(findCourses('german')[0]?.code, 'GERMN 24100');
  assert.equal(findCourses('').length, courses().length); // empty box: list all
  console.log('add.js ok');
}
