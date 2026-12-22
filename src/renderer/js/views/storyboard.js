// src/renderer/js/views/storyboard.js
// Drag-and-drop scene grid with safe visual metadata modal and full i18n.

import { $, el, icon, openModal, notify } from '../ui.js';
import { pickImageDataUrl } from '../api.js';
import { t } from '../i18n.mjs';
import { sanitizeColor, sanitizeImageSrc } from '../../../shared/sanitize.mjs';
import { genId } from '../../../shared/schema.mjs';

const SCENE_TYPES = ['szene', 'action', 'dialogue'];
const BG_SWATCHES = ['#232830', '#1d3557', '#264653', '#3a2d34', '#2f3e2e', '#433827'];

export function createStoryboardView(store) {
  const grid = $('storyboard-grid');
  let activeDocId = null;
  let draggedId = null;
  let toolbarEl = null;

  function typeLabel(tp) {
    if (tp === 'action') return t('sb.action');
    if (tp === 'dialogue') return t('sb.dialogue');
    return t('sb.scene');
  }

  function getNodes() {
    const doc = store.getDoc(activeDocId);
    return doc?.type === 'storyboard' ? doc.data.nodes : null;
  }

  function addScene() {
    if (!getNodes()) return;
    store.updateDocData(activeDocId, d => {
      const idx = d.data.nodes.length + 1;
      d.data.nodes.push({
        id: genId('sc'),
        sceneId: String(idx),
        title: '',
        desc: '',
        type: 'szene',
        location: '',
        time: '',
        duration: '',
        visual: '',
        bg: BG_SWATCHES[idx % BG_SWATCHES.length],
        img: ''
      });
    });
    render();
  }

  function moveScene(id, delta) {
    const nodes = getNodes();
    if (!nodes) return;
    const idx = nodes.findIndex(n => n.id === id);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= nodes.length) return;
    store.updateDocData(activeDocId, d => {
      const [item] = d.data.nodes.splice(idx, 1);
      d.data.nodes.splice(next, 0, item);
    });
    render();
  }

  function openSetupModal(node) {
    const sceneIdIn = el('input', { class: 'input', value: node.sceneId || '', placeholder: '1A' });
    const locIn = el('input', { class: 'input', value: node.location || '', placeholder: t('sb.locationPlaceholder') });
    const timeIn = el('input', { class: 'input', value: node.time || '', placeholder: t('sb.timePlaceholder') });
    const durIn = el('input', { class: 'input', value: node.duration || '', placeholder: '02:30' });
    const imgIn = el('input', { class: 'input', value: node.img || '', placeholder: 'https://...' });
    const visualIn = el('input', { class: 'input', value: node.visual || '', maxlength: '4', placeholder: t('sb.symbolPlaceholder') });
    let chosenBg = sanitizeColor(node.bg) || BG_SWATCHES[0];
    const bgPicker = el('input', { type: 'color', value: chosenBg, class: 'tb-color', style: { width: '40px', height: '30px' }, onInput: e => { chosenBg = e.target.value; } });
    const swatches = el('div', { class: 'color-swatches' }, [
      ...BG_SWATCHES.map(hex => el('button', {
        type: 'button',
        class: `swatch${hex === chosenBg ? ' selected' : ''}`,
        style: { background: hex },
        onClick: (e) => {
          chosenBg = hex;
          bgPicker.value = hex;
          swatches.querySelectorAll('.swatch').forEach(s => s.classList.remove('selected'));
          e.currentTarget.classList.add('selected');
        }
      })),
      bgPicker
    ]);

    const uploadBtn = el('button', {
      type: 'button',
      class: 'btn sm',
      text: t('sb.pickImg'),
      onClick: async () => {
        const picked = await pickImageDataUrl();
        if (!picked) return;
        if (picked.error) { notify(picked.error, 'error'); return; }
        imgIn.value = picked.dataUrl;
      }
    });

    openModal({
      title: t('sb.setupTitle'),
      content: [
        el('div', { class: 'field-grid' }, [
          el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sb.sceneNo') }), sceneIdIn]),
          el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sb.location') }), locIn]),
          el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sb.time') }), timeIn]),
          el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sb.duration') }), durIn])
        ]),
        el('div', { class: 'field' }, [
          el('span', { class: 'field-label', text: t('sb.coverImg') }),
          imgIn,
          el('div', {}, [uploadBtn])
        ]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sb.symbol') }), visualIn]),
        el('div', { class: 'field' }, [el('span', { class: 'field-label', text: t('sb.bgColor') }), swatches])
      ],
      onConfirm: () => {
        const safeImg = imgIn.value.trim() ? sanitizeImageSrc(imgIn.value.trim()) : '';
        if (imgIn.value.trim() && !safeImg) {
          notify(t('sb.invalidImgUrl'), 'error');
          return false;
        }
        store.updateDocData(activeDocId, d => {
          const target = d.data.nodes.find(n => n.id === node.id);
          if (!target) return;
          target.sceneId = sceneIdIn.value.trim();
          target.location = locIn.value.trim();
          target.time = timeIn.value.trim();
          target.duration = durIn.value.trim();
          target.img = safeImg;
          target.visual = visualIn.value.trim();
          target.bg = sanitizeColor(chosenBg) || BG_SWATCHES[0];
        });
        render();
      }
    });
  }

  function render() {
    const nodes = getNodes();
    grid.innerHTML = '';
    if (!nodes) return;

    nodes.forEach((card, i) => {
      const safeImg = sanitizeImageSrc(card.img);
      const safeBg = sanitizeColor(card.bg) || BG_SWATCHES[0];
      const sceneEl = el('div', {
        class: 'card-scene',
        style: safeImg ? { backgroundImage: `url("${safeImg}")` } : { background: safeBg },
        onDblClick: () => openSetupModal(card)
      }, [
        el('span', { class: 'card-badge', text: `#${card.sceneId || i + 1}` }),
        el('div', { class: 'card-meta-top' }, [
          card.duration ? el('span', { class: 'card-chip', text: card.duration }) : null,
          card.time ? el('span', { class: 'card-chip', text: card.time }) : null
        ]),
        !safeImg && card.visual ? el('span', { text: card.visual, style: { fontSize: '30px', opacity: '0.65' } }) : null,
        el('button', {
          type: 'button',
          class: `card-type-btn ${card.type || 'szene'}`,
          text: typeLabel(card.type),
          onClick: (e) => {
            e.stopPropagation();
            const next = SCENE_TYPES[(SCENE_TYPES.indexOf(card.type) + 1) % SCENE_TYPES.length];
            store.updateDocData(activeDocId, d => {
              const target = d.data.nodes.find(n => n.id === card.id);
              if (target) target.type = next;
            });
            render();
          }
        }),
        card.location ? el('span', { class: 'card-loc', text: card.location }) : null
      ]);

      const titleIn = el('input', {
        class: 'card-title-input',
        type: 'text',
        value: card.title || '',
        placeholder: t('sb.titlePlaceholder'),
        onInput: (e) => {
          store.updateDocData(activeDocId, d => {
            const target = d.data.nodes.find(n => n.id === card.id);
            if (target) target.title = e.target.value;
          });
        }
      });

      const descIn = el('textarea', {
        class: 'card-desc-input',
        placeholder: t('sb.descPlaceholder'),
        onInput: (e) => {
          store.updateDocData(activeDocId, d => {
            const target = d.data.nodes.find(n => n.id === card.id);
            if (target) target.desc = e.target.value;
          });
        }
      }, card.desc || '');

      const cardEl = el('article', {
        class: 'story-card',
        draggable: 'true',
        onDragStart: () => { draggedId = card.id; setTimeout(() => cardEl.classList.add('dragging'), 0); },
        onDragEnd: () => { draggedId = null; cardEl.classList.remove('dragging'); },
        onDragOver: (e) => { e.preventDefault(); if (draggedId && draggedId !== card.id) cardEl.classList.add('drag-over'); },
        onDragLeave: () => cardEl.classList.remove('drag-over'),
        onDrop: (e) => {
          e.preventDefault();
          cardEl.classList.remove('drag-over');
          if (!draggedId || draggedId === card.id) return;
          store.updateDocData(activeDocId, d => {
            const arr = d.data.nodes;
            const from = arr.findIndex(n => n.id === draggedId);
            const to = arr.findIndex(n => n.id === card.id);
            if (from < 0 || to < 0) return;
            const [moved] = arr.splice(from, 1);
            arr.splice(to, 0, moved);
          });
          render();
        }
      }, [
        sceneEl,
        el('div', { class: 'card-body' }, [titleIn, descIn]),
        el('div', { class: 'card-foot' }, [
          el('button', { type: 'button', class: 'row-btn', title: t('sb.moveLeft'), onClick: () => moveScene(card.id, -1) }, [icon('chevronLeft', 13)]),
          el('button', { type: 'button', class: 'row-btn', title: t('sb.moveRight'), onClick: () => moveScene(card.id, 1) }, [icon('chevronRight', 13)]),
          el('button', { type: 'button', class: 'btn sm', text: t('sb.setup'), style: { height: '22px', fontSize: '11px' }, onClick: () => openSetupModal(card) }),
          el('div', { class: 'spacer' }),
          el('button', {
            type: 'button',
            class: 'row-btn danger',
            title: t('sb.delete'),
            onClick: () => {
              store.updateDocData(activeDocId, d => {
                d.data.nodes = d.data.nodes.filter(n => n.id !== card.id);
              });
              render();
            }
          }, [icon('trash', 13)])
        ])
      ]);
      grid.appendChild(cardEl);
    });

    grid.appendChild(el('button', {
      type: 'button',
      class: 'story-add-card',
      onClick: addScene
    }, [icon('plus', 24), el('span', { text: t('sb.newScene') })]));
  }

  function populateToolbar() {
    if (!toolbarEl) return;
    toolbarEl.innerHTML = '';
    toolbarEl.appendChild(el('button', { type: 'button', class: 'tb-btn', text: t('sb.addBtn'), onClick: addScene }));
  }

  function buildToolbar() {
    toolbarEl = el('div', { class: 'toolbar-group', dataset: { toolbar: 'storyboard' } });
    populateToolbar();
    return toolbarEl;
  }

  return {
    buildToolbar,
    refreshLocale() { populateToolbar(); render(); },
    load(doc) { activeDocId = doc.id; render(); }
  };
}
