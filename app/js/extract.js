// Pull plain text out of files the writer uploads: .txt, .md, .html, .docx, .epub and .pdf.
// .docx, .epub and .pdf need a small library (kept in app/vendor), loaded only when first needed.

import { htmlToText } from './store.js';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load a helper for this file type. Check your connection.'));
    document.head.append(s);
  });
}

const JSZIP = new URL('../vendor/jszip.min.js', import.meta.url).href;
// The zip helper (Word .docx files are zips), loaded once when first needed.
export async function loadZip() { await loadScript(JSZIP); return window.JSZip; }
const PDFJS = new URL('../vendor/pdf.min.mjs', import.meta.url).href;
const PDFJS_WORKER = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;

async function docxText(buf) {
  await loadScript(JSZIP);
  const zip = await window.JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('This .docx file has no document text inside.');
  return xml.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, p => p.replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, '') + '\n\n')
    .replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}

// An ebook is a zip of web pages, with a list of the order they go in.
async function epubText(buf) {
  await loadScript(JSZIP);
  const zip = await window.JSZip.loadAsync(buf).catch(() => { throw new Error('This .epub file could not be opened. It may be damaged.'); });
  const xml = async path => { const t = await zip.file(path)?.async('string'); return t ? new DOMParser().parseFromString(t, 'text/xml') : null; };
  const all = (doc, tag) => [...(doc?.getElementsByTagNameNS('*', tag) || [])];
  const opfPath = all(await xml('META-INF/container.xml'), 'rootfile')[0]?.getAttribute('full-path');
  const opf = opfPath && await xml(opfPath);
  if (!opf) throw new Error('This .epub file has no book inside.');
  const full = href => decodeURIComponent(new URL(href, `https://x/${opfPath}`).pathname.slice(1));
  const files = new Map(all(opf, 'item').map(i => [i.getAttribute('id'), full(i.getAttribute('href') || '')]));
  const locked = new Set(all(await xml('META-INF/encryption.xml'), 'CipherReference').map(x => decodeURIComponent(x.getAttribute('URI') || '')));
  const out = [];
  for (const ref of all(opf, 'itemref')) {
    const path = files.get(ref.getAttribute('idref'));
    if (locked.has(path)) throw new Error('This ebook is locked by the shop it came from, so it cannot be read here. A copy without a lock works, or a PDF, Word or text file.');
    const page = await zip.file(path || '')?.async('string');
    if (!page) continue;
    // Tags closed in one go (<title/>) are fine in an ebook, but a web page reader would swallow what follows.
    const doc = new DOMParser().parseFromString(page.replace(/<(title|script|style|a|span|div|p|i|b|em|strong)(\s[^>]*)?\/>/gi, '<$1$2></$1>'), 'text/html');
    doc.querySelectorAll('script, style, noscript, template').forEach(x => x.remove());
    out.push([...doc.body.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, blockquote, div')]
      .filter(x => !x.querySelector('p, div, li, blockquote, h1, h2, h3, h4, h5, h6'))
      .map(x => x.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n') || doc.body.textContent.trim());
  }
  return out.filter(Boolean).join('\n\n');
}

async function pdfText(buf) {
  const lib = await import(PDFJS).catch(() => { throw new Error('Could not load a helper for this file type. Check your connection.'); });
  lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const doc = await lib.getDocument({ data: buf }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const c = await page.getTextContent();
    out += c.items.map(x => x.str + (x.hasEOL ? '\n' : ' ')).join('') + '\n\n';
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function fileToText(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) return docxText(await file.arrayBuffer());
  if (name.endsWith('.pdf')) return pdfText(await file.arrayBuffer());
  if (name.endsWith('.epub')) return epubText(await file.arrayBuffer());
  if (/\.(mobi|azw3?|kfx|kpf)$/.test(name)) throw new Error('Kindle files cannot be read here. Use an .epub, PDF, Word or text file of the book.');
  if (name.endsWith('.doc')) throw new Error('Old .doc files cannot be read. Save it as .docx or .txt and try again.');
  const text = await file.text();
  if (name.endsWith('.html') || name.endsWith('.htm')) {
    // Read as a separate, inactive document: nothing in the file loads or runs.
    const doc = new DOMParser().parseFromString(text, 'text/html');
    doc.querySelectorAll('script, style, noscript, template').forEach(x => x.remove());
    return htmlToText(doc.body.innerHTML);
  }
  return text.trim();
}

export const ACCEPT = '.txt,.md,.markdown,.html,.htm,.docx,.epub,.pdf,application/epub+zip,text/plain';
