// ePub export: a standard EPUB 3 book (with an EPUB 2 table of contents too, for older readers).
// Kindle takes ePub directly (Send to Kindle, and Amazon KDP for publishing), as do Apple Books,
// Kobo and Google Play Books.
import { htmlToText, bookSections } from './store.js';
import { loadZip } from './extract.js';

const x = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Editor HTML to clean XHTML: only simple text formatting survives.
function toXhtml(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  const ALLOWED = { P: 'p', B: 'b', STRONG: 'strong', I: 'i', EM: 'em', U: 'u', BR: 'br', BLOCKQUOTE: 'blockquote', H1: 'h3', H2: 'h3', H3: 'h3', UL: 'ul', OL: 'ol', LI: 'li', S: 's', SUB: 'sub', SUP: 'sup' };
  const walk = node => [...node.childNodes].map(n => {
    if (n.nodeType === 3) return x(n.nodeValue);
    if (n.nodeType !== 1) return '';
    if (n.classList?.contains('scene-break') || n.tagName === 'HR') return '<p class="break">* * *</p>';
    const tag = ALLOWED[n.tagName];
    if (tag === 'br') return '<br/>';
    const inner = walk(n);
    if (!tag) return n.tagName === 'DIV' ? `<p>${inner}</p>` : inner;
    return `<${tag}>${inner}</${tag}>`;
  }).join('');
  let out = walk(doc.body.firstChild);
  // stray text outside paragraphs
  if (out && !/^\s*</.test(out)) out = `<p>${out}</p>`;
  return out;
}

const page = (title, body, lang) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="UTF-8"/><title>${x(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>${body}</body></html>`;

const CSS = `body{font-family:serif;line-height:1.5;margin:0 5%}
h1,h2{text-align:center;font-weight:normal;margin:2em 0 1.5em;page-break-before:always}
h1.title{font-size:2em;margin-top:30%}
p{margin:0;text-indent:1.5em;text-align:justify}
h1+p,h2+p,p.break+p,.first{text-indent:0}
p.break{text-align:center;text-indent:0;margin:1em 0}
p.author{text-align:center;text-indent:0;font-style:italic}
blockquote{margin:1em 2em;font-style:italic}`;

export async function buildEpub(p) {
  const JSZip = await loadZip();
  const zip = new JSZip();
  const lang = (navigator.language || 'en').slice(0, 2);
  const id = `urn:uuid:${(p.id + '00000000000000000000000000000000').replace(/[^a-z0-9]/gi, '').slice(0, 32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')}`;
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  zip.file('OEBPS/style.css', CSS);
  zip.file('OEBPS/title.xhtml', page(p.title, `<h1 class="title">${x(p.title)}</h1>${p.author ? `<p class="author">${x(p.author)}</p>` : ''}`, lang));

  const showActs = p.acts.length > 1;
  const files = [];   // { file, title, level }
  let n = 0;
  for (const a of bookSections(p)) {
    const chs = a.chapters.filter(c => c.scenes.some(s => htmlToText(s.html)));
    if (!chs.length) continue;
    if (showActs && a.title) {
      const f = `part${++n}.xhtml`;
      zip.file(`OEBPS/${f}`, page(a.title, `<h1>${x(a.title)}</h1>`, lang));
      files.push({ file: f, title: a.title, level: 1 });
    }
    for (const c of chs) {
      const f = `chapter${++n}.xhtml`;
      const body = c.scenes.filter(s => htmlToText(s.html)).map(s => toXhtml(s.html)).join('<p class="break">* * *</p>');
      zip.file(`OEBPS/${f}`, page(c.title, `<h2>${x(c.title)}</h2>${body}`, lang));
      files.push({ file: f, title: c.title, level: showActs && a.title ? 2 : 1, flat: true });
    }
  }
  if (!files.length) throw new Error('There is no text to export yet.');

  // Table of contents (EPUB 3 nav), nested under parts when the book has acts.
  let nav = '<ol>', open = false;
  for (const f of files) {
    if (f.level === 1) { if (open) nav += '</ol></li>'; open = false; nav += `<li><a href="${f.file}">${x(f.title)}</a>`; if (!f.flat) { nav += '<ol>'; open = true; } else nav += '</li>'; }
    else nav += `<li><a href="${f.file}">${x(f.title)}</a></li>`;
  }
  if (open) nav += '</ol></li>';
  nav += '</ol>';
  // Empty inner lists aren't allowed: drop them.
  nav = nav.replace(/<ol><\/ol>/g, '');
  zip.file('OEBPS/nav.xhtml', page('Contents', `<nav epub:type="toc" id="toc"><h1>Contents</h1>${nav}</nav><nav epub:type="landmarks" hidden=""><ol><li><a epub:type="bodymatter" href="${files[0].file}">Start</a></li></ol></nav>`, lang));
  zip.file('OEBPS/toc.ncx', `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${id}"/></head><docTitle><text>${x(p.title)}</text></docTitle><navMap>${files.map((f, i) => `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${x(f.title)}</text></navLabel><content src="${f.file}"/></navPoint>`).join('')}</navMap></ncx>`);
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">${id}</dc:identifier><dc:title>${x(p.title)}</dc:title><dc:language>${lang}</dc:language>${p.author ? `<dc:creator>${x(p.author)}</dc:creator>` : ''}<meta property="dcterms:modified">${modified}</meta></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="style.css" media-type="text/css"/><item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>${files.map((f, i) => `<item id="c${i + 1}" href="${f.file}" media-type="application/xhtml+xml"/>`).join('')}</manifest>
<spine toc="ncx"><itemref idref="title"/><itemref idref="nav" linear="no"/>${files.map((f, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine>
</package>`);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip', compression: 'DEFLATE' });
}
