// src/renderer/js/views/whiteboard.js
// Vector canvas whiteboard with deep-cloned undo history, HiDPI scaling, PNG export, and full i18n.

import { $, el, openModal, confirmDialog, notify, createUndoStack } from '../ui.js';
import { t } from '../i18n.mjs';
import { sanitizeColor } from '../../../shared/sanitize.mjs';

const TOOL_IDS = ['select', 'pen', 'eraser', 'rect', 'circle', 'text', 'sticky', 'pan'];

export function createWhiteboardView(store) {
  const panel = $('whiteboard-panel');
  const canvas = $('wb-canvas');
  const ctx = canvas.getContext('2d');

  let activeDocId = null;
  let tool = 'pen';
  let color = '#f5f5f7';
  let size = 4;
  let drawing = false;
  let panning = false;
  let panStart = { x: 0, y: 0 };
  let selectedItem = null;
  let resizingItem = null;
  let dragOffset = { x: 0, y: 0 };
  let typingItem = null;
  const history = createUndoStack(40);
  let toolButtons = new Map();
  let toolbarEl = null;

  function getData() {
    const doc = store.getDoc(activeDocId);
    return doc?.type === 'whiteboard' ? doc.data : null;
  }

  function pushUndoSnapshot() {
    const data = getData();
    if (data) history.push(data.items);
  }

  function getResizeHandlePos(item) {
    if (!item) return null;
    if (item.type === 'rect' || item.type === 'sticky') return { x: item.x + item.w, y: item.y + item.h };
    if (item.type === 'circle') {
      const r = Math.hypot(item.w, item.h);
      return { x: item.x + r, y: item.y + r };
    }
    return null;
  }

  function hitResizeHandle(item, x, y) {
    const h = getResizeHandlePos(item);
    return h ? Math.hypot(x - h.x, y - h.y) <= 10 : false;
  }

  function cursorForTool() {
    if (tool === 'select') return 'default';
    if (tool === 'pan') return 'grab';
    if (tool === 'eraser') return 'cell';
    if (tool === 'text' || tool === 'sticky') return 'text';
    return 'crosshair';
  }

  function setTool(next) {
    tool = next;
    typingItem = null;
    canvas.style.cursor = cursorForTool();
    for (const [id, btn] of toolButtons.entries()) {
      btn.classList.toggle('active', id === tool);
    }
  }

  function toWorld(e) {
    const vp = getData()?.viewport || { zoom: 1, panX: 0, panY: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - vp.panX) / vp.zoom,
      y: (e.clientY - rect.top - vp.panY) / vp.zoom
    };
  }

  function hitItem(items, x, y) {
    for (let i = items.length - 1; i >= 0; i--) {
      const p = items[i];
      if (p.type === 'draw' && p.points?.some(pt => Math.hypot(pt.x - x, pt.y - y) < Math.max(10, p.size + 6))) return p;
      if (p.type === 'rect' || p.type === 'sticky') {
        const minX = Math.min(p.x, p.x + p.w);
        const maxX = Math.max(p.x, p.x + p.w);
        const minY = Math.min(p.y, p.y + p.h);
        const maxY = Math.max(p.y, p.y + p.h);
        if (x >= minX && x <= maxX && y >= minY && y <= maxY) return p;
      }
      if (p.type === 'circle') {
        const r = Math.hypot(p.w, p.h);
        if (Math.hypot(p.x - x, p.y - y) <= r + 8) return p;
      }
      if (p.type === 'text') {
        const w = Math.max(40, (p.text || '').length * p.size * 0.55);
        if (Math.abs(x - p.x) <= w / 2 + 12 && Math.abs(y - p.y) <= p.size) return p;
      }
    }
    return null;
  }

  function wrapLines(text, maxWidth) {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function cssAccent() {
    return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#f5f5f7';
  }

  function draw() {
    const data = getData();
    if (!data || !canvas.width || !canvas.height) return;
    const dpr = window.devicePixelRatio || 1;
    const accent = cssAccent();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);

    ctx.save();
    ctx.translate(data.viewport.panX, data.viewport.panY);
    ctx.scale(data.viewport.zoom, data.viewport.zoom);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const item of data.items) {
      ctx.save();
      if (item === selectedItem) {
        ctx.shadowColor = accent;
        ctx.shadowBlur = 10;
      }
      if (item.type === 'draw' && item.points?.length) {
        ctx.beginPath();
        ctx.strokeStyle = sanitizeColor(item.color) || accent;
        ctx.lineWidth = item.size;
        ctx.moveTo(item.points[0].x, item.points[0].y);
        for (let i = 1; i < item.points.length - 1; i++) {
          const cx = (item.points[i].x + item.points[i + 1].x) / 2;
          const cy = (item.points[i].y + item.points[i + 1].y) / 2;
          ctx.quadraticCurveTo(item.points[i].x, item.points[i].y, cx, cy);
        }
        const last = item.points[item.points.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      } else if (item.type === 'rect') {
        ctx.strokeStyle = sanitizeColor(item.color) || accent;
        ctx.lineWidth = item.size;
        ctx.strokeRect(item.x, item.y, item.w, item.h);
      } else if (item.type === 'circle') {
        ctx.beginPath();
        ctx.strokeStyle = sanitizeColor(item.color) || accent;
        ctx.lineWidth = item.size;
        ctx.arc(item.x, item.y, Math.hypot(item.w, item.h), 0, Math.PI * 2);
        ctx.stroke();
      } else if (item.type === 'text') {
        ctx.fillStyle = sanitizeColor(item.color) || '#ededf0';
        ctx.font = `600 ${item.size}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText((item.text || '') + (item === typingItem ? '|' : ''), item.x, item.y);
      } else if (item.type === 'sticky') {
        ctx.fillStyle = (item.color === '#f5f5f7' || item.color === '#c99a4b') ? '#f2d974' : (sanitizeColor(item.color) || '#f2d974');
        ctx.fillRect(item.x, item.y, item.w, item.h);
        ctx.strokeStyle = 'rgba(0,0,0,0.18)';
        ctx.lineWidth = 1;
        ctx.strokeRect(item.x, item.y, item.w, item.h);
        ctx.fillStyle = '#1f2124';
        ctx.font = '13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const lines = wrapLines(item.text || '', item.w - 18);
        lines.forEach((ln, idx) => ctx.fillText(ln, item.x + item.w / 2, item.y + 14 + idx * 17));
      }
      if (item === selectedItem) {
        const h = getResizeHandlePos(item);
        if (h) {
          ctx.fillStyle = accent;
          ctx.fillRect(h.x - 5, h.y - 5, 10, 10);
        }
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function resize() {
    if (!panel.offsetWidth || !panel.offsetHeight) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = panel.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    draw();
  }

  function persist() {
    store.updateDocData(activeDocId, () => {});
  }

  function undo() {
    const data = getData();
    if (!data) return;
    const prev = history.undo(data.items);
    if (!prev) return;
    data.items = prev;
    selectedItem = null;
    typingItem = null;
    persist();
    draw();
  }

  function redo() {
    const data = getData();
    if (!data) return;
    const next = history.redo(data.items);
    if (!next) return;
    data.items = next;
    selectedItem = null;
    typingItem = null;
    persist();
    draw();
  }

  async function clearAll() {
    const data = getData();
    if (!data || !data.items.length) return;
    if (!(await confirmDialog(t('wb.clearTitle'), t('wb.clearMsg'), t('action.clear')))) return;
    pushUndoSnapshot();
    data.items = [];
    selectedItem = null;
    typingItem = null;
    persist();
    draw();
  }

  canvas.addEventListener('mousedown', (e) => {
    const data = getData();
    if (!data) return;
    const { x, y } = toWorld(e);

    if (tool === 'pan' || e.button === 1) {
      panning = true;
      panStart = { x: e.clientX - data.viewport.panX, y: e.clientY - data.viewport.panY };
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (tool === 'eraser') {
      const hit = hitItem(data.items, x, y);
      if (hit) {
        pushUndoSnapshot();
        data.items = data.items.filter(item => item !== hit);
        persist();
        draw();
      }
      return;
    }
    if (tool === 'select') {
      if (selectedItem && hitResizeHandle(selectedItem, x, y)) {
        pushUndoSnapshot();
        resizingItem = selectedItem;
        canvas.style.cursor = 'nwse-resize';
        return;
      }
      const hit = hitItem(data.items, x, y);
      selectedItem = hit || null;
      if (hit) {
        pushUndoSnapshot();
        dragOffset = hit.type === 'draw' ? { x, y } : { x: x - hit.x, y: y - hit.y };
      }
      draw();
      return;
    }
    if (tool === 'text') {
      pushUndoSnapshot();
      const obj = { type: 'text', color, size: Math.max(14, size * 4), x, y, text: '' };
      data.items.push(obj);
      typingItem = obj;
      draw();
      return;
    }
    if (tool === 'sticky') {
      const textIn = el('textarea', { class: 'input', placeholder: t('wb.stickyPlaceholder') });
      openModal({
        title: t('wb.stickyTitle'),
        okLabel: t('action.place'),
        content: el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('type.text') }), textIn]),
        onConfirm: () => {
          const text = textIn.value.trim();
          if (!text) return false;
          pushUndoSnapshot();
          data.items.push({ type: 'sticky', color, size: 1, x, y, w: 150, h: 140, text });
          persist();
          draw();
        }
      });
      setTimeout(() => textIn.focus(), 50);
      return;
    }

    pushUndoSnapshot();
    drawing = true;
    if (tool === 'rect' || tool === 'circle') {
      data.items.push({ type: tool, color, size, x, y, w: 0, h: 0 });
    } else {
      data.items.push({ type: 'draw', color, size, points: [{ x, y }] });
    }
    draw();
  });

  window.addEventListener('mousemove', (e) => {
    if (store.getActiveDoc()?.type !== 'whiteboard') return;
    const data = getData();
    if (!data) return;
    if (panning) {
      data.viewport.panX = e.clientX - panStart.x;
      data.viewport.panY = e.clientY - panStart.y;
      draw();
      return;
    }
    const { x, y } = toWorld(e);
    if (resizingItem && e.buttons === 1) {
      if (resizingItem.type === 'rect' || resizingItem.type === 'sticky') {
        resizingItem.w = Math.max(24, x - resizingItem.x);
        resizingItem.h = Math.max(24, y - resizingItem.y);
      } else if (resizingItem.type === 'circle') {
        resizingItem.w = x - resizingItem.x;
        resizingItem.h = 0;
      }
      draw();
      return;
    }
    if (selectedItem && tool === 'select' && e.buttons === 1) {
      if (selectedItem.type === 'draw') {
        const dx = x - dragOffset.x;
        const dy = y - dragOffset.y;
        selectedItem.points.forEach(pt => { pt.x += dx; pt.y += dy; });
        dragOffset = { x, y };
      } else {
        selectedItem.x = x - dragOffset.x;
        selectedItem.y = y - dragOffset.y;
      }
      draw();
      return;
    }
    if (!drawing) return;
    const cur = data.items[data.items.length - 1];
    if (!cur) return;
    if (cur.type === 'draw') cur.points.push({ x, y });
    else if (cur.type === 'rect' || cur.type === 'circle') { cur.w = x - cur.x; cur.h = y - cur.y; }
    draw();
  });

  window.addEventListener('mouseup', () => {
    if (resizingItem) { resizingItem = null; canvas.style.cursor = cursorForTool(); persist(); }
    if (panning) { panning = false; canvas.style.cursor = cursorForTool(); persist(); }
    if (drawing) { drawing = false; persist(); }
    if (selectedItem && tool === 'select') persist();
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const data = getData();
    if (!data) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const oldZoom = data.viewport.zoom;
    const nextZoom = Math.max(0.15, Math.min(8, oldZoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    data.viewport.panX = mx - (mx - data.viewport.panX) * (nextZoom / oldZoom);
    data.viewport.panY = my - (my - data.viewport.panY) * (nextZoom / oldZoom);
    data.viewport.zoom = nextZoom;
    draw();
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (store.getActiveDoc()?.type !== 'whiteboard') return;
    if (!typingItem) return;
    if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
    if (e.key === 'Enter' || e.key === 'Escape') {
      typingItem = null;
      persist();
      draw();
      return;
    }
    if (e.key === 'Backspace') {
      e.preventDefault();
      typingItem.text = typingItem.text.slice(0, -1);
      draw();
      return;
    }
    if (e.key.length === 1) {
      typingItem.text += e.key;
      draw();
    }
  });

  new ResizeObserver(resize).observe(panel);

  function populateToolbar() {
    if (!toolbarEl) return;
    toolbarEl.innerHTML = '';
    toolButtons = new Map();
    for (const id of TOOL_IDS) {
      const btn = el('button', {
        type: 'button',
        class: `tb-btn${id === tool ? ' active' : ''}`,
        text: t(`wb.${id}`),
        onClick: () => setTool(id)
      });
      toolButtons.set(id, btn);
      toolbarEl.appendChild(btn);
    }
    toolbarEl.appendChild(el('div', { class: 'tb-sep' }));
    toolbarEl.appendChild(el('input', {
      type: 'color', class: 'tb-color', value: color, title: t('wb.color'),
      onInput: (e) => { color = e.target.value; }
    }));
    toolbarEl.appendChild(el('input', {
      type: 'range', min: '1', max: '36', value: String(size), title: t('wb.stroke'),
      style: { width: '76px' },
      onInput: (e) => { size = Number(e.target.value); }
    }));
    toolbarEl.appendChild(el('div', { class: 'tb-sep' }));
    toolbarEl.appendChild(el('button', { type: 'button', class: 'tb-btn', text: t('action.undo'), onClick: undo }));
    toolbarEl.appendChild(el('button', { type: 'button', class: 'tb-btn', text: t('action.redo'), onClick: redo }));
    toolbarEl.appendChild(el('button', { type: 'button', class: 'tb-btn', text: t('action.clear'), onClick: clearAll }));
  }

  function buildToolbar() {
    toolbarEl = el('div', { class: 'toolbar-group', dataset: { toolbar: 'whiteboard' } });
    populateToolbar();
    return toolbarEl;
  }

  return {
    buildToolbar,
    refreshLocale() { populateToolbar(); draw(); },
    undo,
    redo,
    exportPngDataUrl() {
      if (!canvas.width || !canvas.height) { notify(t('wb.empty'), 'info'); return null; }
      return canvas.toDataURL('image/png');
    },
    load(doc) {
      activeDocId = doc.id;
      selectedItem = null;
      resizingItem = null;
      typingItem = null;
      history.reset();
      canvas.style.cursor = cursorForTool();
      requestAnimationFrame(resize);
    }
  };
}
