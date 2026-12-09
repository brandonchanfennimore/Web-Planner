// JSON API for the dashboard website (web/), running inside the bot process (index.js).
// Bound to 127.0.0.1: only Tailscale Funnel (and this PC) can reach it. Vercel forwards /api/* here.
// Every route but POST /api/login needs "Authorization: Bearer <token>" (token from /api/login, valid 30 days).
// Routes call the same functions as the slash commands; read routes return data, never Discord text.
import { createServer } from 'node:http';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { db } from './db.js';
import { abandonItem, addEvent, addTask, calendarRows, deleteItem, editItem, finishItem } from './add.js';
import { addHabit, habitsData, logHabit } from './habits.js';
import { addSpend, deleteSpend, editSpend, spendingData, SPEND_TYPES, undoSpend } from './spending.js';
import { logSleep, sleepData } from './sleep.js';
import { wa } from './whatsapp.js';
import { ask } from './ask.js';
import { creditsText } from './credits.js';
import { alert, sourceOf } from './notify.js';

const DAY = 24 * 60 * 60 * 1000;
const TOKEN_DAYS = 30;
const MAX_BODY = 64 * 1024;
const LOGIN_LIMIT = 10; // attempts per 10 minutes, all callers together (every request arrives via Vercel + Funnel, so IPs mean nothing)
const LOGIN_WINDOW = 10 * 60 * 1000;
const FEED_PAGE = 50;
const JOB_TTL = 10 * 60 * 1000; // finished /ask jobs are kept this long for the page to pick up

// ---------- auth ----------
const hmac = (text) => createHmac('sha256', process.env.WEB_PASSWORD).update(String(text)).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);

export const makeToken = (now = Date.now()) => `${now}.${hmac(now).toString('hex')}`;
export function checkToken(token = '', now = Date.now()) {
  const [ms, sig = ''] = String(token).split('.');
  const age = now - Number(ms);
  return /^\d+$/.test(ms) && age >= -60_000 && age < TOKEN_DAYS * DAY && same(Buffer.from(sig, 'hex'), hmac(ms));
}

let attempts = [];
function login({ password }) {
  const now = Date.now();
  attempts = attempts.filter((t) => now - t < LOGIN_WINDOW);
  if (attempts.length >= LOGIN_LIMIT) throw httpError(429, 'Too many tries. Wait 10 minutes.');
  attempts.push(now);
  // HMAC both sides so the compare is constant-time whatever the length typed
  if (typeof password !== 'string' || !same(hmac(`pw:${password}`), hmac(`pw:${process.env.WEB_PASSWORD}`))) throw httpError(401, 'Wrong password.');
  return { token: makeToken(now) };
}

// ---------- helpers ----------
function httpError(status, message) { return Object.assign(new Error(message), { status }); }
const oneOf = (value, allowed, name) => {
  if (!allowed.includes(value)) throw httpError(400, `${name} must be one of: ${allowed.join(', ')}`);
  return value;
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(httpError(413, 'Request too large.')); req.removeAllListeners('data'); req.resume(); return; }
      parts.push(c);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return;
      const text = Buffer.concat(parts).toString('utf8');
      if (!text) return resolve({});
      let body;
      try { body = JSON.parse(text); } catch { return reject(httpError(400, 'Body is not valid JSON.')); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reject(httpError(400, 'Body must be a JSON object.'));
      resolve(body);
    });
    req.on('error', reject);
  });
}

// Optional text field: trimmed, at most max chars. required: must be non-empty.
function text(body, name, { max = 200, required = false } = {}) {
  const v = body[name];
  if (v == null || v === '') {
    if (required) throw httpError(400, `${name} is required.`);
    return undefined;
  }
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw httpError(400, `${name} must be text, 1–${max} characters.`);
  return v.trim();
}
function int(v, name, min, max, fallback) {
  if (v == null || v === '') return fallback;
  if (!Number.isInteger(v) || v < min || v > max) throw httpError(400, `${name} must be a whole number from ${min} to ${max}.`);
  return v;
}

// Runs one of the slash-command functions. They return Discord text: '⚠️ …' means refused (400).
// What they throw is a user mistake (bad date, unknown item): 400 with their message. Real bugs stay 500.
function write(fn) {
  let message;
  try {
    message = fn();
  } catch (err) {
    if (err instanceof TypeError || err instanceof ReferenceError || String(err.code ?? '').startsWith('ERR_SQLITE')) throw err;
    throw httpError(400, err.message);
  }
  if (message.startsWith('⚠️')) throw httpError(400, message.replace(/^⚠️\s*/, ''));
  return { ok: true, message };
}

