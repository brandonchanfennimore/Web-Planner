// /habit: daily habits you tally, with a GitHub-style heatmap.
// A habit has a daily goal (1 = simple check-off). Each day stores a count.
import { db } from './db.js';
import { parseWhen } from './add.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS habits (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    goal       INTEGER NOT NULL DEFAULT 1,  -- daily target; the heatmap is full at this count
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS habit_logs (
    habit_id INTEGER NOT NULL,
    day      TEXT NOT NULL,                 -- local date 'YYYY-MM-DD' (TZ from .env)
    count    INTEGER NOT NULL,
    PRIMARY KEY (habit_id, day)
  );
`);

const DAY = 24 * 60 * 60 * 1000;
const dayKey = (d) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD, local
const find = (name) => db.prepare('SELECT * FROM habits WHERE name = ?').get(name);
const need = (name) => find(name) ?? (() => { throw new Error(`No habit called "${name}". See /habit list.`); })();
const counts = (id) => Object.fromEntries(db.prepare('SELECT day, count FROM habit_logs WHERE habit_id = ?').all(id).map((r) => [r.day, r.count]));

export const habitNames = (q = '') =>
  db.prepare('SELECT name FROM habits WHERE name LIKE ? ORDER BY name LIMIT 25').all(`%${q}%`).map((r) => r.name);

export function addHabit({ name, goal = 1 }) {
  if (find(name)) return `⚠️ You already have **${name}**.`;
  db.prepare('INSERT INTO habits (name, goal) VALUES (?, ?)').run(name.trim(), Math.max(1, goal));
  return `✅ New habit **${name}**${goal > 1 ? ` (goal ${goal}/day)` : ''}. Track it with \`/habit log\`.`;
}

export function editHabit(name, { name: newName, goal }) {
  const h = need(name);
  if (newName && newName !== h.name && find(newName)) return `⚠️ You already have **${newName}**.`;
  db.prepare('UPDATE habits SET name = ?, goal = ? WHERE id = ?').run(newName?.trim() || h.name, goal ? Math.max(1, goal) : h.goal, h.id);
  return `✏️ Updated **${newName || h.name}**${goal ? ` (goal ${goal}/day)` : ''}.`;
}

export function deleteHabit(name) {
  const h = need(name);
  db.prepare('DELETE FROM habit_logs WHERE habit_id = ?').run(h.id);
  db.prepare('DELETE FROM habits WHERE id = ?').run(h.id);
  return `🗑️ Deleted **${h.name}** and its history.`;
}

// amount can be negative to fix a mistake. date: '12/4' etc. (default today)
export function logHabit(name, { amount = 1, date } = {}) {
  const h = need(name);
  const when = date ? parseWhen(date, '12pm') : new Date();
  if (when > new Date()) when.setFullYear(when.getFullYear() - 1); // '11/28' = the past one, not next year's
  const day = dayKey(when);
  const n = Math.max(0, (counts(h.id)[day] ?? 0) + amount);
  db.prepare(`INSERT INTO habit_logs (habit_id, day, count) VALUES (?, ?, ?)
    ON CONFLICT(habit_id, day) DO UPDATE SET count = excluded.count`).run(h.id, day, n);
  const done = n >= h.goal ? ' ✅' : '';
  return `${amount < 0 ? '↩️' : '➕'} **${h.name}**: ${n}${h.goal > 1 ? `/${h.goal}` : ''} on ${day === dayKey(new Date()) ? 'today' : day}${done} · 🔥 ${streak(h)} day streak`;
}

// Days in a row (ending today, or yesterday if today isn't done yet) that met the goal.
export function streak(h, now = new Date()) {
  const c = counts(h.id);
  const met = (d) => (c[dayKey(d)] ?? 0) >= h.goal;
  const d = new Date(now);
  if (!met(d)) d.setTime(d.getTime() - DAY);
  let n = 0;
  while (met(d)) { n++; d.setTime(d.getTime() - DAY); }
  return n;
}

