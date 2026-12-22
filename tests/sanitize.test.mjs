import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escHtml,
  sanitizeUrl,
  sanitizeImageSrc,
  sanitizeColor,
  sanitizeHtml,
  sanitizeFilename
} from '../src/shared/sanitize.mjs';

test('escHtml escapes HTML special characters', () => {
  assert.equal(escHtml(`<script>"a"&'b'</script>`), '&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;');
  assert.equal(escHtml(null), '');
});

test('sanitizeUrl allows only safe schemes', () => {
  assert.equal(sanitizeUrl('https://example.com/path'), 'https://example.com/path');
  assert.equal(sanitizeUrl('http://example.com'), 'http://example.com');
  assert.equal(sanitizeUrl('mailto:a@b.de'), 'mailto:a@b.de');
  assert.equal(sanitizeUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeUrl('JAVASCRIPT:alert(1)'), '');
  assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeUrl('  vbscript:msgbox(1)'), '');
});

test('sanitizeImageSrc allows https, http, and safe raster data URIs only', () => {
  assert.equal(sanitizeImageSrc('https://example.com/a.png'), 'https://example.com/a.png');
  assert.equal(sanitizeImageSrc('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(sanitizeImageSrc('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(sanitizeImageSrc('javascript:alert(1)'), '');
});

test('sanitizeColor accepts hex colors only', () => {
  assert.equal(sanitizeColor('#c99a4b'), '#c99a4b');
  assert.equal(sanitizeColor('#fff'), '#fff');
  assert.equal(sanitizeColor('red;background:url(x)'), '');
});

test('sanitizeHtml strips scripts, styles, event handlers, and unsafe URLs', () => {
  const dirty = `<h1 onclick="evil()">Titel</h1><script>alert(1)</script><style>body{display:none}</style><p><a href="javascript:alert(1)">Link</a><img src="x" onerror="alert(2)"><strong style="color: red; background: url(evil)">Fett</strong></p><iframe src="https://evil.test"></iframe>`;
  const clean = sanitizeHtml(dirty);
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /<style/i);
  assert.doesNotMatch(clean, /<iframe/i);
  assert.doesNotMatch(clean, /onerror/i);
  assert.doesNotMatch(clean, /onclick/i);
  assert.doesNotMatch(clean, /javascript:/i);
  assert.doesNotMatch(clean, /url\(evil\)/i);
  assert.match(clean, /<h1>Titel<\/h1>/);
  assert.match(clean, /<strong[^>]*>Fett<\/strong>/);
});

test('sanitizeHtml preserves safe links, images, tables, lists, and code', () => {
  const input = `<p>Hi <a href="https://example.com">Site</a></p><ul><li>One</li></ul><table><thead><tr><th>H</th></tr></thead><tbody><tr><td>V</td></tr></tbody></table><pre><code>const x = 1;</code></pre>`;
  const clean = sanitizeHtml(input);
  assert.match(clean, /href="https:\/\/example\.com"/);
  assert.match(clean, /rel="noopener noreferrer"/);
  assert.match(clean, /<table><thead><tr><th>H<\/th><\/tr><\/thead>/);
  assert.match(clean, /<pre><code>const x = 1;<\/code><\/pre>/);
});

test('sanitizeFilename removes Windows forbidden characters and path separators', () => {
  assert.equal(sanitizeFilename('../mein:dok*?.md'), 'mein_dok_.md');
  assert.equal(sanitizeFilename(''), 'dokument');
});

test('sanitizeHtml preserves custom ws-fnt font-family with underscore', () => {
  const input = `<span style="font-family: 'ws-fnt_0123456789ab', Georgia, serif">Text</span>`;
  const clean = sanitizeHtml(input);
  assert.match(clean, /font-family:&#39;ws-fnt_0123456789ab&#39;, Georgia, serif/);
  assert.equal(sanitizeHtml(clean), clean);
  const dbl = `<span style='font-family: "ws-fnt_0123456789ab", system-ui, sans-serif'>Text</span>`;
  const dblClean = sanitizeHtml(dbl);
  assert.match(dblClean, /font-family:&quot;ws-fnt_0123456789ab&quot;, system-ui, sans-serif/);
  assert.equal(sanitizeHtml(dblClean), dblClean);
  assert.doesNotMatch(sanitizeHtml(`<span style="background:url&#40;evil&#41;">x</span>`), /background/i);
});
