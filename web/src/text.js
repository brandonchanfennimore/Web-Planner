// Text helpers shared by the page. Checked by ../text.check.js (npm run check).
import { createElement } from 'react';
import {
  ArrowDown, ArrowUp, Ban, Banknote, Bell, Book, BookOpen, Burger, Calendar, CalendarDays, Car, ChartBar,
  Clipboard, Eye, EyeOff, Flame, Gamepad, Gift, Hammer, Home, Hourglass, Laptop, Lightbulb, LockOpen, MessageCircle, Moon,
  NotebookPen, Package, Paperclip, Pause, Pencil, Pill, Pin, Plane, Repeat, RotateCw, Scissors, Search, Shirt, ShoppingCart,
  SkipForward, Smartphone, SprayCan, Sprout, Star, Sun, Sunrise, toSvg, Trash, TriangleAlert, Undo,
} from 'kubai-icons/line';


// The feeds hold Discord markdown, partly copied from WhatsApp (untrusted). Escape everything first,
// then turn the small subset the bot uses into HTML: **bold**, *italic*, `code`, bullet lines, line breaks.
// Discord-only syntax (<@id>, <@&id>, <#id>, <t:…>) is dropped.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const DISCORD_TAGS = /&lt;(?:@!?\d+|@&amp;\d+|#\d+|t:\d+(?::\w)?)&gt;/g;

export function renderMarkdown(text = '') {
  const codes = [];
  const html = text
    .replace(/[&<>"']/g, (c) => ESC[c])
    .replace(/`([^`\n]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`) // code is kept as typed
    .replace(DISCORD_TAGS, '')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*([^*\n]+)\*/g, '<i>$1</i>')
    .split('\n')
    .map((line) => (/^(•|-) /.test(line) ? `<span class="bullet">• ${line.slice(2)}</span>`
      : line.startsWith('-# ') ? `<small class="sub">${line.slice(3)}</small>` : line)) // -# = Discord subtext
    .join('<br>');
  return withIcons(html).replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`); // code keeps its emojis
}

// For toasts: plain text, no markdown marks or Discord tags
export const stripMarkdown = (text = '') =>
  text.replace(/<(?:@!?\d+|@&\d+|#\d+|t:\d+(?::\w)?)>/g, '').replace(/\*\*|[*`]/g, '');

// Ask bar: "/ask #usg question", "#coursework question", "question" (= #everything). /ask is optional.
export function parseAsk(input = '') {
  const m = input.trim().match(/^(?:\/ask\b\s*)?(?:#(usg|coursework|everything)\b\s*)?([\s\S]*)$/i);
  return { channel: (m[1] ?? 'everything').toLowerCase(), question: m[2].trim() };
}

// The bot's emojis, shown on the website as Kubai outline icons (Discord keeps the emojis). Not mapped: ❓ ✅ (kept by choice), 🎉 🪦 🆕 ➕
// (no outline match) and the colored dots/squares (🟢🟠🔴🟩⬛), whose color is the meaning.
const EMOJI_ICON = {
  '⚠': TriangleAlert, '📚': BookOpen, '📝': NotebookPen, '🛠': Hammer, '📦': Package,
  '💬': MessageCircle, '✏': Pencil, '🗑': Trash, '🔄': RotateCw, '📅': Calendar, '💸': Banknote, '🗓': CalendarDays, '🔥': Flame,
  '🔍': Search, '📘': Book, '📋': Clipboard, '⛔': Ban, '🛒': ShoppingCart, '🔔': Bell, '📎': Paperclip, '📌': Pin, '👀': Eye,
  '🌅': Sunrise, '☀': Sun, '⏸': Pause, '↩': Undo, '🧴': SprayCan, '🚗': Car, '🙈': EyeOff, '😴': Moon, '🔓': LockOpen,
  '🔁': Repeat, '📱': Smartphone, '📊': ChartBar, '💻': Laptop, '💡': Lightbulb, '💊': Pill, '👕': Shirt, '🏠': Home,
  '🎮': Gamepad, '🎁': Gift, '🍔': Burger, '🌱': Sprout, '⭐': Star, '⬇': ArrowDown, '⬆': ArrowUp, '✈': Plane, '✂': Scissors,
  '⏳': Hourglass, '⏭': SkipForward,
};
const EMOJI_RE = new RegExp(`(${Object.keys(EMOJI_ICON).join('|')})\uFE0F?`, 'gu');
const svgCache = {};
const iconSvg = (e) => (svgCache[e] ??= toSvg(EMOJI_ICON[e], { size: '1.15em' }).replace('class="', 'class="ico '));

// Swaps known emojis in already-escaped HTML for icon SVG (our own markup, so safe to insert)
export const withIcons = (html) => html.replace(EMOJI_RE, (_, e) => iconSvg(e));

// For toasts: plain text with the same icons, as a React node
export const iconText = (text) => createElement('span', { dangerouslySetInnerHTML: { __html: withIcons(text.replace(/[&<>"']/g, (c) => ESC[c])) } });
