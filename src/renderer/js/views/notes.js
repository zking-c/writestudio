// src/renderer/js/views/notes.js
// Sticky notes grid with pinning, color cycling, and full i18n.

import { $, el, icon } from '../ui.js';
import { t } from '../i18n.mjs';
import { genId } from '../../../shared/schema.mjs';

const COLORS = ['yellow', 'blue', 'green', 'pink', 'purple'];

export function createNotesView(store) {
  const grid = $('notes-grid');
  let activeDocId = null;
  let toolbarEl = null;

  function getItems() {
    const doc = store.getDoc(activeDocId);
    return doc?.type === 'notes' ? doc.data.items : null;
  }

  function addNote() {
    const items = getItems();
    if (!items) return;
    store.updateDocData(activeDocId, d => {
      d.data.items.push({
        id: genId('nt'),
        title: '',
        body: '',
        color: COLORS[d.data.items.length % COLORS.length],
        pinned: false
      });
    });
    render();
  }

  function render() {
    const items = getItems();
    grid.innerHTML = '';
    if (!items) return;

    const sorted = [...items].sort((a, b) => Number(b.pinned) - Number(a.pinned));
    for (const note of sorted) {
      const card = el('article', { class: `sticky-note ${note.color || 'yellow'}` }, [
        el('div', { class: 'note-head' }, [
          el('button', {
            type: 'button',
            class: 'row-btn',
            title: note.pinned ? t('notes.unpin') : t('notes.pin'),
            style: { color: note.pinned ? 'var(--accent)' : 'var(--text-muted)' },
            onClick: () => {
              store.updateDocData(activeDocId, d => {
                const target = d.data.items.find(x => x.id === note.id);
                if (target) target.pinned = !target.pinned;
              });
              render();
            }
          }, [icon('pin', 13)]),
          el('input', {
            class: 'note-title',
            type: 'text',
            value: note.title || '',
            placeholder: t('notes.title'),
            onInput: (e) => {
              store.updateDocData(activeDocId, d => {
                const target = d.data.items.find(x => x.id === note.id);
                if (target) target.title = e.target.value;
              });
            }
          })
        ]),
        el('textarea', {
          class: 'note-body',
          placeholder: t('notes.placeholder'),
          onInput: (e) => {
            store.updateDocData(activeDocId, d => {
              const target = d.data.items.find(x => x.id === note.id);
              if (target) target.body = e.target.value;
            });
          }
        }, note.body || ''),
        el('div', { class: 'note-foot' }, [
          el('button', {
            type: 'button',
            class: 'btn sm',
            text: t('notes.color'),
            style: { height: '22px', fontSize: '11px' },
            onClick: () => {
              store.updateDocData(activeDocId, d => {
                const target = d.data.items.find(x => x.id === note.id);
                if (target) target.color = COLORS[(COLORS.indexOf(target.color) + 1) % COLORS.length];
              });
              render();
            }
          }),
          el('button', {
            type: 'button',
            class: 'row-btn danger',
            title: t('notes.delete'),
            onClick: () => {
              store.updateDocData(activeDocId, d => {
                d.data.items = d.data.items.filter(x => x.id !== note.id);
              });
              render();
            }
          }, [icon('trash', 13)])
        ])
      ]);
      grid.appendChild(card);
    }

    grid.appendChild(el('button', {
      type: 'button',
      class: 'story-add-card',
      style: { minHeight: '190px' },
      onClick: addNote
    }, [icon('plus', 20), el('span', { text: t('notes.new') })]));
  }

  function populateToolbar() {
    if (!toolbarEl) return;
    toolbarEl.innerHTML = '';
    toolbarEl.appendChild(el('button', { type: 'button', class: 'tb-btn', text: t('notes.addBtn'), onClick: addNote }));
  }

  function buildToolbar() {
    toolbarEl = el('div', { class: 'toolbar-group', dataset: { toolbar: 'notes' } });
    populateToolbar();
    return toolbarEl;
  }

  return {
    buildToolbar,
    refreshLocale() { populateToolbar(); render(); },
    load(doc) { activeDocId = doc.id; render(); }
  };
}
