// Discord bot for slash commands. (Alerts still go through the webhook in notify.js.)
// /summary [hours]  -> AI recap of the USG WhatsApp chats
// /connect [fresh]  -> relink WhatsApp: shows the QR code right in the chat
// /ask <question>   -> answers from WhatsApp (#usg), Brightspace (#coursework), or both elsewhere
// Only the app owner (you) may use them.
import { AttachmentBuilder, Client, Events, GatewayIntentBits, MessageFlags, SlashCommandBuilder } from 'discord.js';
import QRCode from 'qrcode';
import { summarizeSince, wa, connectWhatsApp } from './whatsapp.js';
import { chunk, notify } from './notify.js';
import { ask } from './ask.js';

const QR_WAIT_MIN = 3; // give up showing QR codes after this long

const COMMANDS = [
  new SlashCommandBuilder()
    .setName('summary')
    .setDescription('USG WhatsApp recap')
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
];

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
  let ownerId;

  client.once(Events.ClientReady, async () => {
    const app = await client.application.fetch();
    ownerId = app.owner?.ownerId ?? app.owner?.id; // works whether the app is owned by you or a team
    // Register per server: appears instantly (global commands can lag)
    for (const guild of client.guilds.cache.values()) await guild.commands.set(COMMANDS);
    console.log(`Discord bot online as ${client.user.tag}`);
    showStatus(wa.status);
  });

  // Status channel (a voice channel, so the name can have emoji/caps) shows WhatsApp's state.
  // Discord allows only 2 renames per 10 min: skip unchanged names, and apply only the latest wanted one.
  const STATUS_NAME = {
    ready: '🟢 WhatsApp Connected',
    qr: '🟠 WhatsApp Needs QR',
    stuck: '🔴 WhatsApp Disconnected',
    disconnected: '🔴 WhatsApp Disconnected',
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
    if (!i.isChatInputCommand()) return;
    if (i.user.id !== ownerId) {
      return i.reply({ content: '⛔ Not allowed.', flags: MessageFlags.Ephemeral });
    }
    // Discord wants an answer within 3s; real work takes longer, so show "thinking..." first.
    // Normal (not ephemeral) replies, so they stay in the channel.
    await i.deferReply();
    try {
      if (i.commandName === 'connect') return await connectFlow(i, { force: i.options.getBoolean('fresh') ?? false });

      if (i.commandName === 'ask') {
        const env = process.env;
        const scope = i.channelId === env.DISCORD_CHANNEL_WHATSAPP ? 'whatsapp' : i.channelId === env.DISCORD_CHANNEL_SCHOOL ? 'school' : 'all';
        const q = i.options.getString('question');
        const [first, ...rest] = chunk(`❓ **${q}**\n${await ask(q, scope)}`);
        await i.editReply({ content: first, allowedMentions: { parse: [] } });
        for (const part of rest) await i.followUp({ content: part, allowedMentions: { parse: [] } });
        return;
      }

      if (i.commandName === 'summary') {
        if (wa.status !== 'ready') return await connectFlow(i, { notice: '⚠️ **WhatsApp not linked.** Connect first, then run `/summary` again.' });
        const text = await summarizeSince(i.options.getInteger('hours') ?? 24);
        const usg = process.env.DISCORD_CHANNEL_WHATSAPP || process.env.DISCORD_CHANNEL_ID;
        if (i.channelId !== usg) { // always lands in #usg; elsewhere just leave a pointer
          await notify(text, 'whatsapp');
          return await i.editReply(`📋 Posted in <#${usg}>.`);
        }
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
