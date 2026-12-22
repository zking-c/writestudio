// src/renderer/js/views/mindmap.js
// Modern dot-grid mindmap: dark card nodes, floating glass-pill toolbar, Tab/Enter/Del shortcuts, spawn animations.

import { $, el, icon, openModal, confirmDialog, notify, createUndoStack } from '../ui.js';
import { pickImageDataUrl } from '../api.js';
import { t } from '../i18n.mjs';
import { sanitizeColor, sanitizeImageSrc } from '../../../shared/sanitize.mjs';
import { genId } from '../../../shared/schema.mjs';
import { matchesShortcut } from '../../../shared/shortcuts.mjs';

const NODE_DOT_COLORS = ['#f5f5f7', '#38b778', '#d4a359', '#e05a5a', '#8c8c9c', '#4fa8a0'];

export function createMindmapView(store) {
  const panel = $('mindmap-panel');
  const canvas = $('mindmap-canvas');
  const ctx = canvas.getContext('2d');
  const tooltip = $('mm-tooltip');

  let activeDocId = null;
  let selectedId = null;
  let hoveredId = null;
  let dragging = false;
  let resizingNodeId = null;
  let panning = false;
  let isEditing = false;
  let panStart = { x: 0, y: 0 };
  let connectingFromId = null;
  let pointerWorld = { x: 0, y: 0 };
  let animFrame = null;
  const spawnTimes = new Map();
  const imgCache = new Map();
  const history = createUndoStack(40);

  function getDocData() {
    const doc = store.getDoc(activeDocId);
    return doc?.type === 'mindmap' ? doc.data : null;
  }

  function cssVar(name, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }

  function isRoot(data, nodeId) {
    return !data.edges.some(e => e.to === nodeId);
  }

  function nodeDims(data, node) {
    const root = isRoot(data, node.id);
    const labelLen = Math.min(26, (node.text || '').length);
    const defaultW = Math.max(root ? 104 : 84, Math.min(138, labelLen * 4.4 + 34));
    const w = Number.isFinite(node.w) && node.w >= 60 ? node.w : defaultW;
    const h = Number.isFinite(node.h) && node.h >= 20 ? node.h : (root ? 28 : 22);
    return { w, h, r: root ? 12 : 10, root };
  }

  function hitResizeHandle(data, x, y) {
    if (!selectedId) return null;
    const node = data.nodes.find(n => n.id === selectedId);
    if (!node) return null;
    const { w, h } = nodeDims(data, node);
    return Math.hypot(x - (node.x + w - 2), y - (node.y + h - 2)) <= 10 ? node : null;
  }

  function toWorld(e) {
    const vp = getDocData()?.viewport || { zoom: 1, panX: 0, panY: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - vp.panX) / vp.zoom,
      y: (e.clientY - rect.top - vp.panY) / vp.zoom
    };
  }

  function visibleNodeIds(data) {
    const visible = new Set(data.nodes.map(n => n.id));
    const queue = data.nodes.filter(n => n.collapsed).map(n => n.id);
    const seen = new Set(queue);
    while (queue.length) {
      const cur = queue.shift();
      for (const edge of data.edges) {
        if (edge.from !== cur || !visible.has(edge.to)) continue;
        visible.delete(edge.to);
        if (!seen.has(edge.to)) {
          seen.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
    return visible;
  }

  function hitNode(data, x, y) {
    const visible = visibleNodeIds(data);
    for (let i = data.nodes.length - 1; i >= 0; i--) {
      const n = data.nodes[i];
      if (!visible.has(n.id)) continue;
      const { w, h } = nodeDims(data, n);
      if (x >= n.x - w && x <= n.x + w && y >= n.y - h && y <= n.y + h) return n;
    }
    return null;
  }

  function hitAddButton(data, x, y) {
    const targetId = selectedId || hoveredId;
    if (!targetId) return null;
    const node = data.nodes.find(n => n.id === targetId);
    if (!node) return null;
    const { w } = nodeDims(data, node);
    return Math.hypot(x - (node.x + w + 14), y - node.y) <= 13 ? node : null;
  }

  function spawnEase(nodeId) {
    const start = spawnTimes.get(nodeId);
    if (!start) return 1;
    const t = Math.min(1, (performance.now() - start) / 260);
    if (t >= 1) {
      spawnTimes.delete(nodeId);
      return 1;
    }
    return 1 - Math.pow(1 - t, 3);
  }

  function drawDotGrid(width, height, vp, dotColor) {
    const spacing = Math.max(18, 28 * vp.zoom);
    const offsetX = ((vp.panX % spacing) + spacing) % spacing;
    const offsetY = ((vp.panY % spacing) + spacing) % spacing;
    ctx.fillStyle = dotColor;
    for (let x = offsetX; x < width; x += spacing) {
      for (let y = offsetY; y < height; y += spacing) {
        ctx.fillRect(x, y, 1.4, 1.4);
      }
    }
  }

  function scheduleFrameIfAnimating() {
    if (spawnTimes.size > 0 && !animFrame) {
      animFrame = requestAnimationFrame(() => {
        animFrame = null;
        draw();
      });
    }
  }

  function draw() {
    const data = getDocData();
    if (!data || !canvas.width || !canvas.height) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const vp = data.viewport;
    const accent = cssVar('--accent', '#f5f5f7');
    const cardBg = isLight ? '#ffffff' : '#1b1b20';
    const rootBg = isLight ? '#f0f3f8' : '#22232b';
    const borderCol = isLight ? 'rgba(24,24,27,0.12)' : 'rgba(255,255,255,0.09)';
    const edgeBase = isLight ? 'rgba(24,24,27,0.18)' : 'rgba(255,255,255,0.18)';
    const dotColor = isLight ? 'rgba(24,24,27,0.09)' : 'rgba(255,255,255,0.075)';
    const ink = cssVar('--text-primary', '#ededf0');
    const muted = cssVar('--text-secondary', '#8b8b96');
    const uiFont = cssVar('--font-ui', 'system-ui, sans-serif');

    drawDotGrid(width, height, vp, dotColor);

    const visible = visibleNodeIds(data);
    const nodeById = new Map(data.nodes.map(n => [n.id, n]));

    ctx.save();
    ctx.translate(vp.panX, vp.panY);
    ctx.scale(vp.zoom, vp.zoom);

    // Smooth curved Bézier edges
    for (const edge of data.edges) {
      if (!visible.has(edge.from) || !visible.has(edge.to)) continue;
      const a = nodeById.get(edge.from);
      const b = nodeById.get(edge.to);
      if (!a || !b) continue;
      const aDim = nodeDims(data, a);
      const bDim = nodeDims(data, b);
      const sx = a.x + aDim.w;
      const ex = b.x - bDim.w;
      const sameSide = ex >= sx - 40;
      const x1 = sameSide ? sx : a.x;
      const x2 = sameSide ? ex : b.x;
      const cp = Math.max(44, Math.abs(x2 - x1) * 0.5);
      const active = edge.from === selectedId || edge.to === selectedId;
      const progress = Math.min(spawnEase(edge.from), spawnEase(edge.to));

      ctx.save();
      ctx.globalAlpha = progress;
      ctx.beginPath();
      ctx.moveTo(x1, a.y);
      ctx.bezierCurveTo(x1 + cp, a.y, x2 - cp, b.y, x2, b.y);
      ctx.strokeStyle = active ? accent : edgeBase;
      ctx.lineWidth = active ? 2 : 1.5;
      ctx.stroke();
      ctx.restore();
    }

    if (connectingFromId) {
      const a = nodeById.get(connectingFromId);
      if (a) {
        ctx.beginPath();
        ctx.setLineDash([5, 5]);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(pointerWorld.x, pointerWorld.y);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.75;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Modern dark/light card nodes with subtle accent dot & focus ring
    for (const n of data.nodes) {
      if (!visible.has(n.id)) continue;
      const { w, h, r, root } = nodeDims(data, n);
      const selected = n.id === selectedId;
      const hovered = n.id === hoveredId;
      const p = spawnEase(n.id);
      const scale = 0.84 + 0.16 * p;

      ctx.save();
      ctx.translate(n.x, n.y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = p;

      // Card shadow
      ctx.shadowColor = isLight ? 'rgba(24,24,27,0.08)' : 'rgba(0,0,0,0.42)';
      ctx.shadowBlur = selected ? 20 : 12;
      ctx.shadowOffsetY = 4;

      ctx.beginPath();
      ctx.roundRect(-w, -h, w * 2, h * 2, r);
      ctx.fillStyle = root ? rootBg : cardBg;
      ctx.fill();
      ctx.shadowColor = 'transparent';

      // Border + crisp focus ring
      ctx.strokeStyle = selected ? accent : (hovered ? 'rgba(255,255,255,0.22)' : borderCol);
      ctx.lineWidth = selected ? 1.75 : 1;
      ctx.stroke();

      if (selected) {
        ctx.beginPath();
        ctx.roundRect(-w - 4, -h - 4, (w + 4) * 2, (h + 4) * 2, r + 4);
        ctx.strokeStyle = accent;
        ctx.globalAlpha = p * 0.28;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.globalAlpha = p;
      }

      // Small color indicator dot (no loud full-node purple block)
      const dotHex = sanitizeColor(n.color) === '#7c6cfc' ? accent : (sanitizeColor(n.color) || accent);
      ctx.fillStyle = n.status === 'done' ? '#38b778' : (n.status === 'important' ? '#e05a5a' : dotHex);
      ctx.beginPath();
      ctx.arc(-w + 15, 0, 3.6, 0, Math.PI * 2);
      ctx.fill();

      // Optional image avatar
      let textShift = 6;
      if (n.img) {
        let img = imgCache.get(n.img);
        if (!img) {
          img = new Image();
          img.onload = draw;
          img.src = sanitizeImageSrc(n.img);
          imgCache.set(n.img, img);
        }
        if (img.complete && img.naturalWidth > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(-w + 32, 0, 10, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(img, -w + 22, -10, 20, 20);
          ctx.restore();
          textShift = 18;
        }
      }

      // Label
      ctx.fillStyle = ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${root ? '600 13.5px' : '500 12.5px'} ${uiFont}`;
      const label = (n.text || 'Thema').length > 24 ? n.text.slice(0, 22) + '…' : (n.text || 'Thema');
      const ty = n.tags?.length ? -4 : 0;
      ctx.fillText(label, textShift, ty);

      if (n.tags?.length) {
        ctx.font = `500 10px ${uiFont}`;
        ctx.fillStyle = muted;
        ctx.fillText(n.tags.join(', ').slice(0, 26), textShift, 10);
      }

      if (n.collapsed) {
        ctx.fillStyle = muted;
        ctx.font = `600 10px ${uiFont}`;
        ctx.fillText('+', w - 11, 0);
      }

      // Corner resize handle on selected node
      if (selected) {
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.roundRect(w - 6, h - 6, 8, 8, 2);
        ctx.fill();
      }

      // Subtle floating + handle on selected/hovered card
      if (selected || hovered) {
        ctx.beginPath();
        ctx.arc(w + 14, 0, 10, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `600 14px ${uiFont}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('+', w + 14, 0.5);
      }

      ctx.restore();
    }

    ctx.restore();
    scheduleFrameIfAnimating();
  }

  function resize() {
    if (!panel.offsetWidth || !panel.offsetHeight) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = panel.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    draw();
  }

  function pushHistory() {
    const data = getDocData();
    if (data) history.push({ nodes: data.nodes, edges: data.edges });
  }

  function undo() {
    const data = getDocData();
    if (!data) return;
    const prev = history.undo({ nodes: data.nodes, edges: data.edges });
    if (!prev) return;
    store.updateDocData(activeDocId, d => { d.data.nodes = prev.nodes; d.data.edges = prev.edges; });
    draw();
  }

  function redo() {
    const data = getDocData();
    if (!data) return;
    const next = history.redo({ nodes: data.nodes, edges: data.edges });
    if (!next) return;
    store.updateDocData(activeDocId, d => { d.data.nodes = next.nodes; d.data.edges = next.edges; });
    draw();
  }

  function touchData(mutator, { record = true } = {}) {
    if (record) pushHistory();
    store.updateDocData(activeDocId, d => mutator(d.data));
    draw();
  }

  function animateNodeSpawn(id) {
    spawnTimes.set(id, performance.now());
    scheduleFrameIfAnimating();
  }

  function addNode(text = 'Neues Thema', x = null, y = null, parentId = null) {
    const data = getDocData();
    if (!data) return null;
    const dpr = window.devicePixelRatio || 1;
    const cx = x ?? ((canvas.width / dpr) / 2 - data.viewport.panX) / data.viewport.zoom;
    const cy = y ?? ((canvas.height / dpr) / 2 - data.viewport.panY) / data.viewport.zoom;
    const id = genId('mm');
    const accent = cssVar('--accent', '#f5f5f7');
    touchData(d => {
      d.nodes.push({
        id,
        x: Math.round(cx / 16) * 16,
        y: Math.round(cy / 16) * 16,
        text,
        color: parentId ? (d.nodes.find(n => n.id === parentId)?.color || accent) : NODE_DOT_COLORS[d.nodes.length % NODE_DOT_COLORS.length],
        status: '',
        tags: [],
        notes: '',
        collapsed: false,
        img: ''
      });
      if (parentId) d.edges.push({ from: parentId, to: id });
    });
    selectedId = id;
    animateNodeSpawn(id);
    draw();
    return id;
  }

  function addChildToSelected() {
    const data = getDocData();
    if (!data) return;
    const parent = data.nodes.find(n => n.id === selectedId) || data.nodes[0];
    if (!parent) { addNode(t('mm.mainTopic')); return; }
    const childCount = data.edges.filter(e => e.from === parent.id).length;
    const offsetY = (childCount - Math.floor(childCount / 2)) * 72 + (childCount % 2 ? 36 : 0);
    const id = addNode(t('mm.subTopic'), parent.x + 256, parent.y + offsetY, parent.id);
    const node = data.nodes.find(n => n.id === id);
    if (node) setTimeout(() => startInlineEdit(node), 60);
  }

  function addSiblingToSelected() {
    const data = getDocData();
    if (!data || !selectedId) { addChildToSelected(); return; }
    const current = data.nodes.find(n => n.id === selectedId);
    if (!current) return;
    const parentEdge = data.edges.find(e => e.to === current.id);
    const id = addNode(t('mm.newTopic'), current.x, current.y + 76, parentEdge?.from || null);
    const node = data.nodes.find(n => n.id === id);
    if (node) setTimeout(() => startInlineEdit(node), 60);
  }

  function autoLayout() {
    const data = getDocData();
    if (!data || !data.nodes.length) return;
    const visited = new Set();
    const layoutTree = (nodeId, x, y, nodes, edges) => {
      if (visited.has(nodeId)) return;
      visited.add(nodeId);
      const node = nodes.find(n => n.id === nodeId);
      if (!node) return;
      node.x = x;
      node.y = y;
      const children = edges.filter(e => e.from === nodeId && !visited.has(e.to)).map(e => e.to);
      const spacing = 84;
      let startY = y - ((children.length - 1) * spacing) / 2;
      for (const cid of children) {
        layoutTree(cid, x + 260, startY, nodes, edges);
        startY += spacing;
      }
    };
    touchData(d => {
      const roots = d.nodes.filter(n => !d.edges.some(e => e.to === n.id));
      const startRoots = roots.length ? roots : [d.nodes[0]];
      let y = 220;
      for (const root of startRoots) {
        layoutTree(root.id, 260, y, d.nodes, d.edges);
        y += 280;
      }
      for (const n of d.nodes) {
        if (!visited.has(n.id)) layoutTree(n.id, 260, y, d.nodes, d.edges);
      }
    });
  }

  function resetView() {
    const data = getDocData();
    if (!data) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;
    const focus = data.nodes[0];
    touchData(d => {
      d.viewport = focus
        ? { zoom: 1, panX: width / 2 - focus.x, panY: height / 2 - focus.y }
        : { zoom: 1, panX: 0, panY: 0 };
    });
  }

  function editMetadata() {
    const data = getDocData();
    const node = data?.nodes.find(n => n.id === selectedId);
    if (!node) { notify(t('mm.selectFirst'), 'info'); return; }

    const textIn = el('input', { class: 'input', value: node.text });
    const statusIn = el('select', { class: 'input' }, [
      el('option', { value: '', text: t('mm.statusOpen') }),
      el('option', { value: 'done', text: t('mm.statusDone') }),
      el('option', { value: 'important', text: t('mm.statusImportant') })
    ]);
    statusIn.value = node.status || '';
    const tagsIn = el('input', { class: 'input', value: (node.tags || []).join(', '), placeholder: t('mm.tagsPlaceholder') });
    const notesIn = el('textarea', { class: 'input', style: { minHeight: '100px' } }, node.notes || '');
    let chosenColor = sanitizeColor(node.color) || NODE_DOT_COLORS[0];
    let chosenImg = node.img || '';

    const swatches = el('div', { class: 'color-swatches' }, NODE_DOT_COLORS.map(hex => el('button', {
      type: 'button',
      class: `swatch${hex === chosenColor ? ' selected' : ''}`,
      style: { background: hex },
      onClick: (e) => {
        chosenColor = hex;
        swatches.querySelectorAll('.swatch').forEach(s => s.classList.remove('selected'));
        e.currentTarget.classList.add('selected');
      }
    })));

    openModal({
      title: t('mm.detailsTitle'),
      content: [
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('notes.title') }), textIn]),
        el('div', { class: 'field' }, [el('span', { class: 'field-label', text: t('mm.color') }), swatches]),
        el('div', { class: 'field-grid' }, [
          el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('mm.status') }), statusIn]),
          el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('mm.tags') }), tagsIn])
        ]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('mm.notes') }), notesIn]),
        el('div', { style: { display: 'flex', gap: '8px' } }, [
          el('button', {
            type: 'button', class: 'btn sm', text: t('mm.addImage'),
            onClick: async () => {
              const picked = await pickImageDataUrl();
              if (!picked) return;
              if (picked.error) { notify(picked.error, 'error'); return; }
              chosenImg = sanitizeImageSrc(picked.dataUrl);
            }
          }),
          chosenImg ? el('button', { type: 'button', class: 'btn sm', text: t('mm.removeImage'), onClick: () => { chosenImg = ''; } }) : null
        ])
      ],
      onConfirm: () => {
        touchData(d => {
          const target = d.nodes.find(n => n.id === node.id);
          if (!target) return;
          target.text = textIn.value.trim() || target.text;
          target.color = chosenColor;
          target.status = statusIn.value;
          target.tags = tagsIn.value.split(',').map(t => t.trim()).filter(Boolean).slice(0, 12);
          target.notes = notesIn.value;
          target.img = chosenImg;
        });
      }
    });
  }

  function startInlineEdit(node) {
    const data = getDocData();
    if (!data || isEditing) return;
    isEditing = true;
    const rect = canvas.getBoundingClientRect();
    const sx = node.x * data.viewport.zoom + data.viewport.panX + rect.left;
    const sy = node.y * data.viewport.zoom + data.viewport.panY + rect.top;
    const input = el('input', {
      type: 'text',
      value: node.text,
      class: 'input',
      style: {
        position: 'fixed', left: `${sx - 85}px`, top: `${sy - 17}px`, width: '170px',
        zIndex: '250', textAlign: 'center', borderRadius: '9px'
      }
    });
    document.body.appendChild(input);
    input.focus();
    input.select();
    let done = false;
    const finishEdit = (save) => {
      if (done) return;
      done = true;
      const val = input.value.trim();
      input.remove();
      if (save && val) touchData(d => { const t = d.nodes.find(n => n.id === node.id); if (t) t.text = val; });
      // Release edit guard on next tick so Enter/Escape never bubbles into node-creation shortcuts.
      setTimeout(() => { isEditing = false; }, 0);
    };
    input.addEventListener('blur', () => finishEdit(true));
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finishEdit(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
    });
  }

  function deleteSelected() {
    if (!selectedId) return;
    const targetId = selectedId;
    selectedId = null;
    touchData(d => {
      d.nodes = d.nodes.filter(n => n.id !== targetId);
      d.edges = d.edges.filter(e => e.from !== targetId && e.to !== targetId);
    });
  }

  // Mount minimal floating glass-pill toolbar directly inside the canvas panel
  const floatingBar = el('div', { id: 'mm-floating-bar', role: 'toolbar', 'aria-label': t('mm.actionsAria') });
  function populateFloatingBar() {
    floatingBar.setAttribute('aria-label', t('mm.actionsAria'));
    floatingBar.innerHTML = '';
    floatingBar.append(
      el('button', { type: 'button', class: 'mm-pill-btn', title: t('mm.childTitle'), onClick: addChildToSelected }, [
        icon('plus', 13), t('mm.child'), el('span', { class: 'mm-hint-kbd', text: 'Tab' })
      ]),
      el('button', { type: 'button', class: 'mm-pill-btn', title: t('mm.siblingTitle'), onClick: addSiblingToSelected }, [
        t('mm.sibling'), el('span', { class: 'mm-hint-kbd', text: 'Enter' })
      ]),
      el('div', { class: 'mm-pill-sep' }),
      el('button', { type: 'button', class: 'mm-pill-btn', title: t('mm.details'), onClick: editMetadata }, [icon('edit', 13)]),
      el('button', { type: 'button', class: 'mm-pill-btn', title: t('mm.layoutTitle'), onClick: autoLayout }, [t('mm.layout')]),
      el('button', { type: 'button', class: 'mm-pill-btn', title: t('mm.center'), onClick: resetView }, [icon('focus', 13)]),
      el('div', { class: 'mm-pill-sep' }),
      el('button', {
        type: 'button', class: 'mm-pill-btn danger', title: t('mm.delete'),
        onClick: async () => {
          if (selectedId) deleteSelected();
          else if (await confirmDialog(t('mm.clearTitle'), t('mm.clearMsg'), t('action.clear'))) {
            touchData(d => { d.nodes = []; d.edges = []; });
          }
        }
      }, [icon('trash', 13)])
    );
  }
  populateFloatingBar();
  panel.appendChild(floatingBar);

  canvas.addEventListener('mousedown', (e) => {
    const data = getDocData();
    if (!data) return;
    const { x, y } = toWorld(e);
    pointerWorld = { x, y };

    const resizeTarget = hitResizeHandle(data, x, y);
    if (resizeTarget) {
      pushHistory();
      resizingNodeId = resizeTarget.id;
      canvas.style.cursor = 'nwse-resize';
      return;
    }
    const addTarget = hitAddButton(data, x, y);
    if (addTarget) {
      selectedId = addTarget.id;
      addChildToSelected();
      return;
    }
    const hit = hitNode(data, x, y);
    if (hit && e.shiftKey) {
      connectingFromId = hit.id;
      return;
    }
    if (hit) {
      selectedId = hit.id;
      pushHistory();
      dragging = true;
      canvas.style.cursor = 'grabbing';
    } else {
      selectedId = null;
      panning = true;
      panStart = { x: e.clientX - data.viewport.panX, y: e.clientY - data.viewport.panY };
      canvas.style.cursor = 'grabbing';
    }
    draw();
  });

  window.addEventListener('mousemove', (e) => {
    if (store.getActiveDoc()?.type !== 'mindmap') return;
    const data = getDocData();
    if (!data) return;
    const { x, y } = toWorld(e);
    pointerWorld = { x, y };

    if (panning) {
      data.viewport.panX = e.clientX - panStart.x;
      data.viewport.panY = e.clientY - panStart.y;
      draw();
      return;
    }
    if (resizingNodeId) {
      const node = data.nodes.find(n => n.id === resizingNodeId);
      if (node) {
        node.w = Math.round(Math.max(60, Math.min(280, Math.abs(x - node.x))));
        node.h = Math.round(Math.max(20, Math.min(160, Math.abs(y - node.y))));
        draw();
      }
      return;
    }
    if (dragging && selectedId) {
      const node = data.nodes.find(n => n.id === selectedId);
      if (node) {
        node.x = Math.round(x / 16) * 16;
        node.y = Math.round(y / 16) * 16;
        draw();
      }
      return;
    }
    if (connectingFromId) { draw(); return; }

    const hovered = hitNode(data, x, y);
    const nextHover = hovered?.id || null;
    if (nextHover !== hoveredId) {
      hoveredId = nextHover;
      draw();
    }
    canvas.style.cursor = hitResizeHandle(data, x, y) ? 'nwse-resize' : (hitAddButton(data, x, y) ? 'pointer' : (hovered ? 'grab' : 'default'));
    if (hovered && (hovered.notes || hovered.tags?.length)) {
      tooltip.innerHTML = '';
      tooltip.appendChild(el('div', { text: hovered.text, style: { fontWeight: '600', marginBottom: '4px' } }));
      if (hovered.tags?.length) tooltip.appendChild(el('div', { text: hovered.tags.join(', '), style: { color: 'var(--accent)', fontSize: '11px', marginBottom: '4px' } }));
      if (hovered.notes) tooltip.appendChild(el('div', { text: hovered.notes, style: { color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' } }));
      tooltip.style.left = `${Math.min(e.clientX + 14, window.innerWidth - 260)}px`;
      tooltip.style.top = `${Math.min(e.clientY + 14, window.innerHeight - 160)}px`;
      tooltip.style.display = 'block';
    } else {
      tooltip.style.display = 'none';
    }
  });

  window.addEventListener('mouseup', (e) => {
    const data = getDocData();
    if (!data) return;
    if (resizingNodeId) { resizingNodeId = null; canvas.style.cursor = 'default'; store.updateDocData(activeDocId, () => {}); }
    if (panning) { panning = false; canvas.style.cursor = 'default'; store.updateDocData(activeDocId, () => {}); }
    if (dragging) { dragging = false; canvas.style.cursor = 'default'; store.updateDocData(activeDocId, () => {}); }
    if (connectingFromId) {
      const { x, y } = toWorld(e);
      const target = hitNode(data, x, y);
      if (target && target.id !== connectingFromId) {
        const fromId = connectingFromId;
        touchData(d => {
          const idx = d.edges.findIndex(ed =>
            (ed.from === fromId && ed.to === target.id) || (ed.from === target.id && ed.to === fromId));
          if (idx >= 0) d.edges.splice(idx, 1);
          else d.edges.push({ from: fromId, to: target.id });
        });
      }
      connectingFromId = null;
      draw();
    }
  });

  canvas.addEventListener('mouseleave', () => { tooltip.style.display = 'none'; hoveredId = null; draw(); });

  canvas.addEventListener('dblclick', (e) => {
    const data = getDocData();
    if (!data) return;
    const { x, y } = toWorld(e);
    const hit = hitNode(data, x, y);
    if (hit) { selectedId = hit.id; startInlineEdit(hit); }
    else { addNode(t('mm.newTopic'), x, y); }
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const data = getDocData();
    if (!data) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const oldZoom = data.viewport.zoom;
    const nextZoom = Math.max(0.25, Math.min(4, oldZoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    data.viewport.panX = mx - (mx - data.viewport.panX) * (nextZoom / oldZoom);
    data.viewport.panY = my - (my - data.viewport.panY) * (nextZoom / oldZoom);
    data.viewport.zoom = nextZoom;
    draw();
  }, { passive: false });

  document.addEventListener('keydown', (e) => {
    if (store.getActiveDoc()?.type !== 'mindmap') return;
    if (isEditing) return;
    const target = e.target;
    if (target && typeof target.matches === 'function' && target.matches('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
    const sc = store.state.settings.shortcuts || {};
    if (matchesShortcut(e, sc.mmChild || 'Tab')) { e.preventDefault(); addChildToSelected(); }
    else if (matchesShortcut(e, sc.mmSibling || 'Enter')) { e.preventDefault(); addSiblingToSelected(); }
    else if ((matchesShortcut(e, sc.mmDelete || 'Delete') || e.key === 'Backspace') && selectedId) { e.preventDefault(); deleteSelected(); }
  });

  function addNodesFromAi(entries) {
    const data = getDocData();
    if (!data || !Array.isArray(entries) || !entries.length) return 0;
    let added = 0;
    touchData(d => {
      for (const entry of entries) {
        const text = String(entry.text || '').trim();
        if (!text) continue;
        let parent = null;
        if (entry.parent) {
          const pLower = entry.parent.toLowerCase();
          parent = d.nodes.find(n => n.text.toLowerCase() === pLower);
        }
        if (!parent) parent = d.nodes.find(n => n.id === selectedId) || d.nodes[0] || null;
        const id = genId('mm');
        const siblings = parent ? d.edges.filter(ed => ed.from === parent.id).length : d.nodes.length;
        const x = parent ? parent.x + 260 : 260;
        const y = parent ? parent.y + (siblings - 1) * 76 : 220 + siblings * 76;
        d.nodes.push({
          id, x, y, text: text.slice(0, 120),
          color: parent?.color || NODE_DOT_COLORS[d.nodes.length % NODE_DOT_COLORS.length],
          status: '', tags: [], notes: String(entry.notes || '').slice(0, 4000),
          collapsed: false, img: ''
        });
        if (parent) d.edges.push({ from: parent.id, to: id });
        animateNodeSpawn(id);
        added++;
      }
    });
    return added;
  }

  new ResizeObserver(resize).observe(panel);

  function buildToolbar() {
    // Mindmap uses its own floating pill toolbar inside the canvas.
    return el('div', { class: 'toolbar-group', dataset: { toolbar: 'mindmap' } });
  }

  return {
    buildToolbar,
    addNodesFromAi,
    undo,
    redo,
    refreshLocale: populateFloatingBar,
    refresh: () => draw(),
    load(doc) {
      activeDocId = doc.id;
      selectedId = doc.data?.nodes?.[0]?.id || null;
      hoveredId = null;
      resizingNodeId = null;
      isEditing = false;
      history.reset();
      requestAnimationFrame(resize);
    }
  };
}
