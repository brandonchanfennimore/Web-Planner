// USG task sheet (Google Sheet tab, link-viewable): your rows become USG tasks.
// Rows where "Assigned To" lists you (USG_SHEET_NAME) -> assignments table with course 'USG',
// so they show in #usg /calendar, the 8 AM USG brief and /ask. Pings #usg on new/changed deadlines.
// Event names you're on also become alert keywords for WhatsApp.
import { createHash } from 'node:crypto';
import { db } from './db.js';
import { alert } from './notify.js';
import { fmt } from './brightspace.js';
import { parseWhen } from './add.js';

// RFC 4180-ish: quoted fields, "" escapes, commas/newlines inside quotes
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// Sheet rows -> your tasks. Rows with no readable deadline ("", "---", "8/20-21") get due = null.
export function myTasks(rows, name) {
  const h = rows.findIndex((r) => r.includes('Assigned To'));
  if (h < 0) throw new Error('USG sheet: no "Assigned To" header row found (columns renamed?)');
  const col = Object.fromEntries(rows[h].map((c, n) => [c.trim(), n]));
  const get = (r, c) => (r[col[c]] ?? '').trim();
  const seen = {};
  const tasks = [];
  for (const r of rows.slice(h + 1)) {
    if (!get(r, 'Assigned To').split(',').some((p) => p.trim().toLowerCase() === name.toLowerCase())) continue;
    const event = get(r, 'Event').replace(/\s+/g, ' ');
    const type = get(r, 'Task Type') || 'Task';
    const key = `${event}|${type}|${get(r, 'Task')}`.toLowerCase();
    seen[key] = (seen[key] ?? 0) + 1; // same event+task listed twice: keep both
    let due;
    try { due = parseWhen(get(r, 'Deadline'), null).toISOString(); } catch { due = null; }
    tasks.push({
      uid: `sheet:${createHash('sha1').update(`${key}#${seen[key]}`).digest('hex').slice(0, 16)}`,
      title: `${event}: ${type}`, type, event, due,
      status: get(r, 'Priority'), // the sheet's "Priority" column holds status: Not Started / In Progress / Approved / Done
      notes: [get(r, 'Task'), get(r, 'Priority') && `Status: ${get(r, 'Priority')}`,
        get(r, 'Posting Date') && `Posting: ${get(r, 'Posting Date')}`, get(r, 'Notes')].filter(Boolean).join('\n'),
    });
  }
  return tasks;
}

export async function checkUsgSheet() {
  const url = process.env.USG_SHEET_CSV, name = process.env.USG_SHEET_NAME;
  if (!url || !name) return 'skipped (USG_SHEET_CSV / USG_SHEET_NAME not set)';
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.includes('text/csv')) throw new Error(`USG sheet not readable (HTTP ${res.status}, ${type}). Still shared "anyone with the link"?`);
  const tasks = myTasks(parseCsv(await res.text()), name);

  const now = new Date().toISOString();
  const firstRun = !db.prepare("SELECT 1 FROM assignments WHERE uid LIKE 'sheet:%'").get(); // save silently, no ping storm
  const getOld = db.prepare('SELECT due, hash FROM assignments WHERE uid = ?');
  const upsert = db.prepare(`
    INSERT INTO assignments (uid, title, kind, course, course_full, due, description, hash, first_seen, updated_at, done)
    VALUES (?, ?, ?, 'USG', 'USG task sheet', ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET title = excluded.title, kind = excluded.kind, due = excluded.due,
      description = excluded.description, hash = excluded.hash, updated_at = excluded.updated_at,
      done = max(done, excluded.done)`); // sheet "Done" finishes it; your /finished is never undone

  const changes = [];
  const live = new Set();
  // shortcut: rows without a readable deadline aren't saved (due is required); they're counted in the result instead
  for (const t of tasks.filter((t) => t.due)) {
    live.add(t.uid);
    const hash = createHash('sha1').update([t.title, t.due, t.notes].join('|')).digest('hex');
    const old = getOld.get(t.uid);
    if (old?.hash === hash) continue;
    const done = t.status.toLowerCase() === 'done' ? 1 : 0;
    upsert.run(t.uid, t.title, t.type, t.due, t.notes, hash, now, now, done);
    if (!firstRun && !done && t.due > now && old?.due !== t.due) changes.push({ ...t, was: old?.due });
  }
  // Rows removed from the sheet or reassigned: finish them
  for (const { uid } of db.prepare("SELECT uid FROM assignments WHERE uid LIKE 'sheet:%' AND done = 0").all()) {
    if (!live.has(uid)) db.prepare('UPDATE assignments SET done = 1 WHERE uid = ?').run(uid);
  }

  // Events you're on (not done) -> WhatsApp keywords, so the digest/alerts know they concern you
  db.prepare("DELETE FROM keywords WHERE source = 'usg-sheet'").run();
  const addWord = db.prepare("INSERT OR IGNORE INTO keywords (word, source) VALUES (?, 'usg-sheet')");
  for (const t of tasks) if (t.status.toLowerCase() !== 'done' && t.event) addWord.run(t.event);

  if (changes.length) {
    await alert('whatsapp', 'usg-sheet', `📋 **USG sheet: ${changes.length} new/changed**\n` + changes.map((c) =>
      `${c.was ? '🔄' : '🆕'} **${c.title}**: due ${fmt(c.due)}${c.was ? ` (was ${fmt(c.was)})` : ''}`).join('\n'), true);
  }
  const undated = tasks.filter((t) => !t.due && t.status.toLowerCase() !== 'done').length;
  return `${tasks.length} yours, ${changes.length} new/changed${undated ? `, ${undated} open without a deadline (skipped)` : ''}`;
}

// Test: node --env-file=.env usgsheet.js   (parser checks, then a real sync)
if (import.meta.main) {
  const assert = (await import('node:assert')).strict;
  const csv = ',,\nEvent,Task Type,Task,Assigned To,Deadline,Priority,Posting Date,Notes\r\n' +
    '"Gala ""Night""",Flyer,,"Ana, Brandon C",12/3/26,Not Started,12/5/26,"line1\nline2"\n' +
    'Mixer,Flyer,,Brandon Chen,12/4/26,Done,,\n' +
    'Spirit Week,Flyer,,Brandon C,---,Not Started,,\n';
  const rows = parseCsv(csv);
  assert.equal(rows[2][0], 'Gala "Night"');
  assert.equal(rows[2][7], 'line1\nline2');
  const mine = myTasks(rows, 'Brandon C');
  assert.equal(mine.length, 2); // "Brandon Chen" isn't you
  assert.equal(mine[0].title, 'Gala "Night": Flyer');
  assert.equal(new Date(mine[0].due).getDate(), 3);
  assert.equal(mine[1].due, null); // "---" deadline
  console.log('usgsheet ok;', await checkUsgSheet());
}
