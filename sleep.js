// Sleep log for the website: hours slept per night, stored on the day you woke up.
import { db } from './db.js';
import { dayKey, rangeStart } from './habits.js';
import { dayOf } from './spending.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS sleep (
    day   TEXT PRIMARY KEY,  -- local date 'YYYY-MM-DD' you woke up
    hours REAL NOT NULL
  );
`);

// Logging a day again replaces it (a fix, not a second nap)
export function logSleep({ hours, date }) {
  const day = dayOf(date);
  db.prepare('INSERT INTO sleep (day, hours) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET hours = excluded.hours').run(day, hours);
  return `😴 ${hours}h on ${day.slice(5).replace('-', '/')}.`;
}

// range: week = last 7 days, month = this month, year = last 52 weeks. days: { 'YYYY-MM-DD': hours }
export function sleepData(range = 'week', now = new Date()) {
  const rows = db.prepare('SELECT day, hours FROM sleep WHERE day >= ? AND day <= ?').all(rangeStart(range, now), dayKey(now));
  return { range, days: Object.fromEntries(rows.map((r) => [r.day, r.hours])) };
}
