// /spend add|list|edit|delete|undo and /spending view: log purchases, see totals with the same heatmaps as /habit.
// Money is stored in cents so totals never pick up float rounding errors.
import { db } from './db.js';
import { parseWhen } from './add.js';
import { dayKey, monthGrid, rangeStart, weekGrid, yearGrid } from './habits.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS spending (
    id         INTEGER PRIMARY KEY,
    item       TEXT NOT NULL,
    cents      INTEGER NOT NULL,
    type       TEXT NOT NULL,
    need       INTEGER NOT NULL,             -- 1 = need, 0 = want
    day        TEXT NOT NULL,                -- local date 'YYYY-MM-DD'
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);

export const SPEND_TYPES = {
  grocery: '🛒', dining: '🍔', transport: '🚗', rent: '🏠', utility: '💡', subscription: '🔁',
  tech: '💻', school: '📚', health: '💊', clothing: '👕', entertainment: '🎮', personal: '🧴',
  gift: '🎁', travel: '✈️', other: '📦',
};
const $ = (cents) => `$${(cents / 100).toFixed(2)}`;

export const dayOf = (date) => {
  const when = date ? parseWhen(date, '12pm') : new Date();
  // '11/28' = the past one. Compare days, not times: today at noon is still today before noon.
  if (dayKey(when) > dayKey(new Date())) when.setFullYear(when.getFullYear() - 1);
  return dayKey(when);
};
const line = (r) => `${r.day.slice(5).replace('-', '/')} ${SPEND_TYPES[r.type] ?? '📦'} ${r.item} ${$(r.cents)} · ${r.need ? 'need' : 'want'}`;
const entry = (id) => db.prepare('SELECT * FROM spending WHERE id = ?').get(Number(id)) ??
  (() => { throw new Error('No such purchase. Pick one from the list as you type.'); })();

// Autocomplete for edit/delete: newest first, value = row id
export const spendChoices = (q = '') =>
  db.prepare('SELECT * FROM spending WHERE item LIKE ? ORDER BY day DESC, id DESC LIMIT 25').all(`%${q}%`)
    .map((r) => ({ name: line(r).slice(0, 100), value: String(r.id) }));

export function addSpend({ item, price, type, need, date }) {
  const cents = Math.round(price * 100);
  if (!(cents > 0)) return '⚠️ Price must be more than $0.';
  const day = dayOf(date);
  db.prepare('INSERT INTO spending (item, cents, type, need, day) VALUES (?, ?, ?, ?, ?)')
    .run(item.trim(), cents, type, need === 'need' ? 1 : 0, day);
  const today = db.prepare('SELECT SUM(cents) s FROM spending WHERE day = ?').get(dayKey(new Date())).s ?? 0;
  return `${SPEND_TYPES[type] ?? '📦'} **${item}** ${$(cents)} · ${type} · ${need}${day === dayKey(new Date()) ? '' : ` on ${day}`}\nToday so far: ${$(today)}`;
}

export function undoSpend() {
  const last = db.prepare('SELECT * FROM spending ORDER BY id DESC LIMIT 1').get();
  if (!last) return 'Nothing to undo.';
  db.prepare('DELETE FROM spending WHERE id = ?').run(last.id);
  return `↩️ Removed **${last.item}** ${$(last.cents)} (${last.day}).`;
}

export function editSpend(id, { item, price, type, need, date }) {
  const r = entry(id);
  const cents = price != null ? Math.round(price * 100) : r.cents;
  if (!(cents > 0)) return '⚠️ Price must be more than $0.';
  db.prepare('UPDATE spending SET item = ?, cents = ?, type = ?, need = ?, day = ? WHERE id = ?')
    .run(item?.trim() || r.item, cents, type ?? r.type, need ? (need === 'need' ? 1 : 0) : r.need, date ? dayOf(date) : r.day, r.id);
  return `✏️ Updated: ${line(entry(r.id))}`;
}

export function deleteSpend(id) {
  const r = entry(id);
  db.prepare('DELETE FROM spending WHERE id = ?').run(r.id);
  return `🗑️ Deleted: ${line(r)}`;
}

// Every purchase in the range, oldest first
export function listSpending(range = 'month', now = new Date()) {
  const { rows, label } = inRange(range, now);
  if (!rows.length) return `💸 **${label}**: nothing logged.`;
  return `💸 **${label}**: ${rows.length} purchases, ${$(rows.reduce((a, r) => a + r.cents, 0))}\n` + rows.map(line).join('\n');
}

