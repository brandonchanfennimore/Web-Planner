// Discord bot for slash commands. (Alerts still go through the webhook in notify.js.)
// /summary [hours]  -> AI recap: #usg = USG chats, #coursework = class chats, anywhere else = all chats in one
// /connect [fresh]  -> relink WhatsApp: shows the QR code right in the chat
// /ask <question>   -> answers from WhatsApp (#usg), Brightspace (#coursework), or both elsewhere
// /resource add     -> give the bot a link or file to read
// /finished, /abandon <item> -> hide a task from lists (item list autocompletes)
// /scan <resource>  -> find dated assignments/exams in a saved resource, add the ones you approve
// /calendar <day|week|month> -> everything due today / next 7 days / next 30 days
// /course <course>  -> everything upcoming for one course (cs235, 235, "software design")
// /courses list|add|edit|remove -> manage your course list
// /update           -> git pull the newest code from GitHub, then restart
// /restart          -> restart the whole bot; /stop, /start -> pause or resume WhatsApp watching (Discord stays on)
// /visualize [on|off] -> show a month grid above /calendar week|month (no option = flip)
// /habit add|log|edit|delete|view|list -> daily habits with a GitHub-style heatmap
// /spend add|list|edit|delete|undo, /spending view -> money log with the same heatmaps
// /exams, /assignments, /quizzes, /projects, /task, /event list|add|edit|delete -> one kind of item
// /groups add|delete|list -> which WhatsApp chats are watched, and for #usg or #coursework
// /credits         -> about how much Anthropic API credit is left
// /help             -> lists all of these
// Only the app owner (you) may use them.
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, Client, StringSelectMenuBuilder, Events, GatewayIntentBits, MessageFlags, SlashCommandBuilder } from 'discord.js';
import QRCode from 'qrcode';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { summarizeSince, wa, connectWhatsApp, groups, groupsCommand, pauseWhatsApp } from './whatsapp.js';
import { chunk, notify, setOffer, sourceOf } from './notify.js';
import { ask } from './ask.js';
import { addCourse, addEvent, addFound, addResource, addTask, courseText, coursesListText, editCourse, removeCourse, refreshResource, abandonItem, deleteItem, editItem, findCourses, findItems, finishItem, listEvents, listTasks, mentionsDue, scanResource, scanText } from './add.js';
import { db } from './db.js';
import { calendarText, fmt, setSetting, setting, tag } from './brightspace.js';
import { creditsText } from './credits.js';
import { addHabit, deleteHabit, editHabit, habitNames, habitsList, logHabit, viewHabit } from './habits.js';
import { logSleep } from './sleep.js';
import { addSpend, deleteSpend, editSpend, listSpending, spendChoices, SPEND_TYPES, spendingView, undoSpend } from './spending.js';

const QR_WAIT_MIN = 3; // give up showing QR codes after this long

// day/week/month/year option shared by /spend list and /spending view
const RANGE = (o) => o.setName('range').setDescription('Default month')
  .addChoices({ name: 'day', value: 'day' }, { name: 'week', value: 'week' }, { name: 'month', value: 'month' }, { name: 'year', value: 'year' });
