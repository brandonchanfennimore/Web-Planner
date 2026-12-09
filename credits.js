// /credits -> about how much Anthropic API credit is left.
// Anthropic has no API for the remaining balance, so: balance you typed in .env (API_CREDIT, as of API_CREDIT_SINCE)
// minus what the Admin API cost report says you've spent since then. Update both after every top-up.
// ponytail: estimate only; drifts with auto-reload or same-day spend before API_CREDIT_SINCE. Console billing page is the truth.

const URL_BASE = 'https://api.anthropic.com/v1/organizations/cost_report';

// cost_report pages -> dollars. `amount` is in cents as a decimal string ("123.45" = $1.2345).
export const spentDollars = (pages) =>
  pages.flatMap((p) => p.data).flatMap((b) => b.results).reduce((sum, r) => sum + Number(r.amount), 0) / 100;

async function costPages(since) {
  const pages = [];
  let page = null;
  do {
    const q = new URLSearchParams({ starting_at: since, bucket_width: '1d', limit: '31' });
    if (page) q.set('page', page);
    const res = await fetch(`${URL_BASE}?${q}`, {
      headers: { 'x-api-key': process.env.ANTHROPIC_ADMIN_KEY, 'anthropic-version': '2023-06-01' },
    });
    if (!res.ok) throw new Error(`cost report ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    pages.push(body);
    page = body.has_more ? body.next_page : null;
  } while (page);
  return pages;
}

export async function creditsText() {
  const { ANTHROPIC_ADMIN_KEY, API_CREDIT, API_CREDIT_SINCE } = process.env;
  if (!ANTHROPIC_ADMIN_KEY || !API_CREDIT || !API_CREDIT_SINCE)
    return '⚠️ Set `ANTHROPIC_ADMIN_KEY`, `API_CREDIT` and `API_CREDIT_SINCE` in `.env` first (see `.env.example`).';
  const since = new Date(`${API_CREDIT_SINCE}T00:00:00Z`);
  if (isNaN(since)) return '⚠️ `API_CREDIT_SINCE` must look like 2026-12-08.';
  const spent = spentDollars(await costPages(since.toISOString()));
  const left = Number(API_CREDIT) - spent;
  const $ = (n) => `$${n.toFixed(2)}`;
  return `💳 **≈ ${$(left)} left**\nStarted with ${$(Number(API_CREDIT))} on ${API_CREDIT_SINCE}, spent ${$(spent)} since.\n` +
    '-# Estimate. Exact balance: console.anthropic.com → Settings → Billing.';
}

// Self-check: node credits.js
if (import.meta.url === `file://${process.argv[1]}`) {
  const { strict: assert } = await import('node:assert');
  const pages = [
    { data: [{ results: [{ amount: '123.45' }, { amount: '76.55' }] }, { results: [] }] },
    { data: [{ results: [{ amount: '50' }] }] },
  ];
  assert.equal(spentDollars(pages), 2.5);
  console.log('ok');
  if (process.env.ANTHROPIC_ADMIN_KEY) console.log(await creditsText());
}