// ---------- /ask jobs: start, then the page polls (an answer takes 10–60 s; Vercel's proxy would time out) ----------
const ASK_CHANNELS = {
  usg: { scope: 'whatsapp', discord: () => process.env.DISCORD_CHANNEL_WHATSAPP },
  coursework: { scope: 'school', discord: () => process.env.DISCORD_CHANNEL_SCHOOL },
  everything: { scope: 'all', discord: () => process.env.DISCORD_CHANNEL_ID },
};
export const asker = { run: ask }; // swapped for a fake in the self-check
const jobs = new Map();

function startAsk(body) {
  const channel = oneOf(body.channel, Object.keys(ASK_CHANNELS), 'channel');
  const question = text(body, 'question', { max: 2000, required: true });
  const { scope, discord } = ASK_CHANNELS[channel];
  const id = randomUUID();
  const job = { status: 'running', channel, question };
  jobs.set(id, job);
  (async () => {
    try {
      // Same Discord channel id as /ask there, so follow-ups are shared with Discord
      const answer = await asker.run(question, scope, discord());
      // Saved to alerts (website feed) and posted to that Discord channel, no ping. Discord down: answer still shown.
      try { await alert(sourceOf(scope), 'ask', `❓ **${question}**\n${answer}`); } catch (err) { console.error('Website ask: Discord post failed:', err.message); }
      Object.assign(job, { status: 'done', answer });
    } catch (err) {
      console.error('Website ask failed:', err);
      Object.assign(job, { status: 'error', error: err.message });
    }
    setTimeout(() => jobs.delete(id), JOB_TTL).unref();
  })();
  return { job: id };
}

// ---------- routes: [method, path regex, handler({params, query, body})] ----------
const FEEDS = { usg: 'whatsapp', coursework: 'brightspace' };