const TYPES = { exams: 'exam', assignments: 'assignment', quizzes: 'quiz', projects: 'project', task: 'task', event: 'event' };
const COMMANDS = [
  new SlashCommandBuilder()
    .setName('summary')
    .setDescription('WhatsApp recap: USG chats in #usg, class chats in #coursework, all chats anywhere else')
    .addIntegerOption((o) =>
      o.setName('hours').setDescription('How far back (default 24)').setMinValue(1).setMaxValue(168)),
  new SlashCommandBuilder()
    .setName('connect')
    .setDescription('Link WhatsApp (shows a QR code to scan)')
    .addBooleanOption((o) =>
      o.setName('fresh').setDescription('Force a brand-new link even if it looks connected')),
  new SlashCommandBuilder()
    .setName('ask')
    .setDescription('Ask about your WhatsApp chats or coursework')
    .addStringOption((o) => o.setName('question').setDescription('Your question').setRequired(true)),
  resourceCommand(),
  itemCommand('finished', 'Mark a task done (hides it from lists)'),
  itemCommand('abandon', "Drop a task you won't do (hides it from lists)"),
  new SlashCommandBuilder().setName('calendar').setDescription('Everything due: today, this week or this month')
    .addStringOption((o) => o.setName('range').setDescription('How far ahead').setRequired(true)
      .addChoices({ name: 'day', value: 'day' }, { name: 'week (next 7 days)', value: 'week' }, { name: 'month (next 30 days)', value: 'month' })),
  new SlashCommandBuilder().setName('course').setDescription('Everything upcoming for one course')
    .addStringOption((o) => o.setName('course').setDescription('e.g. cs235, 235, software design').setRequired(true).setAutocomplete(true)),
  new SlashCommandBuilder().setName('courses').setDescription('Your course list')
    .addSubcommand((s) => s.setName('list').setDescription('Show your courses'))
    .addSubcommand((s) => s.setName('add').setDescription('Add a course')
      .addStringOption((o) => o.setName('code').setDescription('e.g. CSCI 235').setRequired(true))
      .addStringOption((o) => o.setName('name').setDescription('e.g. Software Design and Analysis').setRequired(true))
      .addStringOption((o) => o.setName('notes').setDescription('Anything the bot should know, e.g. "homework is on WebAssign"')))
    .addSubcommand((s) => s.setName('edit').setDescription('Change a course (fill in only what changes)')
      .addStringOption((o) => o.setName('course').setDescription('Start typing it').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('code').setDescription('New code'))
      .addStringOption((o) => o.setName('name').setDescription('New name'))
      .addStringOption((o) => o.setName('notes').setDescription('New notes')))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove a course (its tasks stay)')
      .addStringOption((o) => o.setName('course').setDescription('Start typing it').setRequired(true).setAutocomplete(true))),
  new SlashCommandBuilder().setName('update').setDescription('Pull the newest code from GitHub and restart'),
  new SlashCommandBuilder().setName('restart').setDescription('Restart the whole bot (back in ~20s)'),
  // The bot can't start itself once fully off, so /stop only pauses WhatsApp; Discord stays on to hear /start.
  new SlashCommandBuilder().setName('stop').setDescription('Pause WhatsApp watching: no alerts, no new messages saved'),
  new SlashCommandBuilder().setName('start').setDescription('Resume WhatsApp watching after /stop'),
  new SlashCommandBuilder().setName('visualize').setDescription('Show a calendar grid in /calendar week and month')
    .addStringOption((o) => o.setName('state').setDescription('on or off (leave empty to flip)')
      .addChoices({ name: 'on', value: 'on' }, { name: 'off', value: 'off' })),
  habitCommand(),
  spendCommand(),
  new SlashCommandBuilder().setName('spending').setDescription('See what you spent')
    .addSubcommand((s) => s.setName('view').setDescription('Totals, need vs want, by type, and a heatmap').addStringOption(RANGE)),
  ...Object.entries(TYPES).map(([name, type]) => typeCommand(name, type)),
  new SlashCommandBuilder().setName('groups').setDescription('Choose which WhatsApp chats are watched')
    .addSubcommand((s) => s.setName('add').setDescription('Watch a group chat for #usg (default) or #coursework; re-add to move it')
      .addStringOption((o) => o.setName('name').setDescription('Start typing it').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('channel').setDescription('Where its alerts and summaries go (default usg)')
        .addChoices({ name: 'usg', value: 'usg' }, { name: 'coursework', value: 'coursework' })))
    .addSubcommand((s) => s.setName('delete').setDescription('Stop watching a chat')
      .addStringOption((o) => o.setName('name').setDescription('Start typing it').setRequired(true).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Show watched chats')),
  new SlashCommandBuilder().setName('channel').setDescription('Make THIS channel the only place (besides #everything) for /spend or /habit')
    .addStringOption((o) => o.setName('area').setDescription('Which commands live here').setRequired(true)
      .addChoices({ name: 'spending (/spend, /spending)', value: 'spending' }, { name: 'habits (/habit)', value: 'habits' }))
    .addBooleanOption((o) => o.setName('clear').setDescription('Remove the limit instead (run it anywhere)')),
  new SlashCommandBuilder().setName('credits').setDescription('About how much Anthropic API credit is left'),
  new SlashCommandBuilder().setName('help').setDescription('List all commands'),
  new SlashCommandBuilder().setName('scan').setDescription('Find assignments/exams in a saved resource and add the ones you pick')
    .addStringOption((o) => o.setName('resource').setDescription('Start typing its name').setRequired(true).setAutocomplete(true)),
];

// /help text, built from COMMANDS so it never goes out of date. [option] = optional.
export function helpText() {
  const opts = (list = []) => list.map((o) => (o.required ? ` ${o.name}:` : ` [${o.name}]`)).join('');
  return '**Commands**\n' + COMMANDS.map((c) => c.toJSON()).map((c) => {
    const subs = (c.options ?? []).filter((o) => o.type === 1); // subcommands, e.g. /exams add
    if (!subs.length) return `**/${c.name}**${opts(c.options)} — ${c.description}`;
    return `**/${c.name}** — ${c.description}\n` + subs.map((s) => `  • \`${s.name}\`${opts(s.options)} — ${s.description}`).join('\n');
  }).join('\n') + CHANNELS() + AUTOMATIC;
}

// Which commands are locked to which channel (HOME), shown in /help
const CHANNELS = () => '\n\n**Channels** (these also work in #everything; set #spending/#habits with `/channel`)\n' +
  Object.entries(HOME).map(([area, cmds]) => {
    const ch = homeOf(area);
    return `• ${cmds.map((c) => `/${c}`).join(' ')} → ${ch ? `<#${ch}>` : `any channel (#${area} not set)`}`;
  }).join('\n');

// What the bot does on its own (not commands), shown at the end of /help
const AUTOMATIC = `

**Automatic**
• 🔔 Instant alert when you're @'d, replied to, or a keyword appears in a watched chat. It goes to that chat's channel (#usg or #coursework).
• ✂️ When one message @'s several people (e.g. Office Hours tasks), the alert shows only your part. Digests and /ask still see the whole message.
• 💬 USG digest at 12 AM, 8 AM, 12 PM, 4 PM and 8 PM in #usg (no @).
• ☀️ 8 AM in #coursework: what's due, plus a recap of class chats if they have new messages (no @).
• 🌅 8 AM in #everything, the one that @'s you: what USG and class chats need from you (last 24h), plus every task and event in the next 7 days.
• 📚 Brightspace checked every 3 hours; new or changed items are posted.`;

// ---------- /update ----------
const DIR = new URL('.', import.meta.url).pathname;
const PENDING = join(DIR, '.update-pending');
const sh = (cmd, args) => promisify(execFile)(cmd, args, { cwd: DIR, timeout: 5 * 60 * 1000 }).then((r) => r.stdout.trim());

// Pull, install packages if they changed, syntax-check, then restart (systemd starts it again: Restart=always).
// A syntax error rolls the code back instead, so a bad push can't knock the bot offline.
async function update(i) {
  const before = await sh('git', ['rev-parse', '--short', 'HEAD']);
  await sh('git', ['pull', '--ff-only']);
  const after = await sh('git', ['rev-parse', '--short', 'HEAD']);
  if (before === after) return i.editReply(`✅ Already on the newest code (\`${after}\`). Nothing to do.`);

  const files = (await sh('git', ['diff', '--name-only', before, after])).split('\n');
  if (files.some((f) => f === 'package.json' || f === 'package-lock.json')) {
    await i.editReply(`⬇️ Pulled \`${before}\` → \`${after}\`. Installing packages…`);
    await sh(join(dirname(process.execPath), 'npm'), ['ci']);
  }
  for (const f of readdirSync(DIR).filter((f) => f.endsWith('.js'))) {
    try {
      await sh(process.execPath, ['--check', f]);
    } catch (err) {
      await sh('git', ['reset', '--keep', before]); // back to the code that's running now
      return i.editReply(`⚠️ \`${f}\` has a syntax error, so I rolled back to \`${before}\` and kept running.\n\`\`\`${String(err.stderr).slice(0, 1500)}\`\`\``);
    }
  }

  const log = await sh('git', ['log', '--oneline', `${before}..${after}`]);
  writeFileSync(PENDING, i.channelId);
  await i.editReply(`⬆️ Updated \`${before}\` → \`${after}\`:\n\`\`\`${log.slice(0, 1500)}\`\`\`Restarting… back in ~20s.`);
  process.kill(process.pid, 'SIGTERM'); // the shutdown handler closes WhatsApp cleanly first
}

// ---------- scan results: list + Add all / Pick / Skip ----------
// shortcut: waiting lists live in memory, so buttons expire if the bot restarts; rerun /scan then
const pending = new Map();
const MAX_PICK = 100; // 4 select menus of 25 (Discord's limit per menu)

const foundLine = (it, n) => `${n + 1}. ${tag(`${it.title} ${it.type}`)}${fmt(it.due)}: **${it.title}** (${it.course})`;
const buttons = (key) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`imp:all:${key}`).setLabel('Add all').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(`imp:pick:${key}`).setLabel('Pick…').setStyle(ButtonStyle.Primary),
  new ButtonBuilder().setCustomId(`imp:skip:${key}`).setLabel('Skip').setStyle(ButtonStyle.Secondary));