function inRange(range, now) {
  const rows = db.prepare('SELECT * FROM spending WHERE day >= ? AND day <= ? ORDER BY day, id').all(rangeStart(range, now), dayKey(now));
  const label = { day: 'Today', week: 'Last 7 days', month: now.toLocaleDateString('en-US', { month: 'long' }), year: 'Last 52 weeks' }[range];
  return { rows, label };
}

// range: day = today's items, week = last 7 days, month = this month, year = last 52 weeks
export function spendingView(range = 'month', now = new Date()) {
  const { rows, label } = inRange(range, now);
  const sum = (list) => list.reduce((a, r) => a + r.cents, 0);
  if (!rows.length) return `💸 **${label}**: $0.00`;
  const head = `💸 **${label}**: ${$(sum(rows))} · need ${$(sum(rows.filter((r) => r.need)))} · want ${$(sum(rows.filter((r) => !r.need)))}`;
  if (range === 'day') return head + '\n' + rows.map((r) => `${SPEND_TYPES[r.type] ?? '📦'} ${r.item} ${$(r.cents)} · ${r.need ? 'need' : 'want'}`).join('\n');

  const perDay = {};
  for (const r of rows) perDay[r.day] = (perDay[r.day] ?? 0) + r.cents;
  const full = Math.max(...Object.values(perDay)); // biggest day in the range = darkest shade
  const grid = { week: weekGrid, month: monthGrid }[range]?.(perDay, full, now) ?? yearGrid(perDay, full, 52, now);
  const perType = {};
  for (const r of rows) perType[r.type] = (perType[r.type] ?? 0) + r.cents;
  const types = Object.entries(perType).sort((a, b) => b[1] - a[1]).map(([t, c]) => `${SPEND_TYPES[t] ?? '📦'} ${t} ${$(c)}`).join(' · ');
  return `${head}\n${grid}\n${types}\nDarkest = your biggest day (${$(full)}).`;
}

// For the website: totals and rows in cents, the page formats them. Purchases newest first.
export function spendingData(range = 'month', now = new Date()) {
  const { rows, label } = inRange(range, now);
  const sum = (list) => list.reduce((a, r) => a + r.cents, 0);
  const perType = {};
  const perDay = {};
  for (const r of rows) {
    perType[r.type] = (perType[r.type] ?? 0) + r.cents;
    perDay[r.day] = (perDay[r.day] ?? 0) + r.cents;
  }
  return {
    range, label, total: sum(rows), need: sum(rows.filter((r) => r.need)), want: sum(rows.filter((r) => !r.need)), perType, perDay,
    purchases: rows.reverse().map((r) => ({ id: r.id, item: r.item, cents: r.cents, type: r.type, need: !!r.need, day: r.day })),
    types: SPEND_TYPES,
  };
}

// Self-check: node --env-file=.env spending.js (adds test rows, checks views, then deletes them)
if (import.meta.main) {
  const assert = (await import('node:assert')).strict;
  const tag = `__test_${Date.now()}`;
  const now = new Date();
  assert.equal(dayOf(`${now.getMonth() + 1}/${now.getDate()}`), dayKey(now)); // today stays today, any time of day
  try {
    assert.match(addSpend({ item: tag, price: 0.1 + 0.2, type: 'grocery', need: 'need' }), /\$0\.30/); // cents, no float drift
    addSpend({ item: tag, price: 12.5, type: 'tech', need: 'want' });
    assert.match(addSpend({ item: tag, price: 0, type: 'tech', need: 'want' }), /more than/);
    assert.match(spendingView('day'), new RegExp(tag));
    const s = spendingData('day');
    assert.equal(s.purchases.filter((p) => p.item === tag).length, 2);
    assert.equal(s.total, s.need + s.want);
    assert.equal(typeof s.purchases[0].need, 'boolean');
    assert.equal(s.types.grocery, '🛒');
    for (const r of ['week', 'month', 'year']) assert.match(spendingView(r), /█/); // the biggest day is always darkest
    assert.match(spendingView('month'), /Su Mo Tu We Th Fr Sa\n/);
    console.log(spendingView('week'));
    const [pick] = spendChoices(tag);
    assert.match(editSpend(pick.value, { price: 20, need: 'need' }), /\$20\.00 · need/);
    assert.match(listSpending('month'), /\$20\.00 · need/);
    assert.match(deleteSpend(pick.value), /Deleted/);
    assert.throws(() => deleteSpend(pick.value), /No such purchase/);
    assert.match(undoSpend(), /\$0\.30/);
  } finally {
    db.prepare('DELETE FROM spending WHERE item = ?').run(tag);
  }
  console.log('spending ok');
}
