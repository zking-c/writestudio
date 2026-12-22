// src/shared/sanitize.mjs
// Shared HTML, URL, color, and filename sanitization (Node + Renderer).

const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'div', 'span',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'sub', 'sup', 'mark',
  'blockquote', 'pre', 'code',
  'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'a', 'img'
]);

const VOID_TAGS = new Set(['br', 'hr', 'img']);
const DROP_CONTENT_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript', 'template']);
const SAFE_STYLE_PROPS = new Set([
  'color', 'background-color', 'font-size', 'font-family', 'font-weight',
  'font-style', 'text-align', 'text-decoration', 'max-width', 'border-radius'
]);

export function escHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeHtmlEntities(value) {
  return String(value ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

export function sanitizeUrl(raw) {
  const value = decodeHtmlEntities(raw).trim();
  if (!value) return '';
  if (value.startsWith('#') || value.startsWith('/')) return value;
  const compact = value.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (compact.startsWith('https://') || compact.startsWith('http://') || compact.startsWith('mailto:')) {
    return value;
  }
  return '';
}

export function sanitizeImageSrc(raw) {
  const value = decodeHtmlEntities(raw).trim();
  if (!value || /["'<>\\]/.test(value)) return '';
  const compact = value.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (compact.startsWith('https://') || compact.startsWith('http://')) return value;
  if (/^data:image\/(png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=]+$/i.test(compact)) {
    return value;
  }
  return '';
}

export function sanitizeColor(raw) {
  const value = String(raw ?? '').trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ? value.toLowerCase() : '';
}

export function sanitizeCssStyle(raw) {
  const parts = String(raw ?? '').split(';');
  const kept = [];
  for (const part of parts) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const prop = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (!SAFE_STYLE_PROPS.has(prop)) continue;
    if (/url\s*\(|expression\s*\(|javascript:|@import|behavior\s*:/i.test(val)) continue;
    if (!/^[#a-z0-9_\s.,%'"()-]+$/i.test(val)) continue;
    kept.push(`${prop}:${val}`);
  }
  return kept.join(';');
}

function parseAttributes(rawAttrs) {
  const attrs = [];
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(rawAttrs)) !== null) {
    attrs.push([m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '']);
  }
  return attrs;
}

export function sanitizeHtml(input) {
  const src = String(input ?? '');
  if (!src) return '';
  const out = [];
  const tagRe = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?)\s*\/?>/g;
  let lastIndex = 0;
  let dropDepth = 0;
  let activeDropTag = '';
  let match;

  while ((match = tagRe.exec(src)) !== null) {
    if (dropDepth === 0 && match.index > lastIndex) {
      out.push(escHtml(decodeHtmlEntities(src.slice(lastIndex, match.index))));
    }
    lastIndex = tagRe.lastIndex;

    if (match[0].startsWith('<!--')) continue;
    const isClose = match[0].startsWith('</');
    const tag = match[1].toLowerCase();
    const rawAttrs = match[2] || '';

    if (dropDepth > 0) {
      if (tag === activeDropTag) {
        if (isClose) dropDepth--;
        else if (!VOID_TAGS.has(tag)) dropDepth++;
      }
      continue;
    }

    if (DROP_CONTENT_TAGS.has(tag)) {
      if (!isClose && !match[0].endsWith('/>')) {
        dropDepth = 1;
        activeDropTag = tag;
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) continue;

    if (isClose) {
      if (!VOID_TAGS.has(tag)) out.push(`</${tag}>`);
      continue;
    }

    const cleanAttrs = [];
    let hasHref = false;
    for (const [name, value] of parseAttributes(rawAttrs)) {
      if (name.startsWith('on')) continue;
      if (name === 'style') {
        const s = sanitizeCssStyle(decodeHtmlEntities(value));
        if (s) cleanAttrs.push(`style="${escHtml(s)}"`);
      } else if (tag === 'a' && name === 'href') {
        const u = sanitizeUrl(value);
        if (u) {
          cleanAttrs.push(`href="${escHtml(u)}"`);
          hasHref = true;
        }
      } else if (tag === 'a' && name === 'title') {
        cleanAttrs.push(`title="${escHtml(value)}"`);
      } else if (tag === 'img' && name === 'src') {
        const u = sanitizeImageSrc(value);
        if (u) cleanAttrs.push(`src="${escHtml(u)}"`);
      } else if (tag === 'img' && (name === 'alt' || name === 'title')) {
        cleanAttrs.push(`${name}="${escHtml(value)}"`);
      } else if ((tag === 'th' || tag === 'td') && (name === 'colspan' || name === 'rowspan')) {
        const n = parseInt(value, 10);
        if (Number.isFinite(n) && n > 0 && n <= 100) cleanAttrs.push(`${name}="${n}"`);
      }
    }
    if (tag === 'a' && hasHref) {
      cleanAttrs.push('rel="noopener noreferrer"');
    }
    const attrStr = cleanAttrs.length ? ' ' + cleanAttrs.join(' ') : '';
    out.push(`<${tag}${attrStr}>`);
  }

  if (dropDepth === 0 && lastIndex < src.length) {
    out.push(escHtml(decodeHtmlEntities(src.slice(lastIndex))));
  }
  return out.join('');
}

export function sanitizeFilename(name, fallback = 'dokument') {
  const cleaned = String(name ?? '')
    .replace(/\.\.+/g, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/^[_\s.]+|[_\s.]+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, 120);
  return cleaned || fallback;
}