const menus = (key, p) => [0, 25, 50, 75].filter((s) => s < Math.min(p.items.length, MAX_PICK) && !p.doneMenus.has(s)).map((s) => {
  const slice = p.items.slice(s, s + 25);
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
    .setCustomId(`imp:sel:${key}:${s}`).setPlaceholder(`Pick items ${s + 1}–${s + slice.length}`)
    .setMinValues(1).setMaxValues(slice.length)
    .addOptions(slice.map((it, n) => ({ label: `${s + n + 1}. ${it.title}`.slice(0, 100), description: `${it.course} · ${fmt(it.due)}`.slice(0, 100), value: String(s + n) }))));
});

// Scans a resource and posts what it found, with buttons. Errors are posted, not thrown (the resource is already saved).
async function offerScan(i, resourceId) {
  try {
    const items = await scanResource(resourceId);
    if (!items.length) return await i.followUp('🔍 No new upcoming assignments or exams in it (everything dated is already on your list).');
    await postScan((p) => i.followUp(p), items);
  } catch (err) {
    console.error('Scan failed:', err);
    await i.followUp(`⚠️ Couldn't scan it for assignments: ${err.message}`).catch(console.error);
  }
}

// Posts the found list with Add all / Pick / Skip. send = followUp or channel.send. intro = text before the list.
async function postScan(send, items, intro = '', ping) {
  const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  pending.set(key, { items, doneMenus: new Set(), added: new Set() });
  const parts = chunk(`${intro}🔍 **Found ${items.length} upcoming item${items.length === 1 ? '' : 's'} not on your list yet:**\n${items.map(foundLine).join('\n')}`);
  for (const [n, content] of parts.entries()) {
    await send({ content, allowedMentions: { parse: [], users: ping ? [ping] : [] }, components: n === parts.length - 1 ? [buttons(key)] : [] });
  }
}

// Every morning: re-read the links saved in #coursework (e.g. the CSCI 235 schedule page).
// Only when a page changed, scan it and ask about new dates there.
let bot; // the logged-in Discord client, set in startDiscordBot
export async function recheckResources() {
  const ch = process.env.DISCORD_CHANNEL_SCHOOL;
  if (!bot?.isReady() || !ch) return 'skipped (bot offline or no DISCORD_CHANNEL_SCHOOL)';
  const rows = db.prepare("SELECT id, title FROM resources WHERE scope = 'school' AND source LIKE 'http%'").all();
  let changed = 0;
  for (const r of rows) {
    if (!(await refreshResource(r.id))) continue;
    changed++;
    const items = await scanResource(r.id);
    if (!items.length) continue;
    const channel = await bot.channels.fetch(ch);
    const me = process.env.DISCORD_USER_ID;
    await postScan((p) => channel.send(p), items, `${me ? `<@${me}> ` : ''}🔄 **${r.title}** was updated.\n`, me);
  }
  return `${rows.length} links checked, ${changed} changed`;
}

