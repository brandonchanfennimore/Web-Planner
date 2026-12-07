// Self-check for src/text.js: npm run check (in web/)
import assert from 'node:assert/strict';
import { parseAsk, renderMarkdown, stripMarkdown } from './src/text.js';

assert.deepEqual(parseAsk('/ask #usg when is the meeting?'), { channel: 'usg', question: 'when is the meeting?' });
assert.deepEqual(parseAsk('#Coursework hw due?'), { channel: 'coursework', question: 'hw due?' });
assert.deepEqual(parseAsk('#everything hi'), { channel: 'everything', question: 'hi' });
assert.deepEqual(parseAsk('what is due'), { channel: 'everything', question: 'what is due' });
assert.deepEqual(parseAsk('/ask what is due'), { channel: 'everything', question: 'what is due' });
assert.deepEqual(parseAsk('  /ask   #usg   x  '), { channel: 'usg', question: 'x' });

// WhatsApp text is untrusted: never becomes HTML
assert.equal(renderMarkdown('<img src=x onerror=alert(1)>').includes('<img'), false);
assert.equal(renderMarkdown('a "b" & \'c\''), 'a &quot;b&quot; &amp; &#39;c&#39;');
assert.equal(renderMarkdown('**hi** <@123> `x`'), '<b>hi</b>  <code>x</code>');
assert.equal(renderMarkdown('*it* <#99> <@&5> <t:1700000000:R>'), '<i>it</i>   ');
assert.equal(renderMarkdown('**For you**\n• one\n- two'), '<b>For you</b><br><span class="bullet">• one</span><br><span class="bullet">• two</span>');
assert.equal(renderMarkdown('`**not bold**`'), '<code>**not bold**</code>');

assert.equal(stripMarkdown('✅ Added **HW5** `x` *y*'), '✅ Added HW5 x y');
console.log('text ok');
