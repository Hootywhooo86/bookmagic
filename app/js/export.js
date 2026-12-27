import { download, esc, toast } from './app.js';
import { htmlToText, bookSections } from './store.js';
import { buildDocx, DOCX_MIME } from './docx.js';
import { buildEpub } from './epub.js';

const slug = s => (s || 'book').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'book';

export async function exportBook(p, format) {
  if (format === 'epub') {
    try { download(`${slug(p.title)}.epub`, await buildEpub(p)); }
    catch (e) { toast(e.message || 'Could not make the ePub.', 'error'); }
    return;
  }
  if (format === 'docx') {
    try { download(`${slug(p.title)}.docx`, new Blob([await buildDocx(p)], { type: DOCX_MIME })); }
    catch (e) { const f = buildExport(p, 'doc'); download(f.filename, f.content, f.mime); }
    return;
  }
  const f = buildExport(p, format);
  if (f) download(f.filename, f.content, f.mime);
}

// The file for a format, without downloading it (Google Drive uploads reuse this).
export function buildExport(p, format) {
  const name = slug(p.title);
  if (format === 'json') return { filename: `${name}-backup.json`, content: JSON.stringify(p, null, 2), mime: 'application/json' };

  if (format === 'md' || format === 'txt') {
    const md = format === 'md';
    let out = md ? `# ${p.title}\n\n${p.author ? `_by ${p.author}_\n\n` : ''}` : `${p.title.toUpperCase()}\n${p.author ? 'by ' + p.author + '\n' : ''}\n`;
    bookSections(p).forEach(a => {
      if (a.title) out += md ? `## ${a.title}\n\n` : `\n${a.title.toUpperCase()}\n\n`;
      a.chapters.forEach(c => {
        out += md ? `${a.title ? '###' : '##'} ${c.title}\n\n` : `${c.title}\n\n`;
        c.scenes.forEach((s, i) => {
          const t = htmlToText(s.html);
          if (!t) return;
          if (i > 0) out += md ? '\n* * *\n\n' : '\n*\n\n';
          out += t.split(/\n+/).join('\n\n') + '\n\n';
        });
      });
    });
    return { filename: `${name}.${format}`, content: out, mime: md ? 'text/markdown' : 'text/plain' };
  }

  if (format === 'doc') {
    // Fallback when the .docx helper can't load (offline): an HTML document that Word, Pages, LibreOffice and Google Docs open as a Word file.
    let body = `<h1 style="text-align:center">${esc(p.title)}</h1>${p.author ? `<p style="text-align:center"><i>by ${esc(p.author)}</i></p>` : ''}`;
    bookSections(p).forEach(a => {
      if (a.title) body += `<h1 style="page-break-before:always;text-align:center">${esc(a.title)}</h1>`;
      a.chapters.forEach(c => {
        body += `<h2 style="page-break-before:always">${esc(c.title)}</h2>`;
        c.scenes.filter(s => htmlToText(s.html)).forEach((s, i) => {
          if (i > 0) body += '<p style="text-align:center">*</p>';
          body += s.html;
        });
      });
    });
    const doc = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${esc(p.title)}</title>
<style>body{font-family:"Times New Roman",serif;font-size:12pt;line-height:2}p{margin:0;text-indent:.5in}h1,h2{font-weight:normal}</style></head><body>${body}</body></html>`;
    return { filename: `${name}.doc`, content: '﻿' + doc, mime: 'application/msword' };
  }
}
