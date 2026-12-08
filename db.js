// One SQLite file (data.db) holds everything, so the future dashboard can read it.
// Uses Node's built-in SQLite: no extra package needed.
import { DatabaseSync } from 'node:sqlite';

export const db = new DatabaseSync(new URL('./data.db', import.meta.url).pathname);

db.exec(`
  PRAGMA journal_mode = WAL; -- lets the dashboard read while the bot writes

  CREATE TABLE IF NOT EXISTS assignments (
    uid         TEXT PRIMARY KEY,   -- Brightspace's id for the event
    title       TEXT NOT NULL,
    kind        TEXT,               -- 'Due', 'Available', 'Availability Ends', ...
    course      TEXT,               -- short code, e.g. 'GERMN 24100'
    course_full TEXT,
    due         TEXT NOT NULL,      -- ISO UTC time
    description TEXT,
    hash        TEXT NOT NULL,      -- fingerprint used to spot changes
    first_seen  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    done        INTEGER NOT NULL DEFAULT 0  -- dashboard checkbox
  );

  -- Every message sent to Discord, so the dashboard can show history
  CREATE TABLE IF NOT EXISTS alerts (
    id         INTEGER PRIMARY KEY,
    source     TEXT NOT NULL,       -- 'brightspace', 'whatsapp', 'digest', 'system'
    kind       TEXT NOT NULL,
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  -- Every message from the watched WhatsApp groups
  CREATE TABLE IF NOT EXISTS wa_messages (
    id           TEXT PRIMARY KEY,  -- WhatsApp's message id (stops duplicates)
    chat         TEXT NOT NULL,
    author       TEXT NOT NULL,
    body         TEXT NOT NULL,
    from_me      INTEGER NOT NULL DEFAULT 0,
    ts           TEXT NOT NULL,     -- ISO UTC time it was sent
    alert_reason TEXT,              -- 'mention' / 'reply' / 'keyword' if it pinged you
    digested     INTEGER NOT NULL DEFAULT 0  -- 1 once included in an AI summary
  );

  -- AI summaries
  CREATE TABLE IF NOT EXISTS wa_digests (
    id            INTEGER PRIMARY KEY,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    message_count INTEGER NOT NULL,
    for_you       TEXT NOT NULL,    -- JSON array of things you need to act on
    summary       TEXT NOT NULL
  );

  -- Your own calendar: /event add (hangouts, appointments, USG events)
  CREATE TABLE IF NOT EXISTS events (
    id         INTEGER PRIMARY KEY,
    title      TEXT NOT NULL,
    start      TEXT NOT NULL,       -- ISO UTC time
    location   TEXT,
    notes      TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  -- /resource add: links and files, read once and saved as text for /ask
  CREATE TABLE IF NOT EXISTS resources (
    id         INTEGER PRIMARY KEY,
    title      TEXT NOT NULL,
    source     TEXT NOT NULL,       -- the link or file name
    scope      TEXT NOT NULL,       -- 'whatsapp' / 'school' / 'all': channel it was added in
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  -- /ask history, so a follow-up question knows what was just asked in that channel
  CREATE TABLE IF NOT EXISTS asks (
    id         INTEGER PRIMARY KEY,
    channel    TEXT NOT NULL,       -- Discord channel id
    question   TEXT NOT NULL,
    answer     TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  -- Your courses: /courses add|edit|remove. Read by /course, /scan and /ask.
  CREATE TABLE IF NOT EXISTS courses (
    code  TEXT PRIMARY KEY COLLATE NOCASE,  -- 'CSCI 235'
    name  TEXT NOT NULL,                    -- 'Software Design and Analysis'
    notes TEXT                              -- e.g. 'Homework is on WebAssign'
  );

  -- Extra alert words (e.g. event names). Your future spreadsheet bot inserts here.
  -- Bot settings, e.g. ('visualize', 'on') from /visualize
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
  );

  -- Brightspace announcements, read from each course's Announcements RSS feed (BRIGHTSPACE_NEWS in .env)
  CREATE TABLE IF NOT EXISTS announcements (
    id         TEXT PRIMARY KEY,    -- the feed's guid (or link)
    feed       TEXT NOT NULL,       -- short hash of the feed URL (the URL itself holds a token)
    course     TEXT,
    title      TEXT NOT NULL,
    link       TEXT,
    posted     TEXT,                -- ISO UTC time
    body       TEXT,
    first_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS keywords (
    word     TEXT PRIMARY KEY COLLATE NOCASE,
    source   TEXT,                  -- e.g. 'spreadsheet'
    added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);
