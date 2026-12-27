// Pull plain text out of files the writer uploads: .txt, .md, .html, .docx and .pdf.
// .docx and .pdf need a small library (kept in app/vendor), loaded only when first needed.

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

export const ACCEPT = '.txt,.md,.markdown,.html,.htm,.docx,.pdf,text/plain';
