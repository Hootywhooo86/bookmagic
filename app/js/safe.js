// Books can come from files other people made, so nothing in them is trusted.
// 1. Scene text keeps its formatting (paragraphs, bold, italics...) and loses everything else.
// 2. Files whose hidden fields (ids, colours, types) hold code are turned away.
// The Content-Security-Policy in index.html is the second lock: even if something slipped past here,
// the browser refuses to run any script that isn't one of Bookmagic's own files.

const KEEP = new Set(['P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'SPAN', 'SUB', 'SUP', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'HR', 'UL', 'OL', 'LI']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'NOSCRIPT', 'SVG', 'MATH', 'TEXTAREA', 'SELECT', 'TITLE', 'XMP', 'NOEMBED', 'NOFRAMES', 'PLAINTEXT']);
const STYLES = ['font-weight', 'font-style', 'text-decoration', 'text-align'];
const PLAIN = /^(?:[^<]|<\/?(?:p|div|br|b|i|em|strong|u|s)\s*\/?>|<p class="scene-break">)*$/i;

function tidy(node) {
  for (const el of [...node.children]) {
    const tag = el.tagName.toUpperCase();
    if (DROP.has(tag)) { el.remove(); continue; }
    tidy(el);
    if (!KEEP.has(tag)) { el.replaceWith(...el.childNodes); continue; }
    const style = STYLES.map(k => [k, el.style?.getPropertyValue(k)]).filter(([, v]) => v && /^[\w\s-]+$/.test(v)).map(([k, v]) => `${k}: ${v}`).join('; ');
    const sceneBreak = el.classList.contains('scene-break');
    for (const a of [...el.attributes]) el.removeAttribute(a.name);
    if (style) el.setAttribute('style', style);
    if (sceneBreak) el.className = 'scene-break';
  }
}

export function cleanHtml(html) {
  html = String(html ?? '');
  if (PLAIN.test(html)) return html; // ordinary scenes come back untouched
  const t = document.createElement('template'); // nothing inside a template loads or runs
  t.innerHTML = html;
  tidy(t.content);
  return t.innerHTML;
}

const HTML_KEYS = new Set(['html', 'prevHtml']);
const NUMBER_KEYS = new Set(['words', 'bookNo', 'daily', 'total', 'created', 'updated', 'chapterGoal', 'pages']);
const CODE_KEY = /^(?:id|pov|type|kind|status|colou?r|date|day)$|Ids?$/;
const PICTURE = /^data:image\/(?:png|jpe?g|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=\s]*$/i;
const BAD = /[<>"]/;

export class UnsafeFileError extends Error {}

// Goes over everything in a book (or a whole backup), in place, and returns it.
export function cleanBook(data) {
  const refuse = () => { throw new UnsafeFileError('this file has hidden code in it, so Bookmagic did not open it. Ask whoever sent it for a fresh export.'); };
  const walk = o => {
    for (const k of Object.keys(o)) {
      if (!Array.isArray(o) && BAD.test(k)) refuse();
      const v = o[k];
      if (HTML_KEYS.has(k)) o[k] = v == null ? v : cleanHtml(v);
      else if (k === 'images' && Array.isArray(v)) { o[k] = v.filter(im => im && PICTURE.test(im.data || '')); walk(o[k]); }
      else if (v && typeof v === 'object') walk(v);
      else if (typeof v === 'string') {
        if (NUMBER_KEYS.has(k)) o[k] = Number(v) || 0;
        else if (CODE_KEY.test(k) && BAD.test(v)) refuse();
      }
    }
  };
  if (data && typeof data === 'object') walk(data);
  return data;
}
