// Main program: npm start
import { checkAnnouncements, checkBrightspace } from './brightspace.js';
import { classChatDigest, connectWhatsApp, dailyDigest, stopWhatsApp, runDigest } from './whatsapp.js';
import { notify } from './notify.js';
import { recheckResources, startDiscordBot } from './discordbot.js';
import { checkUsgSheet } from './usgsheet.js';
import { startWebServer } from './web.js';

// WhatsApp's library sometimes throws stray background errors (e.g. "Execution context was
// destroyed" when a logout reloads the page). Log them instead of crashing the whole bot.
process.on('unhandledRejection', (err) => console.error('Background error (ignored):', err?.message ?? err));

const HOUR = 60 * 60 * 1000;
const BRIGHTSPACE_EVERY_HOURS = 3;
const DIGEST_AT_HOURS = [0, 8, 12, 16, 20]; // USG digest times (local clock, TZ in .env)

// Runs a job; if it throws, logs it and tells you on Discord instead of crashing
async function safely(name, job, hideSecret) {
  try {
    const result = await job();
    console.log(new Date().toISOString(), name, 'ok:', result);
    return result;
  } catch (err) {
    console.error(name, err);
    let msg = String(err.message);
    if (hideSecret) msg = msg.replaceAll(hideSecret, '[link]');
    await notify(`⚠️ ${name} failed: ${msg}`, 'troubleshoot').catch(console.error);
  }
}

const brightspace = () => safely('Brightspace check', checkBrightspace, process.env.BRIGHTSPACE_ICAL);
const digest = () => safely('WhatsApp digest', runDigest);

brightspace();
setInterval(brightspace, BRIGHTSPACE_EVERY_HOURS * HOUR);
// Announcements: hourly, since professors post time-sensitive things there
const announcements = () => safely('Brightspace announcements', checkAnnouncements, process.env.BRIGHTSPACE_NEWS);
if (process.env.BRIGHTSPACE_NEWS) {
  announcements();
  setInterval(announcements, HOUR);
}
const usgSheet = () => safely('USG sheet check', checkUsgSheet);
usgSheet();
setInterval(usgSheet, BRIGHTSPACE_EVERY_HOURS * HOUR);

connectWhatsApp(); // if it fails or needs a QR, it tells you on Discord; use /connect
// USG digest at fixed times. Each covers messages since the previous one (8 AM = 12–8 AM).
let digestSlot;
setInterval(() => {
  const now = new Date();
  const slot = `${now.toDateString()} ${now.getHours()}`;
  if (now.getHours() === 6 && now.getMinutes() < 5 && digestSlot !== slot) { // 6 AM: recheck saved links, e.g. CSCI 235 schedule page
    digestSlot = slot;
    safely('Link recheck', recheckResources);
  }
  if (!DIGEST_AT_HOURS.includes(now.getHours()) || now.getMinutes() >= 5 || digestSlot === slot) return;
  digestSlot = slot;
  if (now.getHours() !== 8) return digest();
  // 8 AM: three digests. #usg: USG chats (12–8 AM) + USG tasks; #coursework: class chats + coursework; #everything: all tasks/events
  (async () => {
    await digest();
    await safely('Coursework digest', classChatDigest);
    await safely('Daily digest', dailyDigest);
  })();
}, 60 * 1000);

// On Ctrl+C / pm2 stop: close WhatsApp's Chrome properly so the login is saved intact,
// then exit. If closing hangs, give up after 10s.
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log('Shutting down...');
  setTimeout(() => process.exit(0), 10_000).unref();
  await stopWhatsApp();
  process.exit(0);
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, shutdown);

startDiscordBot();
startWebServer(); // website API on 127.0.0.1:WEB_PORT; stays off (logged) if WEB_PASSWORD is missing