// GitHub-style: columns = weeks, rows = Sun..Sat, shade = share of the daily goal.
const SHADES = ['·', '░', '▒', '▓', '█'];
export function heatmap(h, weeks = 26, now = new Date()) {
  const c = counts(h.id);
  const today = new Date(now); today.setHours(12, 0, 0, 0); // noon: safe from DST edges
  const first = new Date(today.getTime() - (today.getDay() + (weeks - 1) * 7) * DAY); // Sunday, `weeks` columns back
  const rows = Array.from({ length: 7 }, () => '');
  let months = '';
  for (let w = 0; w < weeks; w++) {
    const sunday = new Date(first.getTime() + w * 7 * DAY);
    const label = sunday.toLocaleDateString('en-US', { month: 'short' });
    if (sunday.getDate() <= 7 && months.length <= w) months = months.padEnd(w) + label; // month starts this week
    for (let r = 0; r < 7; r++) {
      const d = new Date(sunday.getTime() + r * DAY);
      const n = c[dayKey(d)] ?? 0;
      rows[r] += d > today ? ' ' : SHADES[n ? Math.min(4, Math.ceil((n / h.goal) * 4)) : 0];
    }
  }
  const names = ['   ', 'Mon', '   ', 'Wed', '   ', 'Fri', '   '];
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  return `📊 **${h.name}**${h.goal > 1 ? ` (goal ${h.goal}/day)` : ''} · 🔥 ${streak(h, now)} day streak · ${total} total\n` +
    '```\n' + `    ${months.slice(0, weeks)}\n` + rows.map((r, i) => `${names[i]} ${r}`).join('\n') +
    `\n    less ${SHADES.join('')} more\n` + '```';
}

export const viewHabit = (name, weeks = 26) => heatmap(need(name), weeks);

export function habitsList(now = new Date()) {
  const all = db.prepare('SELECT * FROM habits ORDER BY name').all();
  if (!all.length) return 'No habits yet. Add one with `/habit add`.';
  return '🌱 **Habits** (last 7 days, oldest → today)\n' + all.map((h) => {
    const c = counts(h.id);
    const week = Array.from({ length: 7 }, (_, i) => (c[dayKey(new Date(now.getTime() - (6 - i) * DAY))] ?? 0) >= h.goal ? '🟩' : '⬛').join('');
    const t = c[dayKey(now)] ?? 0;
    return `${week} **${h.name}**: today ${t}${h.goal > 1 ? `/${h.goal}` : ''} · 🔥 ${streak(h, now)}`;
  }).join('\n');
}

// Self-check: node --env-file=.env habits.js (uses a throwaway habit, then deletes it)
if (import.meta.main) {
  const assert = (await import('node:assert')).strict;
  const name = `__test_${Date.now()}`;
  addHabit({ name, goal: 2 });
  logHabit(name, { amount: 2 });                       // today: goal met
  logHabit(name, { amount: 1, date: dayKey(new Date(Date.now() - DAY)) }); // yesterday: 1/2, not met
  assert.equal(streak(find(name)), 1);
  logHabit(name, { amount: 1, date: dayKey(new Date(Date.now() - DAY)) });
  assert.equal(streak(find(name)), 2);
  const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
  logHabit(name, { amount: 1, date: md(new Date(Date.now() - 3 * DAY)) }); // no year: must land 3 days ago, not next year
  assert.equal(counts(find(name).id)[dayKey(new Date(Date.now() - 3 * DAY))], 1);
  logHabit(name, { amount: -5 });                       // can't go below 0
  assert.equal(counts(find(name).id)[dayKey(new Date())], 0);
  const map = heatmap(find(name), 26);
  console.log(map);
  assert.equal(map.split('\n').filter((l) => /^(   |Mon|Wed|Fri) [·░▒▓█ ]{26}$/.test(l)).length, 7);
  deleteHabit(name);
  assert.equal(find(name), undefined);
  console.log('habits ok');
}