const routes = [
  ['GET', /^\/api\/status$/, () => ({ whatsapp: wa.status })],
  ['GET', /^\/api\/calendar$/, ({ query }) => {
    const days = Math.min(90, Math.max(1, Math.round(Number(query.get('days') ?? 30)) || 30));
    return { items: calendarRows(days) };
  }],
  ['GET', /^\/api\/habits$/, ({ query }) => {
    const range = oneOf(query.get('range') ?? 'month', ['week', 'month', 'year'], 'range');
    return { range, habits: habitsData(range) };
  }],
  ['GET', /^\/api\/spending$/, ({ query }) => spendingData(oneOf(query.get('range') ?? 'month', ['day', 'week', 'month', 'year'], 'range'))],
  ['GET', /^\/api\/feed\/(?<channel>[^/]+)$/, ({ params, query }) => {
    const source = FEEDS[params.channel];
    if (!source) throw httpError(404, 'No such feed.');
    const before = Number(query.get('before')) || Number.MAX_SAFE_INTEGER;
    const rows = db.prepare('SELECT id, kind, text, created_at FROM alerts WHERE source = ? AND id < ? ORDER BY id DESC LIMIT ?')
      .all(source, before, FEED_PAGE + 1);
    return { items: rows.slice(0, FEED_PAGE).map((r) => ({ ...r })), more: rows.length > FEED_PAGE };
  }],

  // calendar items. ref = 't:<uid>' or 'e:<id>', URL-encoded
  ['POST', /^\/api\/items$/, ({ body }) => {
    const type = oneOf(body.type, ['assignment', 'exam', 'quiz', 'project', 'task', 'event'], 'type');
    const fields = {
      title: text(body, 'title', { required: true }), date: text(body, 'date', { max: 20, required: true }), time: text(body, 'time', { max: 20 }),
      notes: text(body, 'notes', { max: 1000 }),
    };
    return type === 'event'
      ? write(() => addEvent({ ...fields, location: text(body, 'location') }))
      : write(() => addTask(type, { ...fields, course: text(body, 'course', { max: 50 }) }));
  }],
  ['POST', /^\/api\/items\/(?<ref>[^/]+)\/done$/, ({ params }) => write(() => finishItem(params.ref))],
  ['POST', /^\/api\/items\/(?<ref>[^/]+)\/abandon$/, ({ params }) => write(() => abandonItem(params.ref))],
  ['DELETE', /^\/api\/items\/(?<ref>[^/]+)$/, ({ params }) => write(() => deleteItem(params.ref))],
  // edit: only the fields sent change (blank = keep)
  ['PATCH', /^\/api\/items\/(?<ref>[^/]+)$/, ({ params, body }) => write(() => editItem(params.ref, {
    title: text(body, 'title'), date: text(body, 'date', { max: 20 }), time: text(body, 'time', { max: 20 }),
    course: text(body, 'course', { max: 50 }), location: text(body, 'location'),
  }))],

  // habits
  ['POST', /^\/api\/habits$/, ({ body }) =>
    write(() => addHabit({ name: text(body, 'name', { max: 50, required: true }), goal: int(body.goal, 'goal', 1, 100, 1) }))],
  ['POST', /^\/api\/habits\/(?<name>[^/]+)\/log$/, ({ params, body }) =>
    write(() => logHabit(params.name, { amount: int(body.amount, 'amount', -100, 100, 1), date: text(body, 'date', { max: 20 }) }))],

  // spending. price in dollars (like /spend add); stored as cents
  ['POST', /^\/api\/spending$/, ({ body }) => write(() => addSpend(spendFields(body, true)))],
  ['PATCH', /^\/api\/spending\/(?<id>\d+)$/, ({ params, body }) => write(() => editSpend(params.id, spendFields(body, false)))],
  ['DELETE', /^\/api\/spending\/(?<id>\d+)$/, ({ params }) => write(() => deleteSpend(params.id))],
  ['POST', /^\/api\/spending\/undo$/, () => write(undoSpend)],

  // sleep: hours for the night before date (default today)
  ['GET', /^\/api\/sleep$/, ({ query }) => sleepData(oneOf(query.get('range') ?? 'week', ['week', 'month', 'year'], 'range'))],
  ['POST', /^\/api\/sleep$/, ({ body }) => {
    if (typeof body.hours !== 'number' || !(body.hours >= 0 && body.hours <= 24)) throw httpError(400, 'hours must be a number from 0 to 24.');
    return write(() => logSleep({ hours: body.hours, date: text(body, 'date', { max: 20 }) }));
  }],

  ['GET', /^\/api\/credits$/, async () => ({ text: await creditsText() })],
  ['POST', /^\/api\/ask$/, ({ body }) => startAsk(body)],
  ['GET', /^\/api\/ask\/(?<job>[^/]+)$/, ({ params }) => {
    const job = jobs.get(params.job);
    if (!job) throw httpError(404, 'No such question (answers are kept 10 minutes).');
    return job;
  }],
];

function spendFields(body, required) {
  const f = {
    item: text(body, 'item', { max: 100, required }),
    type: body.type == null && !required ? undefined : oneOf(body.type, Object.keys(SPEND_TYPES), 'type'),
    need: body.need == null && !required ? undefined : oneOf(body.need, ['need', 'want'], 'need'),
    date: text(body, 'date', { max: 20 }),
  };
  if (body.price != null || required) {
    if (typeof body.price !== 'number' || !Number.isFinite(body.price) || body.price < 0 || body.price > 100_000) {
      throw httpError(400, 'price must be a number from 0 to 100000.');
    }
    f.price = body.price;
  }
  return f;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const isLogin = req.method === 'POST' && url.pathname === '/api/login';
  if (!isLogin && !checkToken(req.headers.authorization?.replace(/^Bearer /, ''))) throw httpError(401, 'Log in first.');
  const body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : {};
  if (isLogin) return login(body);
  for (const [method, re, fn] of routes) {
    const m = url.pathname.match(re);
    if (!m || method !== req.method) continue;
    let params;
    try {
      params = Object.fromEntries(Object.entries(m.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]));
    } catch {
      throw httpError(400, 'Bad characters in the address.');
    }
    return await fn({ params, query: url.searchParams, body });
  }
  throw httpError(404, 'No such route.');
}

