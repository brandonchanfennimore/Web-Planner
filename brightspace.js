// Reads the Brightspace calendar feed, saves every item to the database,
// and posts to Discord only when something is new or changed.
import ical from 'node-ical';
import { createHash } from 'node:crypto';
import { db } from './db.js';
import { alert } from './notify.js';

const UPCOMING = 15;

// '2026 FA [1] GERMN 24100 04 [7881] German Fairy Tales ...' -> 'GERMN 24100'
export function courseCode(location = '') {
  const m = location.match(/\b([A-Z]{3,5}) ?(\d{3,5})\b/);
  return m ? `${m[1]} ${m[2]}` : location;
}

// 'Assignment 3: Reflection - Due' -> ['Assignment 3: Reflection', 'Due']
export function splitSummary(summary = '') {
  const m = summary.match(/^(.*) - ([^-]+)$/);
  return m ? [m[1], m[2]] : [summary, null];
}

export const fmt = (iso) =>
  new Date(iso).toLocaleString('en-US', {
    timeZone: process.env.TZ || 'America/New_York',
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });

export async function checkBrightspace() {
  const data = await ical.async.fromURL(process.env.BRIGHTSPACE_ICAL);
  const now = new Date().toISOString();
  // First run: save silently, otherwise you'd get 200 "new" alerts at once
  const firstRun = db.prepare('SELECT COUNT(*) AS n FROM assignments').get().n === 0;

  const getOld = db.prepare('SELECT hash, due FROM assignments WHERE uid = ?');
  const upsert = db.prepare(`
    INSERT INTO assignments (uid, title, kind, course, course_full, due, description, hash, first_seen, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      title = excluded.title, kind = excluded.kind, course = excluded.course,
      course_full = excluded.course_full, due = excluded.due, description = excluded.description,
      hash = excluded.hash, updated_at = excluded.updated_at`);

  const changes = [];
  for (const e of Object.values(data)) {
    if (e.type !== 'VEVENT') continue;
    const [title, kind] = splitSummary(e.summary);
    const due = e.start.toISOString();
    const course = courseCode(e.location);
    // Fingerprint ignores the description, so typo fixes in instructions don't ping you
    const hash = createHash('sha1').update([title, kind, e.location, due].join('|')).digest('hex');
    const old = getOld.get(e.uid);
    if (old?.hash === hash) continue;

    upsert.run(e.uid, title, kind, course, e.location ?? '', due, String(e.description ?? ''), hash, now, now);
    if (!firstRun && kind !== 'Available' && due > now) changes.push({ title, course, due, was: old?.due });
  }

  if (!firstRun && changes.length === 0) return 0;

  const lines = changes.map((c) =>
    !c.was ? `🆕 **${c.title}** (${c.course}): due ${fmt(c.due)}`
    : c.was !== c.due ? `🔄 **${c.title}** (${c.course}): now due ${fmt(c.due)} (was ${fmt(c.was)})`
    : `✏️ **${c.title}** (${c.course}): updated, due ${fmt(c.due)}`);

  const upcoming = db.prepare(`
    SELECT title, course, due FROM assignments
    WHERE due > ? AND done = 0 AND (kind IS NULL OR kind != 'Available')
    ORDER BY due LIMIT ?`).all(now, UPCOMING);
  const list = upcoming.map((a) => `• ${fmt(a.due)}: **${a.title}** (${a.course})`).join('\n') || 'Nothing coming up 🎉';

  const header = firstRun ? '📚 **Brightspace connected.**' : `📚 **Brightspace: ${changes.length} new/changed**\n${lines.join('\n')}`;
  await alert('brightspace', firstRun ? 'initial' : 'changes', `${header}\n\n**Coming up**\n${list}`, !firstRun);
  return changes.length;
}

// ---------- Announcements ----------
// The calendar feed has no announcements, so read each course's Announcements RSS feed instead
// (course home > Announcements widget menu > RSS). BRIGHTSPACE_NEWS = those URLs, separated by spaces or commas.
const decode = (s = '') => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi, (m, e) =>
    ({ lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[e.toLowerCase()]
    ?? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))))
  .replace(/&amp;/g, '&');