// A #coursework alert (announcement, class-chat alert or digest) mentioned a date: offer to add what's new.
const OFFER_FROM = { announcement: 'announcement', 'class-chats': 'class chat digest', mention: 'class chat', reply: 'class chat', keyword: 'class chat' };
async function offerFromAlert(text, kind) {
  const ch = process.env.DISCORD_CHANNEL_SCHOOL;
  if (!bot?.isReady() || !ch || !mentionsDue(text)) return;
  const items = await scanText(OFFER_FROM[kind], text);
  if (!items.length) return;
  const channel = await bot.channels.fetch(ch);
  await postScan((p) => channel.send(p), items);
}

async function onScanButton(i) {
  const [, action, key, menu] = i.customId.split(':');
  const p = pending.get(key);
  if (!p) return i.update({ components: [] }).then(() => i.followUp('⌛ These buttons expired (bot restarted). Run `/scan` again.'));
  if (action === 'skip') { pending.delete(key); await i.update({ components: [] }); return i.followUp('⏭️ Skipped, nothing added.'); }
  if (action === 'pick') {
    await i.update({ components: menus(key, p) });
    if (p.items.length > MAX_PICK) await i.followUp(`Only the first ${MAX_PICK} can be picked here.`);
    return;
  }
  const chosen = action === 'all' ? p.items.map((_, n) => n) : i.values.map(Number);
  if (action === 'sel') p.doneMenus.add(+menu);
  const added = chosen.filter((n) => !p.added.has(n)).map((n) => { p.added.add(n); addFound(p.items[n]); return p.items[n]; });
  const left = action === 'all' ? [] : menus(key, p);
  if (!left.length) pending.delete(key);
  await i.update({ components: left });
  return i.followUp({ content: `✅ Added ${added.length}:\n${added.map((it) => `• ${fmt(it.due)}: **${it.title}** (${it.course})`).join('\n')}`.slice(0, 2000), allowedMentions: { parse: [] } });
}

function spendCommand() {
  const type = (o) => o.setName('type').setDescription('Category')
    .addChoices(...Object.entries(SPEND_TYPES).map(([t, e]) => ({ name: `${e} ${t}`, value: t })));
  const need = (o) => o.setName('need').setDescription('Need or want').addChoices({ name: 'need', value: 'need' }, { name: 'want', value: 'want' });
  const pick = (o) => o.setName('purchase').setDescription('Start typing the item').setRequired(true).setAutocomplete(true);
  return new SlashCommandBuilder().setName('spend').setDescription('Log what you spent')
    .addSubcommand((s) => s.setName('add').setDescription('Log a purchase')
      .addStringOption((o) => o.setName('item').setDescription('What you bought').setRequired(true))
      .addNumberOption((o) => o.setName('price').setDescription('In dollars, e.g. 4.50').setRequired(true).setMinValue(0.01))
      .addStringOption((o) => type(o).setRequired(true))
      .addStringOption((o) => need(o).setRequired(true))
      .addStringOption((o) => o.setName('date').setDescription('Another day: 12/4 (default today)')))
    .addSubcommand((s) => s.setName('list').setDescription('Every purchase in a range').addStringOption(RANGE))
    .addSubcommand((s) => s.setName('edit').setDescription('Change a purchase (fill in only what changes)')
      .addStringOption(pick)
      .addStringOption((o) => o.setName('item').setDescription('New name'))
      .addNumberOption((o) => o.setName('price').setDescription('New price').setMinValue(0.01))
      .addStringOption(type)
      .addStringOption(need)
      .addStringOption((o) => o.setName('date').setDescription('New day: 12/4')))
    .addSubcommand((s) => s.setName('delete').setDescription('Delete a purchase').addStringOption(pick))
    .addSubcommand((s) => s.setName('undo').setDescription('Remove the last purchase you logged'));
}

// /habit log with hours: saves the night to the sleep graph, and ticks the habit only if hours reach
// the number in its name ("8+ Hours of Sleep" -> 8; no number -> always ticks)
function logHabitOrSleep(opt) {
  if (opt.hours == null) return logHabit(opt.habit, opt);
  if (!/sleep/i.test(opt.habit)) return '⚠️ `hours` is only for a sleep habit.';
  const goal = Number(opt.habit.match(/\d+(\.\d+)?/)?.[0] ?? 0);
  if (opt.hours < goal) return `${logSleep(opt)} Under ${goal}h, so **${opt.habit}** isn't ticked.`;
  const ticked = logHabit(opt.habit, opt); // first: an unknown habit throws before anything is saved
  return `${ticked}\n${logSleep(opt)}`;
}

