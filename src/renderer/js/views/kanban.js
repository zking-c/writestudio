// src/renderer/js/views/kanban.js
// Kanban board with drag-and-drop cards, editable column titles, priorities, and full i18n.

import { $, el, icon, openModal, confirmDialog, notify } from '../ui.js';
import { t } from '../i18n.mjs';
import { genId } from '../../../shared/schema.mjs';

const COL_COLORS = ['#4b84b8', '#d4a359', '#3f9e68', '#c9544d', '#7b6fa8'];
const CARD_COLORS = [null, '#4b84b8', '#d4a359', '#3f9e68', '#c9544d'];

export function createKanbanView(store) {
  const board = $('kanban-board');
  let activeDocId = null;
  let dragState = null;
  let toolbarEl = null;

  function prioLabel(p) {
    return t(`kanban.${p || 'low'}`);
  }

  function getData() {
    const doc = store.getDoc(activeDocId);
    return doc?.type === 'kanban' ? doc.data : null;
  }

  function addColumn() {
    const data = getData();
    if (!data) return;
    store.updateDocData(activeDocId, d => {
      d.data.columns.push({
        id: genId('col'),
        title: t('kanban.newCol'),
        color: COL_COLORS[d.data.columns.length % COL_COLORS.length],
        cards: []
      });
    });
    render();
  }

  function openAddCard(colId) {
    const titleIn = el('input', { class: 'input', placeholder: t('kanban.cardTitle') });
    const descIn = el('textarea', { class: 'input', placeholder: t('kanban.cardDesc') });
    const prioIn = el('select', { class: 'input' }, [
      el('option', { value: 'low', text: t('kanban.low') }),
      el('option', { value: 'med', text: t('kanban.med') }),
      el('option', { value: 'high', text: t('kanban.high') })
    ]);
    openModal({
      title: t('kanban.newCard'),
      okLabel: t('action.add'),
      content: [
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('notes.title') }), titleIn]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('kanban.desc') }), descIn]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('kanban.priority') }), prioIn])
      ],
      onConfirm: () => {
        const title = titleIn.value.trim();
        if (!title) { notify(t('kanban.titleRequired'), 'error'); return false; }
        store.updateDocData(activeDocId, d => {
          const col = d.data.columns.find(c => c.id === colId);
          if (col) col.cards.push({ id: genId('crd'), title, desc: descIn.value.trim(), priority: prioIn.value, color: null });
        });
        render();
      }
    });
    setTimeout(() => titleIn.focus(), 50);
  }

  function render() {
    const data = getData();
    board.innerHTML = '';
    if (!data) return;

    data.columns.forEach(col => {
      const cardsWrap = el('div', {
        class: 'kanban-cards',
        onDragOver: (e) => { e.preventDefault(); cardsWrap.classList.add('over'); },
        onDragLeave: () => cardsWrap.classList.remove('over'),
        onDrop: (e) => {
          e.preventDefault();
          cardsWrap.classList.remove('over');
          if (!dragState) return;
          const { fromColId, cardId } = dragState;
          dragState = null;
          store.updateDocData(activeDocId, d => {
            const src = d.data.columns.find(c => c.id === fromColId);
            const dst = d.data.columns.find(c => c.id === col.id);
            if (!src || !dst) return;
            const idx = src.cards.findIndex(k => k.id === cardId);
            if (idx < 0) return;
            const [moved] = src.cards.splice(idx, 1);
            dst.cards.push(moved);
          });
          render();
        }
      });

      col.cards.forEach(card => {
        const cardEl = el('article', {
          class: 'kanban-card',
          draggable: 'true',
          style: card.color ? { borderLeft: `3px solid ${card.color}` } : null,
          onDragStart: () => { dragState = { fromColId: col.id, cardId: card.id }; setTimeout(() => cardEl.classList.add('dragging'), 0); },
          onDragEnd: () => { cardEl.classList.remove('dragging'); dragState = null; }
        }, [
          el('div', { class: 'kanban-card-title', text: card.title }),
          card.desc ? el('div', { class: 'kanban-card-desc', text: card.desc }) : null,
          el('div', { class: 'kanban-card-foot' }, [
            el('span', { class: `prio-tag ${card.priority || 'low'}`, text: prioLabel(card.priority) }),
            el('div', { class: 'spacer' }),
            el('button', {
              type: 'button', class: 'btn sm', text: t('kanban.color'), style: { height: '20px', fontSize: '10.5px', padding: '0 6px' },
              onClick: () => {
                store.updateDocData(activeDocId, d => {
                  const target = d.data.columns.find(c => c.id === col.id)?.cards.find(k => k.id === card.id);
                  if (target) target.color = CARD_COLORS[(CARD_COLORS.indexOf(target.color ?? null) + 1) % CARD_COLORS.length];
                });
                render();
              }
            }),
            el('button', {
              type: 'button', class: 'row-btn danger', title: t('kanban.deleteCard'),
              onClick: () => {
                store.updateDocData(activeDocId, d => {
                  const c = d.data.columns.find(x => x.id === col.id);
                  if (c) c.cards = c.cards.filter(k => k.id !== card.id);
                });
                render();
              }
            }, [icon('close', 12)])
          ])
        ]);
        cardsWrap.appendChild(cardEl);
      });

      board.appendChild(el('section', { class: 'kanban-col' }, [
        el('div', { class: 'kanban-col-head' }, [
          el('span', { class: 'col-dot', style: { background: col.color } }),
          el('input', {
            class: 'kanban-col-title',
            value: col.title,
            onInput: (e) => {
              store.updateDocData(activeDocId, d => {
                const c = d.data.columns.find(x => x.id === col.id);
                if (c) c.title = e.target.value;
              });
            }
          }),
          el('span', { class: 'kanban-count', text: String(col.cards.length) }),
          el('button', {
            type: 'button', class: 'row-btn danger', title: t('kanban.clearCol'),
            onClick: async () => {
              if (!col.cards.length) return;
              if (!(await confirmDialog(t('kanban.clearCol'), t('kanban.clearColMsg', { count: col.cards.length, title: col.title }), t('action.clear')))) return;
              store.updateDocData(activeDocId, d => {
                const c = d.data.columns.find(x => x.id === col.id);
                if (c) c.cards = [];
              });
              render();
            }
          }, [icon('trash', 12)]),
          el('button', {
            type: 'button', class: 'row-btn danger', title: t('kanban.deleteCol'),
            onClick: () => {
              store.updateDocData(activeDocId, d => {
                d.data.columns = d.data.columns.filter(x => x.id !== col.id);
              });
              render();
            }
          }, [icon('close', 12)])
        ]),
        cardsWrap,
        el('button', { type: 'button', class: 'btn sm', text: t('kanban.addCardBtn'), onClick: () => openAddCard(col.id) })
      ]));
    });

    board.appendChild(el('button', {
      type: 'button',
      class: 'btn',
      text: t('kanban.addColBtn'),
      style: { minWidth: '140px', borderStyle: 'dashed', background: 'transparent' },
      onClick: addColumn
    }));
  }

  function populateToolbar() {
    if (!toolbarEl) return;
    toolbarEl.innerHTML = '';
    toolbarEl.append(
      el('button', { type: 'button', class: 'tb-btn', text: t('kanban.addCardBtn'), onClick: () => { const d = getData(); if (d?.columns[0]) openAddCard(d.columns[0].id); } }),
      el('button', { type: 'button', class: 'tb-btn', text: t('kanban.addColBtn'), onClick: addColumn })
    );
  }

  function buildToolbar() {
    toolbarEl = el('div', { class: 'toolbar-group', dataset: { toolbar: 'kanban' } });
    populateToolbar();
    return toolbarEl;
  }

  return {
    buildToolbar,
    refreshLocale() { populateToolbar(); render(); },
    load(doc) { activeDocId = doc.id; render(); }
  };
}
