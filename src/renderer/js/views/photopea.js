// src/renderer/js/views/photopea.js
// Lazy-loaded Photopea web panel with isolated return action.

import { $ } from '../ui.js';

const PHOTOPEA_URL = 'https://www.photopea.com/';

export function createPhotopeaView({ onClose } = {}) {
  const panel = $('photopea-panel');
  const frame = $('photopea-iframe');

  function open() {
    panel.classList.add('active');
    if (frame.getAttribute('src') !== PHOTOPEA_URL) {
      frame.setAttribute('src', PHOTOPEA_URL);
    }
  }

  function close() {
    const wasOpen = panel.classList.contains('active');
    panel.classList.remove('active');
    if (wasOpen) onClose?.();
  }

  function reload() {
    frame.setAttribute('src', 'about:blank');
    requestAnimationFrame(() => frame.setAttribute('src', PHOTOPEA_URL));
  }

  function isOpen() {
    return panel.classList.contains('active');
  }

  return { open, close, reload, isOpen };
}
