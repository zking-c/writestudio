// src/renderer/js/api.js
// Safe bridge wrapper around window.wsAPI plus browser file-picker helpers.

export const api = window.wsAPI;

export function pickFileText(accept) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      const reader = new FileReader();
      reader.onload = () => resolve({ name: file.name, content: String(reader.result ?? '') });
      reader.onerror = () => resolve(null);
      reader.readAsText(file, 'utf-8');
    };
    input.click();
  });
}

export function pickImageDataUrl() {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/bmp';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      if (file.size > 5 * 1024 * 1024) { resolve({ error: 'Bild ist größer als 5 MB.' }); return; }
      const reader = new FileReader();
      reader.onload = () => resolve({ dataUrl: String(reader.result ?? '') });
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    };
    input.click();
  });
}
