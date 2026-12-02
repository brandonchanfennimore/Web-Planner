// Main program: npm start
import { checkBrightspace, morningDigest } from './brightspace.js';
import { classChatDigest, connectWhatsApp, dailyDigest, stopWhatsApp, runDigest } from './whatsapp.js';
import { notify } from './notify.js';
import { recheckResources, startDiscordBot } from './discordbot.js';
import { checkUsgSheet } from './usgsheet.js';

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
const usgSheet = () => safely('USG sheet check', checkUsgSheet);
usgSheet();
setInterval(usgSheet, BRIGHTSPACE_EVERY_HOURS * HOUR);

// Morning digest: checked every minute, sends once a day at/after 8 AM
let morningDay; // date already handled, so the check runs once a day
setInterval(async () => {
  const today = new Date().toDateString();
  if (morningDay === today || new Date().getHours() < 8) return;
  morningDay = today; // set first: also stops overlapping runs
  try {
    console.log(new Date().toISOString(), 'Morning digest:', await morningDigest());
  } catch (err) {
    morningDay = null; // e.g. Discord down: retry next minute
    console.error('Morning digest failed:', err.message);
  }
}, 60 * 1000);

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
  (async () => { // 8 AM: USG brief, class chats, then the combined daily digest that uses both
    await digest();
    const classPoints = await safely('Class chat digest', classChatDigest);
    await safely('Daily digest', () => dailyDigest(classPoints ?? []));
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
