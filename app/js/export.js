import { download, esc } from './app.js';
import { htmlToText } from './store.js';

const slug = s => (s || 'book').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'book';

export function exportBook(p, format) {
  const name = slug(p.title);
  if (format === 'json') return download(`${name}-backup.json`, JSON.stringify(p, null, 2), 'application/json');

  if (format === 'md' || format === 'txt') {
    const md = format === 'md';
    let out = md ? `# ${p.title}\n\n${p.author ? `_by ${p.author}_\n\n` : ''}` : `${p.title.toUpperCase()}\n${p.author ? 'by ' + p.author + '\n' : ''}\n`;
    p.acts.forEach(a => {
      out += md ? `## ${a.title}\n\n` : `\n${a.title.toUpperCase()}\n\n`;
      a.chapters.forEach(c => {
        out += md ? `### ${c.title}\n\n` : `${c.title}\n\n`;
        c.scenes.forEach((s, i) => {
          const t = htmlToText(s.html);
          if (!t) return;
          if (i > 0) out += md ? '\n* * *\n\n' : '\n*\n\n';
          out += t.split(/\n+/).join('\n\n') + '\n\n';
        });
      });
    });
    return download(`${name}.${format}`, out, md ? 'text/markdown' : 'text/plain');
  }

  if (format === 'docx') {
    // An HTML document that Word, Pages, LibreOffice and Google Docs open as a Word file.
    let body = `<h1 style="text-align:center">${esc(p.title)}</h1>${p.author ? `<p style="text-align:center"><i>by ${esc(p.author)}</i></p>` : ''}`;
    p.acts.forEach(a => {
      body += `<h1 style="page-break-before:always;text-align:center">${esc(a.title)}</h1>`;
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
    return download(`${name}.doc`, '﻿' + doc, 'application/msword');
  }
}