// HTML -> readable text: line breaks kept, tags dropped
export const plain = (html = '') => decode(html
  .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<[^>]+>/g, ''))
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();

// ponytail: regex RSS reader, fine for Brightspace's flat feed; swap for an XML parser if feeds get exotic
export function rssItems(xml) {
  const tagOf = (block, name) => decode(block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'))?.[1] ?? '').trim();
  const channel = tagOf(xml.split(/<item[\s>]/i)[0], 'title');
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(([b]) => {
    const date = new Date(tagOf(b, 'pubDate'));
    return {
      id: tagOf(b, 'guid') || tagOf(b, 'link') || tagOf(b, 'title'), channel,
      title: tagOf(b, 'title'), link: tagOf(b, 'link'), body: plain(tagOf(b, 'description')),
      posted: Number.isNaN(date.getTime()) ? null : date.toISOString(),
    };
  });
}

export async function checkAnnouncements() {
  const urls = (process.env.BRIGHTSPACE_NEWS ?? '').split(/[\s,]+/).filter(Boolean);
  const getOld = db.prepare('SELECT 1 FROM announcements WHERE id = ?');
  const seen = db.prepare('SELECT 1 FROM announcements WHERE feed = ? LIMIT 1');
  const save = db.prepare('INSERT INTO announcements (id, feed, course, title, link, posted, body) VALUES (?, ?, ?, ?, ?, ?, ?)');
  let posted = 0;
  for (const [n, url] of urls.entries()) {
    const res = await fetch(url);
    // never put the URL in the error: it carries your login token
    if (!res.ok) throw new Error(`announcement feed ${n + 1} returned ${res.status}`);
    const feed = createHash('sha1').update(url).digest('hex').slice(0, 12);
    const firstRun = !seen.get(feed); // first read of a feed: save its old posts silently
    for (const a of rssItems(await res.text()).reverse()) { // oldest first, so Discord reads in order
      if (!a.id || getOld.get(a.id)) continue;
      const course = courseCode(a.channel);
      save.run(a.id, feed, course, a.title, a.link, a.posted, a.body);
      if (firstRun) continue;
      const body = a.body.length > 1500 ? `${a.body.slice(0, 1500)}…` : a.body;
      await alert('brightspace', 'announcement',
        `📣 **${course}: ${a.title}**${a.posted ? ` (${fmt(a.posted)})` : ''}\n${body}${a.link ? `\n<${a.link}>` : ''}`, true);
      posted++;
    }
  }
  return posted;
}

// Brightspace has no item type, so guess from the title. Whole words only ("Examples" isn't an exam).
export function tag(title) {
  if (/\b(exams?|examination|midterm|test)\b/i.test(title)) return '📝 EXAM ';
  if (/\b(project|presentation|paper)\b/i.test(title)) return '🛠️ PROJECT ';
  if (/\bquiz(zes)?\b/i.test(title)) return '❓ QUIZ ';
  return '';
}

// Due today + next 2 weeks, as Discord text. Also used by the USG morning brief.
// usg: only tasks you /task add or /assignments add with course USG (for the #usg brief); otherwise everything but those.
export function dueText(now = new Date(), { usg = false } = {}) {
  const midnight = new Date(now).setHours(0, 0, 0, 0); // local midnight (TZ from .env)
  const day = 24 * 60 * 60 * 1000;
  const iso = (ms) => new Date(ms).toISOString();
  const between = db.prepare(`
    SELECT title, kind, course, due FROM assignments
    WHERE due >= ? AND due < ? AND done = 0 AND (kind IS NULL OR kind != 'Available')
      AND (upper(coalesce(course, '')) = 'USG') = ?
    ORDER BY due LIMIT 25`);
  const line = (a) => `• ${tag(`${a.title} ${a.kind ?? ''}`)}${fmt(a.due)}: **${a.title}** (${a.course})`;
  const today = between.all(iso(midnight), iso(midnight + day), usg ? 1 : 0);
  const later = between.all(iso(midnight + day), iso(midnight + 15 * day), usg ? 1 : 0);
  return `**Due today**\n${today.map(line).join('\n') || 'Nothing due today 🎉'}\n\n` +
    `**Next 2 weeks**\n${later.map(line).join('\n') || 'Nothing scheduled.'}`;
}

// /calendar: every unfinished task due today / in the next 7 days / next 30 days, grouped by day.
// scope (from the channel): 'school' = coursework only, 'whatsapp' = USG tasks only, 'all' = everything + /event items.
export function calendarText(range = 'week', scope = 'all', now = new Date()) {
  const days = { day: 1, week: 7, month: 30 }[range];
  const start = new Date(now).setHours(0, 0, 0, 0); // local midnight (TZ from .env)
  const end = start + days * 24 * 60 * 60 * 1000;
  const rows = db.prepare(`
    SELECT title, kind, course, due FROM assignments
    WHERE due >= ? AND due < ? AND done = 0 AND (kind IS NULL OR kind != 'Available')
    ORDER BY due`).all(new Date(start).toISOString(), new Date(end).toISOString())
    .filter((a) => scope === 'all' || (a.course?.toUpperCase() === 'USG') === (scope === 'whatsapp'));
  if (scope === 'all') {
    const events = db.prepare('SELECT title, location, start AS due FROM events WHERE start >= ? AND start < ?')
      .all(new Date(start).toISOString(), new Date(end).toISOString()).map((e) => ({ ...e, event: true }));
    rows.push(...events);
    rows.sort((a, b) => a.due.localeCompare(b.due));
  }

  const dayName = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: process.env.TZ || 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' });
  const header = `🗓️ **${{ day: 'Today', week: 'Next 7 days', month: 'Next 30 days' }[range]}${{ school: ', coursework', whatsapp: ', USG' }[scope] ?? ''}** ` +
    `(${dayName(new Date(start).toISOString())}${days > 1 ? ` – ${dayName(new Date(end - 1).toISOString())}` : ''})`;
  const grid = days > 1 && setting('visualize') === 'on' ? gridText(rows, start, end) + '\n' : '';
  return header + '\n' + grid + (groupByDay(rows) || 'Nothing due 🎉');
}

// /visualize on|off, stored so it survives restarts
export const setting = (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
export const setSetting = (key, value) =>
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);

// Month-style grid (Mon–Sun) in a code block, one mark per day: the most important thing due.
// Days outside [start, end) are blank (start is always today, so the first filled day = today).
const MARKS = [['📝', '▲'], ['🛠️', '●'], ['❓', '?']]; // exam, project, quiz (from tag())
const LEGEND = '• assignment  ▲ exam  ● project  ? quiz  ◆ event';
export function gridText(rows, start, end) {
  const rank = (a) => (a.event ? 1 : (MARKS.findIndex(([e]) => tag(`${a.title} ${a.kind ?? ''}`).startsWith(e)) + 1) * 2 || 0);
  const mark = {}; // dateString -> best marker
  for (const a of rows) {
    const k = new Date(a.due).toDateString();
    const r = rank(a);
    const m = a.event ? '◆' : r ? MARKS[r / 2 - 1][1] : '•';
    if (!(k in mark) || r > mark[k].r) mark[k] = { r, m };
  }
  const d = new Date(start);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // back to Monday
  const label = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  let out = `${label(start)} – ${label(end - 1)}\n Mo  Tu  We  Th  Fr  Sa  Su\n`;
  while (d.getTime() < end) {
    for (let i = 0; i < 7; i++, d.setDate(d.getDate() + 1)) {
      const inRange = d.getTime() >= start && d.getTime() < end;
      const n = String(d.getDate()).padStart(2);
      out += (inRange ? n + (mark[d.toDateString()]?.m ?? ' ') : '   ') + ' ';
    }
    out = out.trimEnd() + '\n';
  }
  return '```\n' + out + LEGEND + '\n```';
}

// Tasks grouped under day headings (rows need title, kind, course, due; events: event, title, location, due).
// Used by /calendar and /course.
export function groupByDay(rows) {
  const opt = { timeZone: process.env.TZ || 'America/New_York' };
  const dayName = (iso) => new Date(iso).toLocaleDateString('en-US', { ...opt, weekday: 'short', month: 'short', day: 'numeric' });
  const time = (iso) => new Date(iso).toLocaleTimeString('en-US', { ...opt, hour: 'numeric', minute: '2-digit' });
  return [...Map.groupBy(rows, (a) => dayName(a.due))]
    .map(([d, list]) => `\n**${d}**\n` + list.map((a) => a.event
      ? `• ${time(a.due)} 📅 **${a.title}**${a.location ? ` @ ${a.location}` : ''}`
      : `• ${time(a.due)} ${tag(`${a.title} ${a.kind ?? ''}`)}**${a.title}** (${a.course})`).join('\n'))
    .join('\n');
}

// Test: npm run check:brightspace
if (import.meta.main) {
  const assert = (await import('node:assert')).strict;
  assert.equal(courseCode('2026 FA [1] GERMN 24100 04 [7881] German Fairy Tales [Lecture]'), 'GERMN 24100');
  assert.equal(courseCode("SU'26 MATH 160-02 [Hunter College]"), 'MATH 160');
  assert.equal(courseCode('Assembly Hall (118 HN) (Spring 2026 CSCI 12700: Intro)'), 'CSCI 12700');
  assert.equal(courseCode('Getting Started in Brightspace'), 'Getting Started in Brightspace');
  assert.deepEqual(splitSummary('Quiz 1 - Part A - Availability Ends'), ['Quiz 1 - Part A', 'Availability Ends']);
  assert.deepEqual(splitSummary('Office hours'), ['Office hours', null]);
  for (const t of ['Midterm', 'Final Exam', '1st Exam', 'MIDTERM EXAMINATION – CINDERELLA']) assert.equal(tag(t), '📝 EXAM ', t);
  for (const t of ['Term Paper', 'mid term paper', 'Group Presentation Slides']) assert.equal(tag(t), '🛠️ PROJECT ', t);
  for (const t of ['Quiz 0', 'Q7:  Complete Quiz 7']) assert.equal(tag(t), '❓ QUIZ ', t);
  for (const t of ['4.1 – Definition and Examples', 'Quizlet (Chapter 6)', 'Assignment 3']) assert.equal(tag(t), '', t);

  const rss = `<rss><channel><title>2026 FA CSCI 23500 01 [1234] Software Analysis</title>
    <item><title>Exam moved &amp; room change</title><link>https://x/d2l/le/news/1</link><guid>n1</guid>
    <pubDate>Mon, 07 Dec 2026 15:00:00 GMT</pubDate><description>&lt;p&gt;Exam is &lt;b&gt;Thursday&lt;/b&gt;.&lt;/p&gt;&lt;p&gt;Room 118&amp;nbsp;HN&lt;/p&gt;</description></item>
    <item><title><![CDATA[Office hours]]></title><guid>n2</guid><pubDate>junk</pubDate></item></channel></rss>`;
  const [a1, a2] = rssItems(rss);
  assert.equal(courseCode(a1.channel), 'CSCI 23500');
  assert.deepEqual([a1.id, a1.title, a1.posted, a1.body], ['n1', 'Exam moved & room change', '2026-12-07T15:00:00.000Z', 'Exam is Thursday.\nRoom 118 HN']);
  assert.deepEqual([a2.title, a2.posted, a2.body], ['Office hours', null, '']);
  if (process.env.BRIGHTSPACE_NEWS) console.log('announcements posted:', await checkAnnouncements());
  console.log('changes posted:', await checkBrightspace());
}
