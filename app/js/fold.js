// Sections that open and close. Mark any section with ${fold('some-id')} and it gets an arrow in its heading:
// ▾ opens it, ▴ closes it down to the heading. What was left open or closed is remembered on this device.
// The first child of the section is its heading and stays visible; everything else is hidden by app.css.
const KEY = 'bm-folds';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* storage blocked: folds last until the page closes */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* same */ } };

/** Attributes for a section. open: how it starts before anyone has clicked its arrow. */
export function fold(id, { open = true } = {}) {
  return `data-fold="${id}"${(saved[id] ?? open) ? '' : ' data-folded'}`;
}

/** Open a section from code, for buttons that lead to it or put something in it. Works before or after it is drawn. */
export function openFold(id) {
  saved[id] = true; save();
  document.querySelectorAll('[data-fold]').forEach(el => { if (el.dataset.fold === id) show(el, true); });
}

/** The "Open all / Close all" line for the top of a page. */
export const foldAll = () => '<div class="fold-all small"><button class="link-btn" data-fold-all="open">Open all sections</button><button class="link-btn" data-fold-all="close">Close all sections</button></div>';

const HEADS = 'h2, .label, .lbl';
function headOf(el) {
  if (el.matches('.plan-ch')) return el.querySelector('.plan-ch-title'); // a book marker can sit above it
  const first = el.firstElementChild;
  return !first || first.matches(HEADS + ', .t-row') ? first : first.querySelector(HEADS) || first;
}

function show(el, open) {
  el.toggleAttribute('data-folded', !open);
  const b = headOf(el)?.querySelector(':scope > .fold-btn');
  if (b) label(b, open);
}
function label(b, open) {
  b.textContent = open ? '▴' : '▾';
  b.title = open ? 'Close this section' : 'Open this section';
  b.setAttribute('aria-label', b.title);
  b.setAttribute('aria-expanded', String(open));
}

// Pages redraw themselves often, so arrows are added whenever a new section appears (before it is painted).
function addArrows() {
  document.querySelectorAll('[data-fold]').forEach(el => {
    const head = headOf(el);
    if (!head || head.querySelector(':scope > .fold-btn')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fold-btn';
    label(b, !el.hasAttribute('data-folded'));
    head.classList.add('fold-head');
    head.prepend(b);
  });
}

export function startFolds(root) {
  new MutationObserver(addArrows).observe(root, { childList: true, subtree: true });
  addArrows();
  document.addEventListener('click', e => {
    const all = e.target.closest('[data-fold-all]');
    if (all) {
      const open = all.dataset.foldAll === 'open';
      document.querySelectorAll('#main [data-fold]').forEach(el => { saved[el.dataset.fold] = open; show(el, open); });
      save();
      return;
    }
    const arrow = e.target.closest('.fold-btn');
    // The words of a heading work too, except where clicking them already does something (rename, drag).
    const words = !arrow && e.target.closest('.fold-head:not(.plan-ch-title, .t-row)');
    if (!arrow && (!words || e.target.closest('button, a, input, select, textarea'))) return;
    const el = (arrow || words).closest('[data-fold]');
    e.preventDefault(); e.stopPropagation();
    const open = el.hasAttribute('data-folded');
    saved[el.dataset.fold] = open; save();
    show(el, open);
  }, true);
}
