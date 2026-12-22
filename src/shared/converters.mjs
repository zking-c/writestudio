// src/shared/converters.mjs
// Pure Markdown, HTML, CSV, stats, and export converters.

import { decodeHtmlEntities, escHtml, sanitizeColor, sanitizeHtml, sanitizeImageSrc, sanitizeUrl } from './sanitize.mjs';
import { DOCUMENT_FONTS } from './schema.mjs';

export function htmlToText(html) {
  return decodeHtmlEntities(
    String(html ?? '')
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  ).replace(/\n{3,}/g, '\n\n').trim();
}

export function getTextStats(plainText) {
  const text = String(plainText ?? '');
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const chars = text.length;
  const paragraphs = trimmed ? trimmed.split(/\n+/).filter(p => p.trim().length > 0).length : 0;
  const readingTimeMin = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
  return { words, chars, paragraphs, readingTimeMin };
}

export function mdToHtml(md) {
  const codeBlocks = [];
  let text = String(md ?? '').replace(/\r\n/g, '\n');

  text = text.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, (_, code) => {
    const token = `\u0000CODE${codeBlocks.length}\u0000`;
    codeBlocks.push(`<pre><code>${escHtml(code.replace(/\n$/, ''))}</code></pre>`);
    return `\n${token}\n`;
  });

  const formatInline = (line) => {
    const inlineCodes = [];
    let s = line.replace(/`([^`]+)`/g, (_, code) => {
      const token = `\u0000IC${inlineCodes.length}\u0000`;
      inlineCodes.push(`<code>${escHtml(code)}</code>`);
      return token;
    });
    s = escHtml(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, url) => {
      const safe = sanitizeImageSrc(url);
      return safe ? `<img src="${escHtml(safe)}" alt="${alt}" style="max-width:100%;border-radius:6px">` : '';
    });
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
      const safe = sanitizeUrl(url);
      return safe ? `<a href="${escHtml(safe)}" rel="noopener noreferrer">${label}</a>` : label;
    });
    s = s
      .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/~~(.+?)~~/g, '<del>$1</del>');
    return s.replace(/\u0000IC(\d+)\u0000/g, (_, i) => inlineCodes[Number(i)]);
  };

  const lines = text.split('\n');
  const out = [];
  let listType = null;
  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    const codeMatch = trimmed.match(/^\u0000CODE(\d+)\u0000$/);
    if (codeMatch) {
      closeList();
      out.push(codeBlocks[Number(codeMatch[1])]);
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      closeList();
      const level = hMatch[1].length;
      out.push(`<h${level}>${formatInline(hMatch[2])}</h${level}>`);
      continue;
    }
    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      closeList();
      out.push('<hr>');
      continue;
    }
    const bqMatch = trimmed.match(/^>\s?(.*)$/);
    if (bqMatch) {
      closeList();
      out.push(`<blockquote>${formatInline(bqMatch[1])}</blockquote>`);
      continue;
    }
    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (listType !== 'ul') {
        closeList();
        out.push('<ul>');
        listType = 'ul';
      }
      out.push(`<li>${formatInline(ulMatch[1])}</li>`);
      continue;
    }
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listType !== 'ol') {
        closeList();
        out.push('<ol>');
        listType = 'ol';
      }
      out.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }
    closeList();
    out.push(`<p>${formatInline(trimmed)}</p>`);
  }
  closeList();
  return sanitizeHtml(out.join(''));
}

export function htmlToMd(html) {
  let md = sanitizeHtml(html)
    .replace(/<pre><code>([\s\S]*?)<\/code><\/pre>/gi, (_, c) => `\n\`\`\`\n${decodeHtmlEntities(c)}\n\`\`\`\n\n`)
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '# $1\n\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '## $1\n\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '### $1\n\n')
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '#### $1\n\n')
    .replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, '##### $1\n\n')
    .replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, '###### $1\n\n')
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<(del|s)[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => `> ${inner.trim()}\n\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<\/(ul|ol)>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n---\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(md).replace(/\n{3,}/g, '\n\n').trim();
}

export function extractBodyHtml(rawHtml) {
  const src = String(rawHtml ?? '');
  const bodyMatch = src.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return sanitizeHtml(bodyMatch ? bodyMatch[1] : src);
}

export function parseCsv(input, separator = ',') {
  const text = String(input ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === separator) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some(cell => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(cell => cell.length > 0)) rows.push(row);
  if (!rows.length) return { headers: ['Spalte A'], rows: [['']] };

  const headers = rows[0].map((h, i) => h || `Spalte ${i + 1}`);
  const dataRows = rows.slice(1).map(r => {
    const padded = r.slice(0, headers.length);
    while (padded.length < headers.length) padded.push('');
    return padded;
  });
  return { headers, rows: dataRows.length ? dataRows : [Array(headers.length).fill('')] };
}

function csvEscape(cell) {
  let text = htmlToText(cell);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function serializeCsv(table) {
  const headers = Array.isArray(table?.headers) ? table.headers : [];
  const rows = Array.isArray(table?.rows) ? table.rows : [];
  return [
    headers.map(csvEscape).join(','),
    ...rows.map(r => headers.map((_, i) => csvEscape(r?.[i] ?? '')).join(','))
  ].join('\n');
}

export function extractReferencedFontIds(doc) {
  const ids = new Set();
  const docFont = doc?.data?.font;
  if (typeof docFont === 'string' && /^fnt_[a-f0-9]{12}$/i.test(docFont)) ids.add(docFont.toLowerCase());
  const html = String(doc?.data?.html || '');
  for (const m of html.matchAll(/ws-(fnt_[a-f0-9]{12})/gi)) ids.add(m[1].toLowerCase());
  return [...ids];
}

export function buildExportHtml(doc, { wordCompatible = false, customFonts = [], embeddedFontCss = '' } = {}) {
  const title = escHtml(doc?.name || 'Dokument');
  const fontId = doc?.data?.font;
  const builtIn = DOCUMENT_FONTS.find(f => f.id === fontId);
  const custom = !builtIn && Array.isArray(customFonts) ? customFonts.find(f => f.id === fontId) : null;
  const bodyFont = builtIn
    ? builtIn.css
    : (custom ? `"ws-${custom.id}", "${custom.name.replace(/["'\\;{}]/g, '')}", Georgia, serif` : DOCUMENT_FONTS[0].css);
  const fontCss = embeddedFontCss ? `${embeddedFontCss}\n` : '';
  const printStyle = `${fontCss}
    body{font-family:${bodyFont};max-width:720px;margin:44px auto;line-height:1.72;color:#1f2124;font-size:12pt;padding:0 16px}
    h1,h2,h3,h4{line-height:1.25;font-family:inherit}
    blockquote{border-left:3px solid #2f66d0;margin:16px 0;padding:4px 16px;color:#555}
    table{border-collapse:collapse;width:100%;margin:16px 0}
    th,td{border:1px solid #cfc9be;padding:6px 10px;text-align:left}
    th{background:#f2efe8}
    pre{background:#f5f3ee;padding:12px;border-radius:6px;font-family:Consolas,monospace;font-size:10pt;overflow-x:auto}
    img{max-width:100%;height:auto}
    .sb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
    .sb-card{border:1px solid #d7d2c8;border-radius:8px;overflow:hidden;break-inside:avoid}
    .sb-scene{height:130px;display:flex;align-items:center;justify-content:center;font-size:36px;position:relative;background:#232830;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .sb-num{position:absolute;top:8px;left:8px;background:rgba(0,0,0,.65);color:#fff;padding:2px 6px;border-radius:4px;font-size:10pt;font-family:sans-serif}
    .sb-body{padding:12px;font-family:sans-serif}
    .sb-title{font-weight:700;margin-bottom:6px}
    .sb-desc{font-size:10pt;color:#444;line-height:1.45}
    .sb-meta{font-size:8.5pt;color:#666;margin-top:8px}
    .note-card{border:1px solid #d7d2c8;border-radius:8px;padding:12px;margin-bottom:12px;break-inside:avoid}
    .kb-col{margin-bottom:18px;break-inside:avoid}
    @media print{body{margin:0}}
  `;

  let bodyHtml = '';
  if (doc?.type === 'storyboard') {
    const nodes = doc.data?.nodes || [];
    bodyHtml = `<h1>${title}</h1><div class="sb-grid">` + nodes.map((c, i) => {
      const safeImg = sanitizeImageSrc(c.img);
      const safeBg = sanitizeColor(c.bg) || '#232830';
      const sceneStyle = safeImg ? `background:url('${escHtml(safeImg)}') center/cover` : `background:${safeBg}`;
      const desc = escHtml(c.desc || '').replace(/\n/g, '<br>');
      const meta = [c.type, c.location, c.time, c.duration].filter(Boolean).map(escHtml).join(' | ');
      return `<div class="sb-card"><div class="sb-scene" style="${sceneStyle}"><span class="sb-num">#${escHtml(c.sceneId || String(i + 1))}</span>${safeImg ? '' : escHtml(c.visual || '')}</div><div class="sb-body"><div class="sb-title">${escHtml(c.title || 'Ohne Titel')}</div><div class="sb-desc">${desc}</div>${meta ? `<div class="sb-meta">${meta}</div>` : ''}</div></div>`;
    }).join('') + '</div>';
  } else if (doc?.type === 'table') {
    const headers = doc.data?.headers || [];
    const rows = doc.data?.rows || [];
    bodyHtml = `<h1>${title}</h1><table><thead><tr>${headers.map(h => `<th>${escHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${headers.map((_, i) => `<td>${escHtml(htmlToText(r?.[i] || ''))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  } else if (doc?.type === 'notes') {
    const items = doc.data?.items || [];
    bodyHtml = `<h1>${title}</h1>` + items.map(n =>
      `<div class="note-card"><strong>${escHtml(n.title || 'Notiz')}</strong><p>${escHtml(n.body || '').replace(/\n/g, '<br>')}</p></div>`
    ).join('');
  } else if (doc?.type === 'kanban') {
    const cols = doc.data?.columns || [];
    bodyHtml = `<h1>${title}</h1>` + cols.map(c =>
      `<div class="kb-col"><h2>${escHtml(c.title)}</h2><ul>${(c.cards || []).map(k =>
        `<li><strong>${escHtml(k.title)}</strong>${k.desc ? `: ${escHtml(k.desc)}` : ''}</li>`
      ).join('')}</ul></div>`
    ).join('');
  } else if (doc?.type === 'mindmap') {
    const nodes = doc.data?.nodes || [];
    bodyHtml = `<h1>${title}</h1><ul>` + nodes.map(n =>
      `<li><strong>${escHtml(n.text)}</strong>${n.notes ? ` — ${escHtml(n.notes)}` : ''}</li>`
    ).join('') + '</ul>';
  } else {
    bodyHtml = `<h1>${title}</h1>` + sanitizeHtml(doc?.data?.html ?? '');
  }

  const rootAttrs = wordCompatible
    ? "xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'"
    : 'lang="de"';
  return `<!DOCTYPE html><html ${rootAttrs}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:; font-src data:; style-src 'unsafe-inline';"><title>${title}</title><style>${printStyle}</style></head><body>${bodyHtml}</body></html>`;
}
