// src/main/fonts.js
// Safe local custom font manager (.ttf / .otf / .woff2) with magic-byte and size checks.

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_FONT_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_EXTS = new Map([
  ['.ttf', 'truetype'],
  ['.otf', 'opentype'],
  ['.woff2', 'woff2']
]);
const MIME_BY_FORMAT = Object.freeze({
  truetype: 'font/ttf',
  opentype: 'font/otf',
  woff2: 'font/woff2'
});

function detectFontFormat(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  const tag = buf.subarray(0, 4);
  if (tag.equals(Buffer.from('wOF2', 'ascii'))) return { ext: '.woff2', format: 'woff2' };
  if (tag.equals(Buffer.from('OTTO', 'ascii'))) return { ext: '.otf', format: 'opentype' };
  if (tag.equals(Buffer.from([0x00, 0x01, 0x00, 0x00])) || tag.equals(Buffer.from('true', 'ascii'))) {
    return { ext: '.ttf', format: 'truetype' };
  }
  return null;
}

function sanitizeFontDisplayName(raw) {
  return String(raw ?? 'Custom Font')
    .replace(/\.(ttf|otf|woff2)$/i, '')
    .replace(/[;{}()'"\\<>\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'Custom Font';
}

function createFontsManager(baseDir) {
  const fontsDir = path.join(baseDir, 'fonts');

  function resolveFontFile(filename) {
    if (!/^fnt_[a-f0-9]{12}\.(ttf|otf|woff2)$/i.test(String(filename || ''))) {
      throw new Error('Invalid font filename');
    }
    const base = path.resolve(fontsDir) + path.sep;
    const target = path.resolve(fontsDir, filename);
    if (!target.startsWith(base)) throw new Error('Invalid font path');
    return target;
  }

  async function importFromPath(srcPath) {
    const ext = path.extname(String(srcPath || '')).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      throw new Error('Nur .ttf, .otf oder .woff2 Dateien sind erlaubt.');
    }
    const st = await fs.stat(srcPath);
    if (!st.isFile() || st.size === 0) throw new Error('Leere oder ungültige Schriftdatei.');
    if (st.size > MAX_FONT_BYTES) throw new Error('Schriftdatei überschreitet das Limit von 10 MB.');

    const buf = await fs.readFile(srcPath);
    const detected = detectFontFormat(buf);
    if (!detected) {
      throw new Error('Datei ist keine gültige TrueType-, OpenType- oder WOFF2-Schrift.');
    }
    const id = `fnt_${crypto.randomBytes(6).toString('hex')}`;
    const file = `${id}${detected.ext}`;
    const name = sanitizeFontDisplayName(path.basename(srcPath));

    await fs.mkdir(fontsDir, { recursive: true });
    await fs.writeFile(resolveFontFile(file), buf);
    return { id, name, file, format: detected.format };
  }

  async function removeFontFile(filename) {
    const target = resolveFontFile(filename);
    try {
      await fs.unlink(target);
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    }
    return true;
  }

  async function readFontFile(filename) {
    return fs.readFile(resolveFontFile(filename));
  }

  async function buildEmbeddedCss(customFonts = [], referencedIds = []) {
    if (!Array.isArray(customFonts) || !Array.isArray(referencedIds) || !referencedIds.length) return '';
    const wanted = new Set(referencedIds.filter(id => /^fnt_[a-f0-9]{12}$/i.test(String(id || ''))));
    if (!wanted.size) return '';
    const rules = [];
    for (const font of customFonts) {
      if (!font || !wanted.has(font.id)) continue;
      if (!/^fnt_[a-f0-9]{12}\.(ttf|otf|woff2)$/i.test(String(font.file || ''))) continue;
      const mime = MIME_BY_FORMAT[font.format];
      if (!mime) continue;
      try {
        const buf = await readFontFile(font.file);
        if (!buf.length || buf.length > MAX_FONT_BYTES) continue;
        const b64 = buf.toString('base64');
        rules.push(`@font-face{font-family:"ws-${font.id}";src:url("data:${mime};base64,${b64}") format("${font.format}");font-display:block;}`);
      } catch {
        // Missing or unreadable font file falls back cleanly to system font.
      }
    }
    return rules.join('\n');
  }

  return { fontsDir, importFromPath, removeFontFile, readFontFile, resolveFontFile, buildEmbeddedCss };
}

module.exports = { createFontsManager, detectFontFormat, sanitizeFontDisplayName, MAX_FONT_BYTES };
