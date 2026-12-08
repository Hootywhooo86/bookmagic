// Plain-language guides shown at the top of each page. Each can be closed, and stays closed.
import { state, esc, persistSettings } from './app.js';

export function howBox(key, title, steps, { always = false } = {}) {
  const dismissed = state.settings.dismissed || [];
  if (!always && dismissed.includes(key)) return `<button class="how-again link-btn" data-how-show="${key}">? How does this page work</button>`;
  return `
  <div class="how velvet" data-how="${key}">
    <div class="how-head"><span class="label gold">${esc(title)}</span>${always ? '' : `<button class="btn-ghost label" data-how-hide="${key}">Got it, hide this</button>`}</div>
    <ol>${steps.map(s => `<li>${s}</li>`).join('')}</ol>
  </div>`;
}

export async function handleHowClick(e, rerender) {
  const hide = e.target.closest('[data-how-hide]');
  const show = e.target.closest('[data-how-show]');
  if (!hide && !show) return false;
  const list = state.settings.dismissed ||= [];
  if (hide) list.push(hide.dataset.howHide);
  else state.settings.dismissed = list.filter(k => k !== show.dataset.howShow);
  await persistSettings();
  rerender();
  return true;
}
