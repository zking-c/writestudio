import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mdToHtml,
  htmlToMd,
  htmlToText,
  parseCsv,
  serializeCsv,
  getTextStats,
  buildExportHtml,
  extractBodyHtml,
  extractReferencedFontIds
} from '../src/shared/converters.mjs';

test('mdToHtml converts markdown safely and blocks javascript links', () => {
  const md = [
    '# Hallo',
    '',
    'Text mit **Fett**, *Kursiv* und `code`.',
    '',
    '[Bad](javascript:alert(1)) und [Ok](https://example.com)',
    '',
    '```js',
    '<script>alert(1)</script>',
    '```',
    '',
    '- Punkt 1',
    '- Punkt 2'
  ].join('\n');
  const html = mdToHtml(md);
  assert.match(html, /<h1>Hallo<\/h1>/);
  assert.match(html, /<strong>Fett<\/strong>/);
  assert.match(html, /<em>Kursiv<\/em>/);
  assert.match(html, /<code>code<\/code>/);
  assert.doesNotMatch(html, /javascript:/i);
  assert.match(html, /href="https:\/\/example\.com"/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<ul><li>Punkt 1<\/li><li>Punkt 2<\/li><\/ul>/);
});

test('htmlToMd preserves headings, bold, italic, links, and lists', () => {
  const md = htmlToMd('<h1>Titel</h1><p><strong>Fett</strong> und <em>kursiv</em></p><ul><li>A</li><li>B</li></ul>');
  assert.match(md, /^# Titel/m);
  assert.match(md, /\*\*Fett\*\*/);
  assert.match(md, /\*kursiv\*/);
  assert.match(md, /- A\n- B/);
});

test('csv parse and serialize roundtrip handles quotes, commas, and newlines', () => {
  const input = 'Name,Notiz\n"Ada, L.","Sagt ""Hi"""\nAlan,Test';
  const table = parseCsv(input, ',');
  assert.deepEqual(table.headers, ['Name', 'Notiz']);
  assert.deepEqual(table.rows, [['Ada, L.', 'Sagt "Hi"'], ['Alan', 'Test']]);
  const out = serializeCsv(table);
  assert.deepEqual(parseCsv(out, ','), table);
});

test('serializeCsv neutralizes formula injection with leading apostrophe', () => {
  const csv = serializeCsv({ headers: ['A'], rows: [['=SUM(A1:A2)']] });
  assert.equal(csv, "A\n'=SUM(A1:A2)");
});

test('getTextStats counts words, chars, paragraphs, and reading time', () => {
  const stats = getTextStats('Eins zwei drei.\n\nVier fünf.');
  assert.equal(stats.words, 5);
  assert.equal(stats.paragraphs, 2);
  assert.equal(stats.readingTimeMin, 1);
  assert.equal(getTextStats('   ').words, 0);
});

test('buildExportHtml escapes document title and sanitizes storyboard fields', () => {
  const doc = {
    type: 'storyboard',
    name: '<script>x</script>',
    data: {
      nodes: [{ id: '1', sceneId: '1A', title: '<b>T</b>', desc: 'Zeile 1\nZeile 2', type: 'action', img: 'javascript:alert(1)', bg: 'red;evil', visual: '🎬' }]
    }
  };
  const html = buildExportHtml(doc);
  assert.doesNotMatch(html, /<script>x<\/script>/);
  assert.doesNotMatch(html, /javascript:/i);
  assert.match(html, /Zeile 1<br>Zeile 2/);
});

test('buildExportHtml preserves document font and handles German umlauts', () => {
  const doc = {
    type: 'text',
    name: 'Größe & Überprüfung',
    data: { font: 'georgia', html: '<p>Äpfel, Öl und Übung — ß</p>' }
  };
  const html = buildExportHtml(doc);
  assert.match(html, /Georgia/i);
  assert.match(html, /Äpfel, Öl und Übung — ß/);
  assert.match(html, /Größe &amp; Überprüfung/);
});

test('extractBodyHtml extracts body and strips script tags', () => {
  const out = extractBodyHtml('<html><head><title>X</title></head><body><p>Hallo</p><script>bad()</script></body></html>');
  assert.equal(out, '<p>Hallo</p>');
});

test('extractReferencedFontIds and buildExportHtml support embedded custom fonts and font-src data:', () => {
  const fid1 = 'fnt_0123456789ab';
  const fid2 = 'fnt_fedcba987654';
  const doc = {
    type: 'text',
    name: 'Schriftprobe',
    data: {
      font: fid1,
      html: `<p><span style="font-family:&quot;ws-${fid2}&quot;, serif">Inline</span></p>`
    }
  };
  assert.deepEqual(extractReferencedFontIds(doc).sort(), [fid1, fid2].sort());
  const css = `@font-face{font-family:"ws-${fid1}";src:url("data:font/woff2;base64,AAAA") format("woff2");}`;
  const html = buildExportHtml(doc, {
    customFonts: [{ id: fid1, name: 'My Fancy Font', file: `${fid1}.woff2`, format: 'woff2' }],
    embeddedFontCss: css
  });
  assert.match(html, /font-src data:;/);
  assert.match(html, /@font-face\{font-family:"ws-fnt_0123456789ab"/);
  assert.match(html, /font-family:"ws-fnt_0123456789ab", "My Fancy Font", Georgia, serif/);
});