function send(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

// Never throws: a missing password or busy port logs why and resolves null, so the Discord bot keeps running.
export function startWebServer({ port = Number(process.env.WEB_PORT) || 8787, host = '127.0.0.1' } = {}) {
  if ((process.env.WEB_PASSWORD ?? '').length < 16) {
    console.error('Website API off: set WEB_PASSWORD in .env (16+ characters, long and random).');
    return Promise.resolve(null);
  }
  const server = createServer(async (req, res) => {
    try {
      send(res, 200, await handle(req, res));
    } catch (err) {
      if (!err.status || err.status >= 500) console.error('Website API error:', req.method, req.url, err);
      send(res, err.status ?? 500, { error: err.message });
    }
  });
  return new Promise((resolve) => {
    server.once('error', (err) => { console.error(`Website API off: ${err.message}`); resolve(null); });
    server.listen(port, host, () => {
      server.on('error', (err) => console.error('Website API error:', err.message));
      console.log(`Website API on http://${host}:${server.address().port}`);
      resolve(server);
    });
  });
}

// Self-check: npm run check:web (starts the server on a random port, test rows are cleaned up)
if (import.meta.main) {
  const assert = (await import('node:assert')).strict;
  process.env.WEB_PASSWORD ||= 'self-check-password-0123456789';
  const server = await startWebServer({ port: 0 });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, opts = {}) => fetch(base + path, { ...opts, headers: { 'content-type': 'application/json', ...opts.headers } });
  assert.equal((await call('/api/status')).status, 401);
  assert.equal((await call('/api/login', { method: 'POST', body: '{"password":"x"}' })).status, 401);
  const { token } = await (await call('/api/login', { method: 'POST', body: JSON.stringify({ password: process.env.WEB_PASSWORD }) })).json();
  const auth = { authorization: `Bearer ${token}` };
  assert.equal(checkToken(token), true);
  assert.equal(checkToken(makeToken(Date.now() - 31 * 864e5)), false);
  assert.equal(checkToken('123.abc'), false);
  assert.equal((await (await call('/api/status', { headers: auth })).json()).whatsapp, 'off');
  assert.equal(typeof (await (await call('/api/credits', { headers: auth })).json()).text, 'string');
  assert.ok(Array.isArray((await (await call('/api/calendar', { headers: auth })).json()).items));
  assert.ok(Array.isArray((await (await call('/api/habits?range=week', { headers: auth })).json()).habits));
  assert.equal(typeof (await (await call('/api/spending?range=year', { headers: auth })).json()).total, 'number');
  assert.ok(Array.isArray((await (await call('/api/feed/usg', { headers: auth })).json()).items));
  assert.equal((await call('/api/habits?range=nope', { headers: auth })).status, 400);
  assert.equal((await call('/api/feed/nope', { headers: auth })).status, 404);
  assert.equal((await call('/api/nope', { headers: auth })).status, 404);
  assert.equal((await call('/api/status', { method: 'POST', headers: auth, body: 'x'.repeat(70_000) })).status, 413);
  // non-object bodies and broken %-escapes are the caller's mistake: 400, not a logged 500
  for (const body of ['null', '[]', '"x"', '5']) assert.equal((await call('/api/login', { method: 'POST', body })).status, 400, body);
  assert.equal((await call('/api/items/%E0%A4%A/done', { method: 'POST', headers: auth, body: '{}' })).status, 400);
  // writes: validation, ⚠️ messages become 400, parseWhen errors keep their message
  const post = (path, body, method = 'POST') => call(path, { method, headers: auth, body: JSON.stringify(body) });
  const tag = '__test_web';
  try {
    assert.equal((await post('/api/spending', { item: tag, price: 0, type: 'grocery', need: 'need' })).status, 400);
    assert.equal((await post('/api/spending', { item: tag, price: 1, type: 'nope', need: 'need' })).status, 400);
    assert.equal((await post('/api/spending', { item: tag, price: 1, type: 'grocery', need: 'maybe' })).status, 400);
    assert.match((await (await post('/api/items', { type: 'task', title: tag, date: '13/45' })).json()).error, /date/i);
    assert.equal((await post('/api/items', { type: 'nope', title: tag, date: '12/4' })).status, 400);
    const added = await (await post('/api/spending', { item: tag, price: 2.5, type: 'grocery', need: 'want' })).json();
    assert.equal(added.ok, true);
    assert.match(added.message, /\$2\.50/);
    const id = db.prepare('SELECT id FROM spending WHERE item = ?').get(tag).id;
    assert.match((await (await post(`/api/spending/${id}`, { price: 3 }, 'PATCH')).json()).message, /\$3\.00/);
    assert.equal((await post(`/api/spending/${id}`, {}, 'DELETE')).status, 200);
    assert.equal((await post('/api/habits', { name: tag, goal: 0 })).status, 400);
    assert.equal((await (await post('/api/habits', { name: tag, goal: 2 })).json()).ok, true);
    assert.equal((await post('/api/habits', { name: tag })).status, 400); // duplicate: ⚠️ message
    assert.equal((await post(`/api/habits/${encodeURIComponent(tag)}/log`, { amount: 1.5 })).status, 400);
    assert.match((await (await post(`/api/habits/${encodeURIComponent(tag)}/log`, {})).json()).message, /1\/2/);
    const t = new Date(Date.now() + 864e5);
    assert.equal((await (await post('/api/items', { type: 'exam', title: tag, date: `${t.getMonth() + 1}/${t.getDate()}`, time: '3pm', course: 'ZZ 1' })).json()).ok, true);
    const ref = calendarRows(2).find((r) => r.title === tag).ref;
    assert.equal(calendarRows(2).find((r) => r.title === tag).type, 'exam');
    assert.equal((await post(`/api/items/${encodeURIComponent(ref)}/done`, {})).status, 200);
    assert.equal(calendarRows(2).find((r) => r.title === tag), undefined);
    assert.equal((await post(`/api/items/${encodeURIComponent(ref)}`, {}, 'DELETE')).status, 200);
    // sleep: a day in 2001 so real nights are never touched; logging twice replaces
    assert.equal((await post('/api/sleep', { hours: 25 })).status, 400);
    assert.equal((await post('/api/sleep', { hours: '7' })).status, 400);
    assert.equal((await post('/api/sleep', { hours: 7, date: '2001-01-02' })).status, 200);
    assert.equal((await post('/api/sleep', { hours: 6.5, date: '2001-01-02' })).status, 200);
    assert.equal(db.prepare("SELECT hours FROM sleep WHERE day = '2001-01-02'").get().hours, 6.5);
    assert.deepEqual(Object.keys((await (await call('/api/sleep?range=month', { headers: auth })).json()).days).filter((d) => d < '2002'), []);
  } finally {
    db.prepare("DELETE FROM sleep WHERE day = '2001-01-02'").run();
    db.prepare('DELETE FROM spending WHERE item = ?').run(tag);
    db.prepare('DELETE FROM assignments WHERE title = ?').run(tag);
    db.prepare('DELETE FROM habit_logs WHERE habit_id IN (SELECT id FROM habits WHERE name = ?)').run(tag);
    db.prepare('DELETE FROM habits WHERE name = ?').run(tag);
  }
  // ask jobs: fake answer, Discord post may fail without failing the job
  assert.equal((await post('/api/ask', { channel: 'nope', question: 'hi' })).status, 400);
  assert.equal((await post('/api/ask', { channel: 'usg', question: '' })).status, 400);
  assert.equal((await call('/api/ask/nope', { headers: auth })).status, 404);
  asker.run = async () => 'fake answer';
  const realToken = process.env.DISCORD_BOT_TOKEN;
  process.env.DISCORD_BOT_TOKEN = ''; // Discord "down": notify() throws, no post
  const started = await (await post('/api/ask', { channel: 'usg', question: '__test_ask' })).json();
  let j;
  do j = await (await call(`/api/ask/${started.job}`, { headers: auth })).json(); while (j.status === 'running');
  process.env.DISCORD_BOT_TOKEN = realToken;
  const saved = db.prepare("SELECT * FROM alerts WHERE text LIKE '❓ **\\_\\_test\\_ask**%' ESCAPE '\\'").get();
  db.prepare("DELETE FROM alerts WHERE text LIKE '❓ **\\_\\_test\\_ask**%' ESCAPE '\\'").run();
  assert.equal(j.status, 'done');
  assert.equal(j.answer, 'fake answer');
  assert.equal(saved.source, 'whatsapp');
  assert.equal(saved.kind, 'ask');
  for (let i = 0; i < 10; i++) await call('/api/login', { method: 'POST', body: '{"password":"x"}' });
  assert.equal((await call('/api/login', { method: 'POST', body: '{"password":"x"}' })).status, 429);
  assert.equal(await startWebServer({ port: server.address().port }), null); // busy port: null, no throw
  const pw = process.env.WEB_PASSWORD;
  process.env.WEB_PASSWORD = 'short';
  assert.equal(await startWebServer({ port: 0 }), null); // weak/missing password: stays off, no throw
  process.env.WEB_PASSWORD = pw;
  server.close();
  console.log('web ok');
  process.exit(0);
}
