// src/renderer/js/views/table.js
// Spreadsheet-style table editor with keyboard navigation, CSV export, and full i18n.

import { $, el, icon, notify } from '../ui.js';
import { t } from '../i18n.mjs';

export function createTableView(store, { onExportCsv }) {
  const tableEl = $('data-table');
  let activeDocId = null;
  let toolbarEl = null;

  function getTable() {
    const doc = store.getDoc(activeDocId);
    return doc?.type === 'table' ? doc.data : null;
  }

  function focusCell(row, col) {
    const target = tableEl.querySelector(`.cell-input[data-row="${row}"][data-col="${col}"]`);
    if (target) target.focus();
  }

  function render() {
    const data = getTable();
    tableEl.innerHTML = '';
    if (!data) return;

    const headRow = el('tr', {}, [el('th', { class: 'row-num', text: '#' })]);
    data.headers.forEach((header, ci) => {
      const inp = el('input', {
        class: 'col-header',
        type: 'text',
        value: header,
        placeholder: t('table.col', { n: ci + 1 }),
        onInput: (e) => {
          store.updateDocData(activeDocId, d => { d.data.headers[ci] = e.target.value; });
        }
      });
      const delBtn = el('button', {
        type: 'button',
        class: 'row-btn danger',
        title: t('table.deleteCol'),
        onClick: () => deleteCol(ci)
      }, [icon('close', 12)]);
      headRow.appendChild(el('th', {}, [el('div', { class: 'th-inner' }, [inp, delBtn])]));
    });
    tableEl.appendChild(el('thead', {}, [headRow]));

    const tbody = el('tbody');
    data.rows.forEach((row, ri) => {
      const tr = el('tr', {}, [el('td', { class: 'row-num', text: String(ri + 1) })]);
      data.headers.forEach((_, ci) => {
        const cell = el('input', {
          class: 'cell-input',
          type: 'text',
          value: row[ci] ?? '',
          dataset: { row: String(ri), col: String(ci) },
          onInput: (e) => {
            store.updateDocData(activeDocId, d => { d.data.rows[ri][ci] = e.target.value; });
          },
          onKeyDown: (e) => {
            if (e.key === 'ArrowUp') { e.preventDefault(); focusCell(ri - 1, ci); }
            else if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
              e.preventDefault();
              if (ri + 1 < data.rows.length) focusCell(ri + 1, ci);
              else { addRow(); focusCell(ri + 1, ci); }
            }
          }
        });
        tr.appendChild(el('td', {}, [cell]));
      });
      tbody.appendChild(tr);
    });
    tableEl.appendChild(tbody);
  }

  function addRow() {
    const data = getTable();
    if (!data) return;
    store.updateDocData(activeDocId, d => {
      d.data.rows.push(Array(d.data.headers.length).fill(''));
    });
    render();
  }

  function removeLastRow() {
    const data = getTable();
    if (!data || data.rows.length <= 1) return;
    store.updateDocData(activeDocId, d => { d.data.rows.pop(); });
    render();
  }

  function addCol() {
    const data = getTable();
    if (!data) return;
    store.updateDocData(activeDocId, d => {
      const letter = String.fromCharCode(65 + (d.data.headers.length % 26));
      d.data.headers.push(t('table.col', { n: letter }));
      d.data.rows.forEach(r => r.push(''));
    });
    render();
  }

  function deleteCol(ci) {
    const data = getTable();
    if (!data || data.headers.length <= 1) {
      notify(t('table.keepOneCol'), 'info');
      return;
    }
    store.updateDocData(activeDocId, d => {
      d.data.headers.splice(ci, 1);
      d.data.rows.forEach(r => r.splice(ci, 1));
    });
    render();
  }

  function populateToolbar() {
    if (!toolbarEl) return;
    toolbarEl.innerHTML = '';
    toolbarEl.append(
      el('button', { type: 'button', class: 'tb-btn', text: t('table.addRow'), onClick: addRow }),
      el('button', { type: 'button', class: 'tb-btn', text: t('table.removeRow'), onClick: removeLastRow }),
      el('button', { type: 'button', class: 'tb-btn', text: t('table.addCol'), onClick: addCol }),
      el('div', { class: 'tb-sep' }),
      el('button', { type: 'button', class: 'tb-btn', text: t('table.exportCsv'), onClick: () => onExportCsv?.() })
    );
  }

  function buildToolbar() {
    toolbarEl = el('div', { class: 'toolbar-group', dataset: { toolbar: 'table' } });
    populateToolbar();
    return toolbarEl;
  }

  return {
    buildToolbar,
    refreshLocale() { populateToolbar(); render(); },
    load(doc) { activeDocId = doc.id; render(); }
  };
}
