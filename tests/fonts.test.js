const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createFontsManager, detectFontFormat, sanitizeFontDisplayName } = require('../src/main/fonts');

test('detectFontFormat validates magic bytes for ttf, otf, and woff2', () => {
  assert.deepEqual(detectFontFormat(Buffer.from('wOF2xxxx')), { ext: '.woff2', format: 'woff2' });
  assert.deepEqual(detectFontFormat(Buffer.from('OTTOxxxx')), { ext: '.otf', format: 'opentype' });
  assert.deepEqual(detectFontFormat(Buffer.from([0x00, 0x01, 0x00, 0x00, 0x10])), { ext: '.ttf', format: 'truetype' });
  assert.equal(detectFontFormat(Buffer.from('MZ\x90\x00')), null);
  assert.equal(detectFontFormat(Buffer.from('nope')), null);
});

test('sanitizeFontDisplayName strips CSS injection characters', () => {
  assert.equal(sanitizeFontDisplayName('MyFont;body{color:red}.ttf'), 'MyFont body color:red');
});

test('fontsManager imports valid fonts, blocks fake files and path traversal', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-fonts-'));
  try {
    const mgr = createFontsManager(dir);
    const fakePath = path.join(dir, 'evil.ttf');
    await fs.writeFile(fakePath, Buffer.from('not-a-font'));
    await assert.rejects(() => mgr.importFromPath(fakePath), /gültige/i);

    const goodPath = path.join(dir, 'Editorial.woff2');
    await fs.writeFile(goodPath, Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(32)]));
    const imported = await mgr.importFromPath(goodPath);
    assert.match(imported.id, /^fnt_[a-f0-9]{12}$/);
    assert.equal(imported.format, 'woff2');
    assert.equal(imported.name, 'Editorial');

    const bytes = await mgr.readFontFile(imported.file);
    assert.equal(bytes.length, 36);
    const embedded = await mgr.buildEmbeddedCss([imported], [imported.id, 'fnt_deadbeef0000', '../bad']);
    assert.match(embedded, new RegExp(`@font-face\\{font-family:"ws-${imported.id}"`));
    assert.match(embedded, /src:url\("data:font\/woff2;base64,/);
    assert.doesNotMatch(embedded, /deadbeef/);
    const b64Match = embedded.match(/base64,([^"]+)"/);
    assert.deepEqual(Buffer.from(b64Match[1], 'base64'), bytes);
    assert.throws(() => mgr.resolveFontFile('../secret.ttf'), /Invalid/i);
    await mgr.removeFontFile(imported.file);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
