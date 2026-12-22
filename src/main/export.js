// src/main/export.js
// Native file dialogs and sandboxed offscreen PDF export.

const { BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

async function saveTextFile(parentWindow, { defaultName, content, filters }) {
  const { canceled, filePath } = await dialog.showSaveDialog(parentWindow, {
    defaultPath: String(defaultName || 'dokument.txt'),
    filters: Array.isArray(filters) ? filters : undefined
  });
  if (canceled || !filePath) return { canceled: true };
  if (typeof content !== 'string') throw new Error('Invalid file content');
  await fs.writeFile(filePath, content, 'utf8');
  return { canceled: false, filePath };
}

async function saveDataUrlPng(parentWindow, { defaultName, dataUrl }) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) {
    throw new Error('Invalid PNG payload');
  }
  const { canceled, filePath } = await dialog.showSaveDialog(parentWindow, {
    defaultPath: String(defaultName || 'whiteboard.png'),
    filters: [{ name: 'PNG Bild', extensions: ['png'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  const buf = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  await fs.writeFile(filePath, buf);
  return { canceled: false, filePath };
}

async function exportPdfFromHtml(parentWindow, { defaultName, html, embeddedFontCss = '' }) {
  const { canceled, filePath } = await dialog.showSaveDialog(parentWindow, {
    defaultPath: String(defaultName || 'dokument.pdf'),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  });
  if (canceled || !filePath) return { canceled: true };

  let finalHtml = String(html || '');
  if (!finalHtml.trim()) throw new Error('Leeres Dokument kann nicht als PDF exportiert werden.');
  if (embeddedFontCss && typeof embeddedFontCss === 'string') {
    const styleTag = `<style data-ws-embedded-fonts="1">${embeddedFontCss}</style>`;
    finalHtml = /<\/head>/i.test(finalHtml)
      ? finalHtml.replace(/<\/head>/i, `${styleTag}</head>`)
      : `${styleTag}${finalHtml}`;
  }

  // Write to a temp HTML file so large embedded base64 @font-face payloads never hit data: URL length limits.
  const tmpHtmlPath = path.join(os.tmpdir(), `ws-pdf-${crypto.randomUUID()}.html`);
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      javascript: false
    }
  });
  try {
    await fs.writeFile(tmpHtmlPath, finalHtml, 'utf8');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    await win.loadFile(tmpHtmlPath);
    const pdfBuffer = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
    await fs.writeFile(filePath, pdfBuffer);
    return { canceled: false, filePath: path.basename(filePath) };
  } finally {
    win.destroy();
    await fs.unlink(tmpHtmlPath).catch(() => {});
  }
}

module.exports = { saveTextFile, saveDataUrlPng, exportPdfFromHtml };
