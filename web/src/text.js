// Text helpers shared by the page. Checked by ../text.check.js (npm run check).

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
    .map((line) => (/^(•|-) /.test(line) ? `<span class="bullet">• ${line.slice(2)}</span>` : line))
    .join('<br>');
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}

// For toasts: plain text, no markdown marks or Discord tags
export const stripMarkdown = (text = '') =>
  text.replace(/<(?:@!?\d+|@&\d+|#\d+|t:\d+(?::\w)?)>/g, '').replace(/\*\*|[*`]/g, '');

// Ask bar: "/ask #usg question", "#coursework question", "question" (= #everything). /ask is optional.
export function parseAsk(input = '') {
  const m = input.trim().match(/^(?:\/ask\b\s*)?(?:#(usg|coursework|everything)\b\s*)?([\s\S]*)$/i);
  return { channel: (m[1] ?? 'everything').toLowerCase(), question: m[2].trim() };
}