function habitCommand() {
  const pick = (o) => o.setName('habit').setDescription('Start typing its name').setRequired(true).setAutocomplete(true);
  return new SlashCommandBuilder().setName('habit').setDescription('Track daily habits')
    .addSubcommand((s) => s.setName('add').setDescription('Create a habit')
      .addStringOption((o) => o.setName('name').setDescription('e.g. Gym, Read, Water').setRequired(true))
      .addIntegerOption((o) => o.setName('goal').setDescription('Daily target (default 1 = just check it off)').setMinValue(1)))
    .addSubcommand((s) => s.setName('log').setDescription('Tally a habit (+1 by default)')
      .addStringOption(pick)
      .addNumberOption((o) => o.setName('hours').setDescription('Sleep habit only: hours slept, saved to the website sleep graph').setMinValue(0).setMaxValue(24))
      .addIntegerOption((o) => o.setName('amount').setDescription('How many (negative to undo)'))
      .addStringOption((o) => o.setName('date').setDescription('Another day: 12/4 (default today)')))
    .addSubcommand((s) => s.setName('view').setDescription('GitHub-style history')
      .addStringOption((o) => o.setName('habit').setDescription('Start typing its name, or pick "All habits" (default all)').setAutocomplete(true))
      .addStringOption((o) => o.setName('range').setDescription('How far back (default month)')
        .addChoices({ name: 'day', value: 'day' }, { name: 'week', value: 'week' }, { name: 'month', value: 'month' }, { name: 'year', value: 'year' })))
    .addSubcommand((s) => s.setName('list').setDescription('All habits: today, streak, last 7 days'))
    .addSubcommand((s) => s.setName('edit').setDescription('Rename or change the goal')
      .addStringOption(pick)
      .addStringOption((o) => o.setName('name').setDescription('New name'))
      .addIntegerOption((o) => o.setName('goal').setDescription('New daily target').setMinValue(1)))
    .addSubcommand((s) => s.setName('delete').setDescription('Delete a habit and its history').addStringOption(pick));
}

// /exams, /assignments, /quizzes, /projects, /task, /event: the same four subcommands, each limited to its kind
function typeCommand(name, type) {
  const a = type === 'assignment' || type === 'exam' || type === 'event' ? 'an' : 'a';
  const ev = type === 'event'; // events have a location instead of a course, and default to all day
  const where = (o, prefix) => ev ? o.setName('location').setDescription(prefix ? 'New location' : 'Where')
    : o.setName('course').setDescription(prefix ? 'New course' : 'Course, e.g. GERMN 24100').setAutocomplete(true);
  const pick = (o) => o.setName('item').setDescription('Start typing its name').setRequired(true).setAutocomplete(true);
  return new SlashCommandBuilder().setName(name).setDescription(`Your ${ev ? 'calendar events' : type === 'task' ? 'tasks' : name}: list, add, edit, delete`)
    .addSubcommand((s) => s.setName('list').setDescription(`Upcoming ${ev ? 'events' : type === 'task' ? 'tasks' : name}`))
    .addSubcommand((s) => s.setName('add').setDescription(`Add ${a} ${type}`)
      .addStringOption((o) => o.setName('title').setDescription('Name').setRequired(true))
      .addStringOption((o) => o.setName('date').setDescription('Day: 12/4, 12/4/2026 or 2026-12-04').setRequired(true))
      .addStringOption((o) => o.setName('time').setDescription(`Time: 4pm, 4:30pm or 16:00 (default ${ev ? 'all day' : '11:59 PM'})`))
      .addStringOption((o) => where(o))
      .addStringOption((o) => o.setName('notes').setDescription('Details')))
    .addSubcommand((s) => s.setName('edit').setDescription(`Change ${a} ${type} (fill in only what changes)`)
      .addStringOption(pick)
      .addStringOption((o) => o.setName('title').setDescription('New name'))
      .addStringOption((o) => o.setName('date').setDescription('New day: 12/4, 12/4/2026 or 2026-12-04'))
      .addStringOption((o) => o.setName('time').setDescription('New time: 4pm, 4:30pm or 16:00'))
      .addStringOption((o) => where(o, true))
      .addStringOption((o) => o.setName('notes').setDescription('New details')))
    .addSubcommand((s) => s.setName('delete').setDescription(`Delete ${a} ${type} you added`).addStringOption(pick));
}

function itemCommand(name, description) {
  return new SlashCommandBuilder().setName(name).setDescription(description)
    .addStringOption((o) => o.setName('item').setDescription('Start typing its name').setRequired(true).setAutocomplete(true));
}

// /resource add: give the bot a link or file to read
function resourceCommand() {
  return new SlashCommandBuilder().setName('resource').setDescription('Links and files the bot reads for /ask')
    .addSubcommand((s) => s.setName('add').setDescription('Give the bot a link or file to read (syllabus, flyer, doc)')
      .addStringOption((o) => o.setName('link').setDescription('A web page or PDF link'))
      .addAttachmentOption((o) => o.setName('file').setDescription('A PDF, image or text file'))
      .addStringOption((o) => o.setName('title').setDescription('Name for it (default: file or page name)')));
}

// Which data a channel is about: #usg = WhatsApp, #coursework = school, anywhere else = both
// Commands that only run in their own channel (and #everything). Anything not listed runs anywhere.
// spending/habits channels are set with /channel (stored in settings); usg/coursework come from .env.
// A channel that isn't set = no limit.
const HOME = {
  spending: ['spend', 'spending'],
  habits: ['habit'],
  coursework: ['exams', 'assignments', 'quizzes', 'projects', 'courses', 'course', 'scan', 'resource'],
  usg: ['groups'],
};
const homeOf = (area) => ({ coursework: process.env.DISCORD_CHANNEL_SCHOOL, usg: process.env.DISCORD_CHANNEL_WHATSAPP }[area] ?? setting(`channel_${area}`));
export function wrongChannel(command, channelId, home = homeOf, everything = process.env.DISCORD_CHANNEL_ID) {
  const area = Object.keys(HOME).find((k) => HOME[k].includes(command));
  const ch = area && home(area);
  return ch && channelId !== ch && channelId !== everything ? ch : null;
}

