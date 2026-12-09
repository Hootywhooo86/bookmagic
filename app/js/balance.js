// Balance check: is one love interest hogging the book? One column per POV character, with the
// love interests who show up in that character's scenes: how many words their scenes take up,
// scenes, steamy scenes and the last chapter they were in, plus gentle warnings.
import { state, esc, fmt, featureOn } from './app.js';
import { htmlToText } from './store.js';
import { countMentions } from './codex.js';
import { lovers, chaptersOf } from './relations.js';

const COLORS = ['#b0763f', '#6f8fb3', '#a8577a', '#5e9a78', '#8a6bb8', '#c49a3c', '#4f9aa6', '#b86a5a', '#7d8a45', '#9a6f9e'];

export const balanceButton = () => featureOn('balance') ? `<button class="balance-btn" data-balance title="How much of the book does each love interest get?">⚖ Balance</button>` : '';

function columns(p, chapterId) {
  const chs = chaptersOf(p);
  const chIndex = new Map(chs.map((c, i) => [c.id, i]));
  const rows = [];
  chs.forEach(c => c.scenes.forEach(s => rows.push({ c, s, text: (s.summary || '') + '\n' + htmlToText(s.html) })));
  const ls = lovers(p);
  const color = new Map(ls.map((e, i) => [e.id, COLORS[i % COLORS.length]]));
  const povs = p.codex.filter(e => e.type === 'character' && rows.some(r => r.s.pov === e.id) && (e.role === 'pov' || !e.love));
  const cols = povs.length > 1 || (povs.length === 1 && rows.some(r => r.s.pov && r.s.pov !== povs[0].id))
    ? povs.map(e => ({ who: e, rows: rows.filter(r => r.s.pov === e.id) }))
    : [{ who: povs[0] || null, rows }];
  return cols.map(col => {
    const inScope = chapterId ? col.rows.filter(r => r.c.id === chapterId) : col.rows;
    const withText = col.rows.filter(r => r.s.words);
    const lastCh = withText.length ? chIndex.get(withText[withText.length - 1].c.id) : -1;
    const people = ls.filter(l => l.id !== col.who?.id).map(l => {
      const here = r => r.s.pov === l.id || countMentions(l, r.text) > 0;
      const mine = inScope.filter(here);
      const ever = col.rows.filter(here);
      const last = ever.length ? ever[ever.length - 1].c : null;
      return {
        l, color: color.get(l.id),
        words: mine.reduce((n, r) => n + (r.s.words || 0), 0),
        scenes: mine.length,
        steamy: mine.filter(r => r.s.spicy).length,
        last, gap: last ? lastCh - chIndex.get(last.id) : null,
        assigned: l.loveFor === col.who?.id,
      };
    }).filter(x => x.scenes || x.last || x.assigned);
    const total = people.reduce((n, x) => n + x.words, 0);
    people.forEach(x => { x.share = total ? x.words / total : 0; });
    people.sort((a, b) => b.words - a.words);
    const notes = [];
    if (!chapterId && people.length >= 2) {
      const fair = 1 / people.length;
      for (const x of people) if (x.share > Math.max(fair * 2, 0.5) && people.length >= 3) notes.push(`${x.l.name} is getting a lot more page time than the others.`);
      for (const x of people) if (x.gap != null && x.gap >= 3) notes.push(`${x.l.name} hasn't shown up since ${x.last.title}.`);
      for (const x of people) if (!x.last && x.assigned) notes.push(`${x.l.name} hasn't appeared yet.`);
    }
    return { who: col.who, people, total, notes };
  });
}

export function openBalance(p, chapterId) {
  document.getElementById('balance-pop')?.remove();
  const pop = document.createElement('div');
  pop.id = 'balance-pop';
  pop.className = 'modal-back';
  let scope = state.ui.balanceScope || 'book';
  const ch = chaptersOf(p).find(c => c.id === chapterId);
  const draw = () => {
    const cols = columns(p, scope === 'chapter' ? chapterId : null);
    const any = cols.some(c => c.people.length);
    pop.innerHTML = `
      <div class="modal velvet balance" role="dialog" aria-label="Balance check">
        <div class="row-between">
          <h2 class="display sm">Balance</h2>
          <div class="seg"><button class="${scope === 'book' ? 'on' : ''}" data-scope="book">Whole book</button><button class="${scope === 'chapter' ? 'on' : ''}" data-scope="chapter">This chapter</button></div>
          <button class="btn-ghost label" data-close>Close</button>
        </div>
        <p class="muted small">${scope === 'chapter' && ch ? `${esc(ch.title)} only. ` : ''}Bar width is each love interest's share of the words in the scenes they're in.</p>
        ${!lovers(p).length ? `<p>No love interests yet. In the Codex, open a character and tick <b>Love interest</b> (or set them up on the Relationships page), and they'll show up here.</p>` : !any ? '<p class="muted">None of your love interests appear in these scenes yet.</p>' : `
        <div class="bal-cols">${cols.map(c => `
          <div class="bal-col">
            <div class="label gold">${c.who ? esc(c.who.name) + "'s chapters" : 'Whole book'}</div>
            ${c.people.length ? `<div class="bal-bar">${c.people.map(x => x.share ? `<span style="width:${(x.share * 100).toFixed(1)}%;background:${x.color}" title="${esc(x.l.name)} ${Math.round(x.share * 100)}%"></span>` : '').join('')}</div>
            <ul class="bal-list">${c.people.map(x => `
              <li><span class="dot" style="background:${x.color}"></span><b>${esc(x.l.name)}</b> <span class="muted small">${Math.round(x.share * 100)}%</span>
                <div class="small muted">${fmt(x.words)} words · ${x.scenes} scene${x.scenes === 1 ? '' : 's'} · ${x.steamy} steamy${x.last ? ` · last in ${esc(x.last.title)}` : ' · not yet'}</div></li>`).join('')}
            </ul>${c.notes.map(n => `<p class="bal-note small">⚑ ${esc(n)}</p>`).join('')}` : '<p class="muted small">No love interests in these scenes yet.</p>'}
          </div>`).join('')}
        </div>`}
        <p class="muted small">Switch this off in Account &gt; Features.</p>
      </div>`;
  };
  draw();
  pop.addEventListener('click', e => {
    if (e.target === pop || e.target.closest('[data-close]')) return pop.remove();
    const s = e.target.closest('[data-scope]');
    if (s) { scope = state.ui.balanceScope = s.dataset.scope; draw(); }
  });
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { pop.remove(); document.removeEventListener('keydown', esc); } });
  document.body.append(pop);
}
