import { popupBook, mountPopup, LOGO } from '../app/js/popup.js';
import { demoBook, visitorBook, idFor as visitorId } from './demo.js';

const $ = s => document.querySelector(s);
document.querySelectorAll('[data-logo]').forEach(el => { el.innerHTML = LOGO; });

function show(p, openNow) {
  $('#show').innerHTML = popupBook(p);
  mountPopup($('#show'), p, { openNow, demo: true });
}
show(demoBook(), true);

$('#try').addEventListener('submit', e => {
  e.preventDefault();
  const names = $('#who').value.split(/,|\band\b|&/i).map(n => n.trim().slice(0, 40)).filter(Boolean);
  const what = $('#what').value.trim().slice(0, 300);
  if (!names.length || !what) { $('#try-note').textContent = 'Give it at least one name and a line about what happens.'; return; }
  $('#try-note').textContent = '';
  // Everybody typed in "Who is in it" is there, whether or not the sentence names them.
  const p = visitorBook(names, what);
  p.acts[0].chapters[0].scenes.push(...names.slice(1, 6).map(n => ({ id: n, title: '', summary: '', pov: visitorId(n), words: 0, html: '' })));
  show(p, true);
  $('#show').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
});