const scopeOf = (channelId) =>
  channelId === process.env.DISCORD_CHANNEL_WHATSAPP ? 'whatsapp' : channelId === process.env.DISCORD_CHANNEL_SCHOOL ? 'school' : 'all';

const ago = (ms) => `${Math.round((Date.now() - ms) / 1000)}s ago`;

// Shows a live QR code in the reply until you scan it (or it times out).
// Starts a fresh link unless a QR is already waiting.
async function connectFlow(i, { force = false, notice } = {}) {
  if (wa.status === 'ready' && !force) return i.editReply('✅ WhatsApp is already connected.');
  if (wa.status === 'starting' && !force) {
    return i.editReply(`⏳ WhatsApp is still loading (started ${ago(wa.since)}). Try again in a minute, or \`/connect fresh:True\` to relink now.`);
  }

  const header = `${notice ? notice + '\n' : ''}📱 WhatsApp → Settings → Linked devices → **Link a device**, then scan. (Code refreshes every ~20s.)`;
  return new Promise((resolve) => {
    const show = async (qr) => {
      const png = await QRCode.toBuffer(qr, { width: 400, margin: 2 });
      await i.editReply({ content: header, files: [new AttachmentBuilder(png, { name: 'whatsapp-qr.png' })], attachments: [] });
    };
    const onQr = (qr) => show(qr).catch(console.error);
    const done = (text) => {
      clearTimeout(timer);
      wa.off('qr', onQr);
      wa.off('ready', onReady);
      i.editReply({ content: text, files: [], attachments: [] }).catch(console.error).finally(resolve);
    };
    const onReady = () => done('✅ WhatsApp connected. Loading recent history now.');
    const timer = setTimeout(() => done('⌛ QR code expired. Run `/connect` again when you\'re ready to scan.'), QR_WAIT_MIN * 60 * 1000);

    wa.on('qr', onQr);
    wa.on('ready', onReady);
    if (wa.status === 'qr' && !force) onQr(wa.qr);
    // stuck / disconnected / forced: the saved login is suspect, so start over with a new one
    else connectWhatsApp({ fresh: true, quiet: true }).catch((err) => done(`⚠️ Couldn't start WhatsApp: ${err.message}`));
  });
}

