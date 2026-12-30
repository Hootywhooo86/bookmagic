// The credit tracker: what each AI action cost, kept on this device, plus what OpenRouter
// reports for the whole key (every device). Shown on the Account page, always.
import { idb } from './store.js';
import { state, esc } from './app.js';
import { fold } from './fold.js';

const KEY = 'costs';
const MAX = 400;
let log = null;
const ready = idb.get(KEY).then(v => { log = Array.isArray(v?.log) ? v.log : []; }).catch(() => { log = []; });

const ACTION_NAMES = {
  draft: 'Writing', spicy: 'Steamy writing', slow: 'Slow burn writing', group: 'Group steamy writing', action: 'Action writing', dark: 'Dark writing', romance: 'Romance writing', polish: 'Final polish', memory: 'Summaries', chat: 'Chat', voice: 'Voice check',
  continue: 'Continue', rewrite: 'Rewrite', whole: 'Do [notes]', say: 'Say it for me', beats: 'Write from beats',
  autopilot: 'Write my book, per scene', redo: 'Write a part again', interview: 'Codex interview', angles: 'New angles', photo: 'Describe a photo',
  'coach-study': 'Study a favorite character', 'coach-save': 'Put the coach chat on the page', fold: 'Add interview to notes', summary: 'Summarise', word: 'Find the word', fix: 'Fix everywhere', check: 'Read-through', timeline: 'Build my timeline', plan: 'Build the plan', gaps: 'Fill the gaps', love: 'Connect the love story', 'love-change': 'Change a love story', arcs: 'Suggest plot points', 'chapter-talk': 'Talk a chapter through', 'chapter-change': 'Change a chapter', tidy: 'Check my notes', rules: 'Check my rules', weave: 'Add something new', stretch: 'Change several chapters', 'stretch-ideas': 'Ideas for several chapters', pov: 'Fix who tells it', 'ready-cards': 'Draft missing scenes', 'ready-holes': 'Find plot holes', 'ready-text': 'Draft missing notes',
};
export const actionName = a => ACTION_NAMES[a] || (a ? a[0].toUpperCase() + a.slice(1) : 'AI');

export async function recordCost(e) {
  await ready;
  log.push({ t: Date.now(), ...e });
  if (log.length > MAX) log = log.slice(-MAX);
  try { await idb.set(KEY, { log }); } catch {}
  document.dispatchEvent(new CustomEvent('bm-cost'));
}

const money = n => n == null ? '' : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
const tok = n => n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n || 0);

// What OpenRouter says about the key: used today / this week / this month / ever, and what's left.
async function openRouterKey() {
  const key = state.settings?.providers?.openrouter?.apiKey;
  if (!key) return null;
  try {
    const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${key}` } });
    if (!r.ok) return { error: `OpenRouter said ${r.status}` };
    return (await r.json()).data || null;
  } catch { return { error: 'Could not reach OpenRouter' }; }
}

export function costsCard() {
  return `<section class="velvet card" id="costs-card" ${fold('costs')}><h2 class="display sm">Credits and costs</h2><p class="muted small">Loading…</p></section>`;
}

export async function fillCosts() {
  await ready;
  const card = document.getElementById('costs-card');
  if (!card) return;
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const sum = xs => xs.reduce((n, e) => n + (e.cost || 0), 0);
  const today = log.filter(e => e.t >= dayStart), month = log.filter(e => e.t >= monthStart);
  const unknown = log.some(e => e.cost == null);
  // average cost per kind of action
  const by = {};
  for (const e of log.filter(e => e.cost != null)) { const b = by[e.action] ||= { n: 0, cost: 0 }; b.n++; b.cost += e.cost; }
  const avg = Object.entries(by).sort((a, b) => b[1].cost / b[1].n - a[1].cost / a[1].n);
  const recent = log.slice(-25).reverse();
  const render = or => {
    card.innerHTML = `
      <h2 class="display sm">Credits and costs</h2>
      ${or && !or.error ? `<div class="cost-or">
        <div class="label small gold">Your OpenRouter key (all devices)</div>
        <div class="cost-stats">
          ${or.limit_remaining != null ? `<div><b>${money(or.limit_remaining)}</b><span class="muted small">left</span></div>` : ''}
          <div><b>${money(or.usage_daily || 0)}</b><span class="muted small">today</span></div>
          <div><b>${money(or.usage_weekly || 0)}</b><span class="muted small">this week</span></div>
          <div><b>${money(or.usage_monthly || 0)}</b><span class="muted small">this month</span></div>
          <div><b>${money(or.usage || 0)}</b><span class="muted small">all time</span></div>
        </div></div>` : or?.error ? `<p class="muted small">${esc(or.error)}, so the key's totals can't be shown right now.</p>` : ''}
      <div class="label small gold">On this device</div>
      <div class="cost-stats">
        <div><b>${money(sum(today))}</b><span class="muted small">today, ${today.length} action${today.length === 1 ? '' : 's'}</span></div>
        <div><b>${money(sum(month))}</b><span class="muted small">this month</span></div>
      </div>
      ${avg.length ? `<div class="label small gold">What each action costs (average)</div>
        <ul class="cost-avg">${avg.map(([a, b]) => `<li><span>${esc(actionName(a))}</span><b>${money(b.cost / b.n)}</b></li>`).join('')}</ul>` : ''}
      ${recent.length ? `<details class="cost-log"><summary class="label small">Last ${recent.length} AI actions</summary>
        <table><tbody>${recent.map(e => `<tr><td class="muted small">${new Date(e.t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td>${esc(actionName(e.action))}</td><td class="muted small">${esc(e.model || '')}</td><td class="muted small">${tok(e.in)} in · ${tok(e.out)} out${e.exact ? '' : ' (about)'}</td><td><b>${e.cost != null ? money(e.cost) : '–'}</b></td></tr>`).join('')}</tbody></table></details>`
        : '<p class="muted small">No AI actions yet on this device. Each one will show here with what it cost.</p>'}
      ${unknown ? `<p class="muted small">Only OpenRouter reports exact prices. For other providers you see the size of each request (tokens); check their own dashboard for the cost.</p>` : ''}`;
  };
  render(null);
  const or = await openRouterKey();
  if (document.body.contains(card)) render(or);
}
document.addEventListener('bm-cost', () => { if (document.getElementById('costs-card')) fillCosts(); });