export function startDiscordBot() {
  if (!process.env.DISCORD_BOT_TOKEN) return console.log('No DISCORD_BOT_TOKEN: slash commands off');

  const client = new Client({ intents: [GatewayIntentBits.Guilds] }); // no message-reading permission needed
  bot = client;
  setOffer(offerFromAlert);
  let ownerId;

  client.once(Events.ClientReady, async () => {
    const app = await client.application.fetch();
    ownerId = app.owner?.ownerId ?? app.owner?.id; // works whether the app is owned by you or a team
    // Register per server: appears instantly (global commands can lag)
    for (const guild of client.guilds.cache.values()) await guild.commands.set(COMMANDS);
    console.log(`Discord bot online as ${client.user.tag}`);
    showStatus(wa.status);
    if (existsSync(PENDING)) { // came back from /update: say so where it was asked
      const ch = readFileSync(PENDING, 'utf8');
      rmSync(PENDING);
      const head = await sh('git', ['log', '-1', '--format=%h %s']).catch(() => '?');
      await (await client.channels.fetch(ch)).send(`✅ Back online on \`${head}\`.`).catch(console.error);
    }
  });

  // Status channel (a voice channel, so the name can have emoji/caps) shows WhatsApp's state.
  // Discord allows only 2 renames per 10 min: skip unchanged names, and apply only the latest wanted one.
  const STATUS_NAME = {
    ready: '🟢 WhatsApp Connected',
    qr: '🟠 WhatsApp Needs QR',
    stuck: '🔴 WhatsApp Disconnected',
    disconnected: '🔴 WhatsApp Disconnected',
    paused: '⏸️ WhatsApp Paused',
  };
  let wanted;
  let renaming = false;
  async function showStatus(status) {
    const id = process.env.DISCORD_STATUS_CHANNEL;
    if (!STATUS_NAME[status]) return; // 'starting': keep the old name, saves a rename on every restart
    wanted = STATUS_NAME[status];
    if (!id || !client.isReady() || renaming) return; // a running loop picks up the new `wanted`
    renaming = true;
    try {
      let ch = await client.channels.fetch(id);
      while (ch.name !== wanted) ch = await ch.setName(wanted); // waits out rate limits by itself
    } catch (err) {
      console.error('Status channel rename failed (bot needs Manage Channel there):', err.message);
    } finally {
      renaming = false;
    }
  }
  wa.on('status', showStatus);
  client.on(Events.GuildCreate, (guild) => guild.commands.set(COMMANDS).catch(console.error));

  client.on(Events.InteractionCreate, async (i) => {
    if (i.isButton() || i.isStringSelectMenu()) {
      if (i.user.id !== ownerId) return i.reply({ content: '⛔ Not allowed.', flags: MessageFlags.Ephemeral }).catch(console.error);
      if (i.customId.startsWith('imp:')) return onScanButton(i).catch(console.error);
      return;
    }
    if (i.isAutocomplete()) { // item list for /edit, /delete, /finished; resource list for /scan
      if (i.user.id !== ownerId) return i.respond([]).catch(console.error);
      if (i.commandName === 'groups') { // add: all your WhatsApp groups (re-adding moves one); delete: watched ones
        const q = i.options.getFocused().toLowerCase();
        const pool = i.options.getSubcommand() === 'add' ? (wa.groupNames ?? []) : groups();
        return i.respond(pool.filter((g) => g.toLowerCase().includes(q)).slice(0, 25).map((g) => ({ name: g.slice(0, 100), value: g }))).catch(console.error);
      }
      if (i.commandName === 'habit') {
        const all = i.options.getSubcommand() === 'view' ? [{ name: '⭐ All habits', value: '*' }] : [];
        return i.respond([...all, ...habitNames(i.options.getFocused()).map((n) => ({ name: n, value: n }))].slice(0, 25)).catch(console.error);
      }
      if (i.commandName === 'spend') return i.respond(spendChoices(i.options.getFocused())).catch(console.error);
      if (i.commandName === 'course' || i.commandName === 'courses' || i.options.getFocused(true).name === 'course') {
        const listed = (c) => i.commandName === 'course' || c.name; // /courses edit|remove, /assignments etc.: only your listed ones
        return i.respond(findCourses(i.options.getFocused()).filter(listed).slice(0, 25)
          .map((c) => ({ name: `${c.code}${c.name ? `: ${c.name}` : ''}`.slice(0, 100), value: c.code }))).catch(console.error);
      }
      if (i.commandName === 'scan') {
        const rows = db.prepare('SELECT id, title FROM resources WHERE title LIKE ? ORDER BY id DESC LIMIT 25').all(`%${i.options.getFocused()}%`);
        return i.respond(rows.map((r) => ({ name: `📎 ${r.title}`.slice(0, 100), value: String(r.id) }))).catch(console.error);
      }
      if (TYPES[i.commandName]) {
        return i.respond(findItems(i.options.getFocused(), { type: TYPES[i.commandName], undoneOnly: i.options.getSubcommand() !== 'delete' })).catch(console.error);
      }
      return i.respond(findItems(i.options.getFocused(), { events: false })).catch(console.error); // /finished, /abandon
    }
    if (!i.isChatInputCommand()) return;
    if (i.user.id !== ownerId) {
      return i.reply({ content: '⛔ Not allowed.', flags: MessageFlags.Ephemeral });
    }
    const home = wrongChannel(i.commandName, i.channelId);
    if (home) return i.reply({ content: `⛔ Use \`/${i.commandName}\` in <#${home}>.`, flags: MessageFlags.Ephemeral }).catch(console.error);
    // Discord wants an answer within 3s; real work takes longer, so show "thinking..." first.
    // Normal (not ephemeral) replies, so they stay in the channel.
    await i.deferReply();
    try {
      if (i.commandName === 'connect') return await connectFlow(i, { force: i.options.getBoolean('fresh') ?? false });

      if (i.commandName === 'ask') {
        const q = i.options.getString('question');
        const scope = scopeOf(i.channelId);
        const text = `❓ **${q}**\n${await ask(q, scope, i.channelId)}`;
        // Saved so the website's feed for this channel shows it; the reply below is the only Discord post
        db.prepare('INSERT INTO alerts (source, kind, text) VALUES (?, ?, ?)').run(sourceOf(scope), 'ask', text);
        const [first, ...rest] = chunk(text);
        await i.editReply({ content: first, allowedMentions: { parse: [] } });
        for (const part of rest) await i.followUp({ content: part, allowedMentions: { parse: [] } });
        return;
      }

      if (i.commandName === 'resource') {
        const opt = Object.fromEntries(i.options.data[0].options.map((o) => [o.name, o.value]));
        const file = i.options.getAttachment('file');
        if (!file && !opt.link) return await i.editReply('⚠️ Give a `link` or a `file`.');
        const scope = scopeOf(i.channelId);
        const { id, reply } = await addResource({ url: file?.url ?? opt.link, name: file?.name, title: opt.title, scope });
        await i.editReply({ content: reply, allowedMentions: { parse: [] } });
        if (scope === 'school') await offerScan(i, id); // coursework: look for dates to add
        return;
      }

      if (i.commandName === 'update') return await update(i);
      if (i.commandName === 'restart') {
        writeFileSync(PENDING, i.channelId); // "Back online" gets posted here
        await i.editReply('🔄 Restarting… back in ~20s.');
        return process.kill(process.pid, 'SIGTERM'); // shutdown handler closes WhatsApp cleanly; systemd starts it again
      }
      if (i.commandName === 'stop') {
        await pauseWhatsApp();
        return await i.editReply('⏸️ WhatsApp paused. Use `/start` to resume (a `/restart` also resumes it).');
      }
      if (i.commandName === 'start') {
        if (wa.client) return await i.editReply('✅ WhatsApp is already running.');
        connectWhatsApp();
        return await i.editReply('▶️ Starting WhatsApp… the status channel shows when it\'s connected.');
      }
      if (i.commandName === 'courses') {
        const sub = i.options.getSubcommand();
        const opt = Object.fromEntries((i.options.data[0].options ?? []).map((o) => [o.name, o.value]));
        const reply = sub === 'list' ? coursesListText() : sub === 'add' ? addCourse(opt)
          : sub === 'edit' ? editCourse(opt.course, opt) : removeCourse(opt.course);
        return await i.editReply({ content: reply, allowedMentions: { parse: [] } });
      }
      if (i.commandName === 'credits') return await i.editReply(await creditsText());
      if (i.commandName === 'help') {
        const [first, ...rest] = chunk(helpText());
        await i.editReply(first);
        for (const part of rest) await i.followUp(part);
        return;
      }

      if (i.commandName === 'course') {
        const [first, ...rest] = chunk(courseText(i.options.getString('course')));
        await i.editReply({ content: first, allowedMentions: { parse: [] } });
        for (const part of rest) await i.followUp({ content: part, allowedMentions: { parse: [] } });
        return;
      }

      if (i.commandName === 'habit') {
        const sub = i.options.getSubcommand();
        const opt = Object.fromEntries((i.options.data[0].options ?? []).map((o) => [o.name, o.value]));
        const reply = {
          add: () => addHabit(opt),
          log: () => logHabitOrSleep(opt),
          view: () => viewHabit(opt.habit, opt.range),
          list: () => habitsList(),
          edit: () => editHabit(opt.habit, opt),
          delete: () => deleteHabit(opt.habit),
        }[sub]();
        const [first, ...rest] = chunk(reply); // all habits x year can pass 2000 chars
        await i.editReply({ content: first, allowedMentions: { parse: [] } });
        for (const part of rest) await i.followUp({ content: part, allowedMentions: { parse: [] } });
        return;
      }

      if (i.commandName === 'spend' || i.commandName === 'spending') {
        const opt = Object.fromEntries((i.options.data[0].options ?? []).map((o) => [o.name, o.value]));
        const reply = {
          add: () => addSpend(opt),
          list: () => listSpending(opt.range),
          edit: () => editSpend(opt.purchase, opt),
          delete: () => deleteSpend(opt.purchase),
          undo: () => undoSpend(),
          view: () => spendingView(opt.range),
        }[i.options.getSubcommand()]();
        const [first, ...rest] = chunk(reply); // a year's list can pass 2000 chars
        await i.editReply({ content: first, allowedMentions: { parse: [] } });
        for (const part of rest) await i.followUp({ content: part, allowedMentions: { parse: [] } });
        return;
      }

      if (i.commandName === 'channel') {
        const area = i.options.getString('area');
        const clear = i.options.getBoolean('clear');
        setSetting(`channel_${area}`, clear ? null : i.channelId);
        return await i.editReply(clear ? `🔓 ${area} commands work in any channel again.` : `📌 ${area} commands now only work here (and in #everything).`);
      }

      if (i.commandName === 'groups') {
        return await i.editReply({ content: groupsCommand(i.options.getSubcommand(), i.options.getString('name') ?? '', i.options.getString('channel') ?? 'usg'), allowedMentions: { parse: [] } });
      }

      if (i.commandName === 'visualize') {
        const state = i.options.getString('state') ?? (setting('visualize') === 'on' ? 'off' : 'on');
        setSetting('visualize', state);
        return await i.editReply(state === 'on'
          ? '🗓️ Calendar grid **on**. `/calendar week` and `/calendar month` now show it.'
          : '🗓️ Calendar grid **off**. `/calendar` shows the plain list.');
      }

      if (i.commandName === 'calendar') {
        const [first, ...rest] = chunk(calendarText(i.options.getString('range'), scopeOf(i.channelId)));
        await i.editReply({ content: first, allowedMentions: { parse: [] } });
        for (const part of rest) await i.followUp({ content: part, allowedMentions: { parse: [] } });
        return;
      }

      if (i.commandName === 'scan') {
        await i.editReply('🔍 Scanning for assignments and exams…');
        return await offerScan(i, Number(i.options.getString('resource')));
      }

      if (TYPES[i.commandName]) {
        const type = TYPES[i.commandName];
        const opt = Object.fromEntries((i.options.data[0].options ?? []).map((o) => [o.name, o.value]));
        const sub = i.options.getSubcommand();
        const reply = {
          list: () => (type === 'event' ? listEvents() : listTasks(type)),
          add: () => (type === 'event' ? addEvent(opt) : addTask(type, opt)),
          edit: () => editItem(opt.item, opt),
          delete: () => deleteItem(opt.item),
        }[sub]();
        const cal = process.env.DISCORD_CHANNEL_CALENDAR; // new events also go to #calendar, if set
        if (type === 'event' && sub === 'add' && cal && cal !== i.channelId) await notify(reply, 'calendar');
        const [first, ...rest] = chunk(reply);
        await i.editReply({ content: first, allowedMentions: { parse: [] } });
        for (const part of rest) await i.followUp({ content: part, allowedMentions: { parse: [] } });
        return;
      }

      if (['finished', 'abandon'].includes(i.commandName)) {
        const opt = Object.fromEntries(i.options.data.map((o) => [o.name, o.value]));
        const reply = { finished: () => finishItem(opt.item), abandon: () => abandonItem(opt.item) }[i.commandName]();
        return await i.editReply({ content: reply, allowedMentions: { parse: [] } });
      }

      if (i.commandName === 'summary') {
        if (wa.status !== 'ready') return await connectFlow(i, { notice: '⚠️ **WhatsApp not linked.** Connect first, then run `/summary` again.' });
        // Answered in the channel it was run in; which chats it covers follows that channel
        const text = await summarizeSince(i.options.getInteger('hours') ?? 24, scopeOf(i.channelId));
        const [first, ...rest] = chunk(text);
        await i.editReply(first);
        for (const part of rest) await i.followUp(part);
      }
    } catch (err) {
      console.error(`/${i.commandName} failed:`, err);
      await i.editReply(`⚠️ /${i.commandName} failed: ${err.message}`).catch(console.error);
    }
  });

  client.login(process.env.DISCORD_BOT_TOKEN).catch((err) =>
    notify(`⚠️ Discord bot login failed: ${err.message}`, 'troubleshoot').catch(console.error));
}
