// src/renderer/js/app.js
// Main renderer coordinator: bootstrap, sidebar, tabs, menus, shortcuts, settings, import/export.

import { api, pickFileText } from './api.js';
import { createStore } from './store.mjs';
import { $, el, icon, notify, openModal, closeModal, initModal, confirmDialog, openContextMenu, initContextMenuDismiss } from './ui.js';
import { applyDomTranslations, getLocale, setLocale, t } from './i18n.mjs';
import { openStructuredSettings } from './settings.js';
import { DEFAULT_ACCENT, DEFAULT_ACCENT_LIGHT, DEFAULT_UI_FONT } from '../../shared/schema.mjs';
import { matchesShortcut } from '../../shared/shortcuts.mjs';
import { sanitizeColor, sanitizeFilename, sanitizeHtml, sanitizeImageSrc } from '../../shared/sanitize.mjs';
import { buildExportHtml, extractBodyHtml, extractReferencedFontIds, htmlToMd, mdToHtml, parseCsv, serializeCsv } from '../../shared/converters.mjs';
import { createTextView } from './views/text.js';
import { createTableView } from './views/table.js';
import { createStoryboardView } from './views/storyboard.js';
import { createNotesView } from './views/notes.js';
import { createKanbanView } from './views/kanban.js';
import { createMindmapView } from './views/mindmap.js';
import { createWhiteboardView } from './views/whiteboard.js';
import { createAiView } from './views/ai.js';
import { createPhotopeaView } from './views/photopea.js';

const TYPE_IDS = ['text', 'table', 'storyboard', 'notes', 'kanban', 'mindmap', 'whiteboard', 'aichat'];
const BG_PATTERN_IDS = ['grid-none', 'grid-dots', 'grid-lines', 'grid-cross', 'grid-hex'];

const store = createStore(api, { debounceMs: 450 });
let lastAppliedLocale = null;

function dateLocaleTag() {
  return getLocale() === 'en' ? 'en-US' : 'de-DE';
}

function hydrateNewItemMenu() {
  const newMenu = $('new-item-menu');
  if (!newMenu) return;
  newMenu.innerHTML = '';
  TYPE_IDS.filter(id => id !== 'aichat').forEach(id => {
    newMenu.appendChild(el('button', {
      type: 'button',
      class: 'dropdown-item pop-item',
      onClick: () => {
        $('new-item-dropdown').classList.remove('open');
        photopeaView.close();
        store.createDoc(id);
      }
    }, [
      el('span', { class: 'pop-item-left' }, [icon(id, 14), el('span', { text: t(`type.${id}`) })])
    ]));
  });
  newMenu.appendChild(el('div', { class: 'dropdown-sep' }));
  newMenu.appendChild(el('button', {
    type: 'button',
    class: 'dropdown-item pop-item',
    onClick: () => {
      $('new-item-dropdown').classList.remove('open');
      promptNewFolder();
    }
  }, [
    el('span', { class: 'pop-item-left' }, [icon('folderPlus', 14), el('span', { text: t('action.newFolder') })])
  ]));
}

function hydrateChromeIcons() {
  $('btn-search').appendChild(icon('search', 15));
  $('btn-palette').appendChild(icon('command', 14));
  $('btn-focus').appendChild(icon('focus', 15));
  $('btn-settings').appendChild(icon('settings', 15));
  $('btn-save').appendChild(icon('save', 15));
  $('btn-sidebar').appendChild(icon('sidebar', 15));
  $('btn-new-folder').appendChild(icon('folderPlus', 14));
  $('btn-new-doc').appendChild(icon('plus', 15));
  $('tab-add').appendChild(icon('plus', 14));
  $('split-close-btn').appendChild(icon('close', 14));
  $('btn-ai-clear').appendChild(icon('trash', 13));
  $('btn-ai-close').appendChild(icon('close', 14));
  $('sidebar-new-icon').appendChild(icon('plus', 14));
  $('ai-launch-icon').appendChild(icon('sparkles', 14));
  $('photopea-launch-icon').appendChild(icon('image', 13));
  $('empty-icon').appendChild(icon('text', 26));
  hydrateNewItemMenu();
}

function resolveTheme(theme) {
  if (theme === 'system') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return theme === 'light' ? 'light' : 'dark';
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  const num = parseInt(full, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function relativeLuminance({ r, g, b }) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function applyAccentTokens(rawAccent, resolvedTheme) {
  const rootStyle = document.documentElement.style;
  const props = ['--accent', '--accent-hover', '--accent-soft', '--accent-border', '--accent-ring', '--on-accent', '--accent-ink'];
  const clean = sanitizeColor(rawAccent);
  const isDefault = !clean || clean === DEFAULT_ACCENT || clean === DEFAULT_ACCENT_LIGHT;
  if (isDefault) {
    props.forEach(p => rootStyle.removeProperty(p));
    return;
  }
  const rgb = hexToRgb(clean);
  const lum = relativeLuminance(rgb);
  const onAccent = lum > 0.35 ? '#0f0f11' : '#f5f5f7';
  const hoverAdjust = resolvedTheme === 'dark' ? 'color-mix(in srgb, ' + clean + ' 88%, #ffffff)' : 'color-mix(in srgb, ' + clean + ' 86%, #000000)';
  rootStyle.setProperty('--accent', clean);
  rootStyle.setProperty('--accent-hover', hoverAdjust);
  rootStyle.setProperty('--accent-soft', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.14)`);
  rootStyle.setProperty('--accent-border', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.28)`);
  rootStyle.setProperty('--accent-ring', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.42)`);
  rootStyle.setProperty('--on-accent', onAccent);
  rootStyle.setProperty('--accent-ink', onAccent);
}

function applyCustomFontFaces(customFonts = []) {
  let styleEl = document.getElementById('custom-fonts-style');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'custom-fonts-style';
    document.head.appendChild(styleEl);
  }
  const valid = customFonts
    .filter(f => /^fnt_[a-f0-9]{12}$/i.test(f.id) && /^fnt_[a-f0-9]{12}\.(ttf|otf|woff2)$/i.test(f.file));
  const rules = valid
    .map(f => `@font-face{font-family:"ws-${f.id}";src:url("app://local/fonts/${f.file}") format("${f.format}");font-display:swap;}`);
  styleEl.textContent = rules.join('\n');
  if (typeof document.fonts?.load === 'function') {
    for (const f of valid) {
      void document.fonts.load(`16px "ws-${f.id}"`).catch(() => {});
    }
  }
}

function refreshAllLocaleUis() {
  hydrateNewItemMenu();
  textView?.refreshLocale?.();
  tableView?.refreshLocale?.();
  storyboardView?.refreshLocale?.();
  notesView?.refreshLocale?.();
  kanbanView?.refreshLocale?.();
  mindmapView?.refreshLocale?.();
  whiteboardView?.refreshLocale?.();
  aiView?.refreshLocale?.();
  renderSidebar();
  renderTabs();
  if (splitOpen) updateSplitSelect();
  updateStatusBar();
}

function applyAppearance() {
  const s = store.state.settings;
  applyCustomFontFaces(s.customFonts || []);
  const resolvedTheme = resolveTheme(s.theme);
  document.documentElement.setAttribute('data-theme', resolvedTheme);
  document.documentElement.setAttribute('data-motion', s.animationsEnabled === false ? 'off' : 'on');
  $('bg-pattern').className = s.bgPattern;
  applyAccentTokens(s.accentColor, resolvedTheme);
  const uiFontVal = s.uiFont || DEFAULT_UI_FONT;
  document.documentElement.style.setProperty('--font-ui', uiFontVal);
  document.documentElement.style.setProperty('--font-display', uiFontVal);
  document.documentElement.style.setProperty('--sidebar-w', `${s.sidebarWidth || 244}px`);
  document.documentElement.style.setProperty('--ai-w', `${s.aiWidth || 344}px`);
  document.documentElement.style.setProperty('--split-w', `${s.splitWidth || 380}px`);
  document.documentElement.style.setProperty('--outline-w', `${s.outlineWidth || 224}px`);

  const localeChanged = lastAppliedLocale !== s.locale;
  lastAppliedLocale = setLocale(s.locale);
  applyDomTranslations();

  textView?.refreshFontOptions?.(s.customFonts || []);
  textView?.applyAppearanceSettings(s);
  mindmapView?.refresh?.();

  const themeBtn = $('btn-theme');
  themeBtn.innerHTML = '';
  themeBtn.appendChild(icon(resolvedTheme === 'dark' ? 'sun' : 'moon', 15));
  $('sidebar').classList.toggle('collapsed', !s.sidebarOpen);
  document.body.classList.toggle('sidebar-open', Boolean(s.sidebarOpen));
  api.setWindowTheme?.(s.theme);

  if (localeChanged) refreshAllLocaleUis();
}

let textView, tableView, storyboardView, notesView, kanbanView, mindmapView, whiteboardView, aiView, photopeaView;
let splitOpen = false;
let focusMode = false;
let lastLoadedDocId = null;

function mountViews() {
  textView = createTextView(store, { onToggleSplit: toggleSplit, onStatsChange: updateStatusBar });
  tableView = createTableView(store, { onExportCsv: exportCsv });
  storyboardView = createStoryboardView(store);
  notesView = createNotesView(store);
  kanbanView = createKanbanView(store);
  mindmapView = createMindmapView(store);
  whiteboardView = createWhiteboardView(store);
  aiView = createAiView(store, { textView, mindmapView, onOpenSettings: openSettingsModal });
  photopeaView = createPhotopeaView({
    onClose: () => {
      if (focusMode) setFocusMode(false);
    }
  });

  const toolbar = $('toolbar');
  toolbar.innerHTML = '';
  [
    textView.buildToolbar(),
    tableView.buildToolbar(),
    storyboardView.buildToolbar(),
    notesView.buildToolbar(),
    kanbanView.buildToolbar(),
    mindmapView.buildToolbar(),
    whiteboardView.buildToolbar(),
    aiView.buildToolbar()
  ].forEach(g => toolbar.appendChild(g));
}

function viewForType(type) {
  return {
    text: textView,
    table: tableView,
    storyboard: storyboardView,
    notes: notesView,
    kanban: kanbanView,
    mindmap: mindmapView,
    whiteboard: whiteboardView,
    aichat: aiView
  }[type];
}

let sidebarFilter = '';

function visibleSidebarDocs() {
  const q = sidebarFilter.trim().toLowerCase();
  if (!q) return store.state.docs;
  return store.state.docs.filter(d => d.name.toLowerCase().includes(q));
}

async function quickDeleteDoc(id, { instant = false } = {}) {
  const doc = store.getDoc(id);
  if (!doc) return;
  const domItems = [...document.querySelectorAll('#doc-list .doc-item')];
  const curDomIdx = domItems.findIndex(n => n.dataset.docId === id);
  const nextDomId = domItems[curDomIdx + 1]?.dataset.docId || domItems[curDomIdx - 1]?.dataset.docId || null;

  const snapshot = structuredClone(doc);
  const tabIndex = store.state.openTabIds.indexOf(id);
  await store.deleteDoc(id);

  if (nextDomId && store.getDoc(nextDomId)) {
    store.openDoc(nextDomId);
    const nextEl = document.querySelector(`#doc-list .doc-item[data-doc-id="${nextDomId}"]`);
    nextEl?.focus();
  }

  if (instant) {
    notify(`${t('sidebar.deleted')}: ${snapshot.name}`, 'info', { durationMs: 2200 });
  } else {
    notify(`${t('sidebar.deleted')}: ${snapshot.name}`, 'info', {
      durationMs: 5000,
      actionLabel: t('sidebar.undo'),
      onAction: () => {
        store.restoreDoc(snapshot, tabIndex);
        const restoredEl = document.querySelector(`#doc-list .doc-item[data-doc-id="${snapshot.id}"]`);
        restoredEl?.focus();
      }
    });
  }
}

function renderDocItem(doc) {
  const isActive = doc.id === store.state.activeDocId;
  return el('div', {
    class: `doc-item${isActive ? ' active' : ''}`,
    tabindex: '0',
    draggable: 'true',
    dataset: { docId: doc.id },
    onClick: (e) => {
      if (e.target.closest('.doc-actions')) return;
      photopeaView.close();
      store.openDoc(doc.id);
    },
    onContextMenu: (e) => {
      e.preventDefault();
      openContextMenu(e.clientX, e.clientY, [
        { label: t('ctx.rename'), shortcut: 'F2', onClick: () => promptRenameDoc(doc) },
        { label: t('ctx.duplicate'), onClick: () => store.duplicateDoc(doc.id) },
        { label: t('ctx.export'), onClick: () => { store.openDoc(doc.id); void handleExport('html'); } },
        '-',
        { label: t('ctx.delete'), shortcut: t('shortcut.delKey'), danger: true, onClick: () => void quickDeleteDoc(doc.id) }
      ]);
    },
    onDragStart: (e) => e.dataTransfer?.setData('text/ws-doc-id', doc.id)
  }, [
    el('span', { class: 'doc-icon' }, [icon(doc.type, 14)]),
    el('span', { class: 'doc-name', text: doc.name }),
    el('span', { class: 'doc-actions' }, [
      el('button', {
        type: 'button', class: 'row-btn', title: t('ctx.rename'),
        onClick: (e) => { e.stopPropagation(); promptRenameDoc(doc); }
      }, [icon('edit', 12)]),
      el('button', {
        type: 'button', class: 'row-btn danger', title: t('ctx.delete'),
        onClick: (e) => { e.stopPropagation(); void quickDeleteDoc(doc.id); }
      }, [icon('trash', 12)])
    ])
  ]);
}

function renderSidebar() {
  const list = $('doc-list');
  list.innerHTML = '';
  const visible = visibleSidebarDocs();
  const visibleIds = new Set(visible.map(d => d.id));

  const sortedFolders = [...store.state.settings.folders].sort((a, b) => a.order - b.order);
  for (const folder of sortedFolders) {
    const docs = store.state.docs.filter(d => d.folderId === folder.id && visibleIds.has(d.id));
    if (sidebarFilter.trim() && !docs.length) continue;
    const section = el('div', {
      class: 'sidebar-section',
      onDragOver: (e) => { e.preventDefault(); section.classList.add('drop-over'); },
      onDragLeave: () => section.classList.remove('drop-over'),
      onDrop: (e) => {
        e.preventDefault();
        section.classList.remove('drop-over');
        const id = e.dataTransfer?.getData('text/ws-doc-id');
        if (id) store.moveDocToFolder(id, folder.id);
      }
    }, [
      el('div', { class: 'folder-head', onClick: () => store.toggleFolder(folder.id) }, [
        icon(folder.collapsed ? 'chevronRight' : 'chevronDown', 13),
        icon('folder', 13),
        el('span', { class: 'folder-name', text: folder.name }),
        el('span', { class: 'folder-actions' }, [
          el('button', {
            type: 'button', class: 'row-btn', title: t('sidebar.folderRename'),
            onClick: (e) => { e.stopPropagation(); promptRenameFolder(folder); }
          }, [icon('edit', 11)]),
          el('button', {
            type: 'button', class: 'row-btn danger', title: t('sidebar.folderDelete'),
            onClick: async (e) => {
              e.stopPropagation();
              if (await confirmDialog(t('sidebar.folderDelete'), t('sidebar.folderDeleteMsg', { name: folder.name }))) {
                store.deleteFolder(folder.id);
              }
            }
          }, [icon('trash', 11)])
        ])
      ]),
      el('div', { class: `folder-items${folder.collapsed && !sidebarFilter.trim() ? ' collapsed' : ''}` }, docs.map(renderDocItem))
    ]);
    list.appendChild(section);
  }

  const rootDocs = visible.filter(d => !d.folderId);
  const rootDrop = el('div', {
    class: 'sidebar-section',
    style: { minHeight: '24px' },
    onDragOver: (e) => { e.preventDefault(); rootDrop.classList.add('drop-over'); },
    onDragLeave: () => rootDrop.classList.remove('drop-over'),
    onDrop: (e) => {
      e.preventDefault();
      rootDrop.classList.remove('drop-over');
      const id = e.dataTransfer?.getData('text/ws-doc-id');
      if (id) store.moveDocToFolder(id, null);
    }
  });
  for (const id of TYPE_IDS) {
    const group = rootDocs.filter(d => d.type === id);
    if (!group.length) continue;
    rootDrop.appendChild(el('div', { class: 'sidebar-label', text: t(`typePlural.${id}`) }));
    group.forEach(d => rootDrop.appendChild(renderDocItem(d)));
  }
  list.appendChild(rootDrop);
}

let draggedTabId = null;

function renderTabs() {
  const bar = $('tabs-bar');
  const addBtn = $('tab-add');
  bar.querySelectorAll('.tab').forEach(n => n.remove());
  for (const id of store.state.openTabIds) {
    const doc = store.getDoc(id);
    if (!doc) continue;
    const tab = el('div', {
      role: 'tab',
      draggable: 'true',
      'aria-selected': doc.id === store.state.activeDocId ? 'true' : 'false',
      class: `tab${doc.id === store.state.activeDocId ? ' active' : ''}`,
      onClick: (e) => {
        if (e.target.closest('.tab-close')) return;
        photopeaView.close();
        store.openDoc(doc.id);
      },
      onAuxClick: (e) => {
        if (e.button === 1) { e.preventDefault(); store.closeTab(doc.id); }
      },
      onContextMenu: (e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, [
          { label: t('ctx.close'), onClick: () => store.closeTab(doc.id) },
          { label: t('ctx.closeOthers'), onClick: () => store.closeOtherTabs(doc.id) },
          { label: t('ctx.closeRight'), onClick: () => store.closeTabsToRight(doc.id) }
        ]);
      },
      onDragStart: (e) => { draggedTabId = doc.id; e.dataTransfer?.setData('text/ws-tab-id', doc.id); },
      onDragOver: (e) => { if (draggedTabId && draggedTabId !== doc.id) { e.preventDefault(); tab.classList.add('tab-drop'); } },
      onDragLeave: () => tab.classList.remove('tab-drop'),
      onDrop: (e) => {
        e.preventDefault();
        tab.classList.remove('tab-drop');
        if (draggedTabId && draggedTabId !== doc.id) store.reorderTabs(draggedTabId, doc.id);
        draggedTabId = null;
      },
      onDragEnd: () => { draggedTabId = null; bar.querySelectorAll('.tab-drop').forEach(n => n.classList.remove('tab-drop')); }
    }, [
      icon(doc.type, 13),
      el('span', { class: 'tab-name', text: doc.name }),
      el('button', {
        type: 'button', class: 'tab-close', 'aria-label': t('ctx.close'),
        onClick: (e) => { e.stopPropagation(); store.closeTab(doc.id); }
      }, [icon('close', 11)])
    ]);
    bar.insertBefore(tab, addBtn);
  }
}

function renderActivePanel() {
  const doc = store.getActiveDoc();
  const empty = $('empty-state');
  const toolbar = $('toolbar');
  const panels = $('panels');
  const statusbar = $('statusbar');
  $('insert-menu').style.display = doc?.type === 'text' ? 'block' : 'none';

  panels.querySelectorAll('.panel').forEach(p => {
    if (p.id !== 'photopea-panel') p.classList.remove('active');
  });
  toolbar.querySelectorAll('.toolbar-group').forEach(g => g.classList.remove('active'));

  if (!doc) {
    empty.classList.add('active');
    toolbar.style.display = 'none';
    panels.style.display = 'none';
    statusbar.style.display = 'none';
    lastLoadedDocId = null;
    return;
  }

  empty.classList.remove('active');
  toolbar.style.display = doc.type === 'mindmap' ? 'none' : 'flex';
  panels.style.display = 'block';
  statusbar.style.display = 'flex';

  const targetPanel = $(`${doc.type}-panel`);
  targetPanel?.classList.add('active');
  toolbar.querySelector(`[data-toolbar="${doc.type}"]`)?.classList.add('active');

  if (lastLoadedDocId !== doc.id) {
    lastLoadedDocId = doc.id;
    viewForType(doc.type)?.load(doc);
    if (targetPanel) {
      targetPanel.classList.remove('panel-enter');
      void targetPanel.offsetWidth;
      targetPanel.classList.add('panel-enter');
    }
  } else if (doc.type === 'text') {
    textView.syncTitle(doc.name);
  }
  updateStatusBar();
}

function updateStatusBar() {
  const doc = store.getActiveDoc();
  $('status-doc').textContent = doc ? doc.name : '';
  const titleEl = $('topbar-doc-title');
  if (titleEl) titleEl.textContent = doc ? doc.name : '';
  const wordsEl = $('status-words');
  if (doc?.type === 'text') {
    const s = textView.getStats();
    wordsEl.textContent = t('editor.stats', {
      words: s.words,
      chars: s.chars,
      paragraphs: s.paragraphs,
      minutes: s.readingTimeMin
    });
  } else {
    wordsEl.textContent = '';
  }

  const dot = $('save-dot');
  const saveEl = $('status-save');
  dot.className = store.state.saveState;
  const labels = {
    idle: t('status.idle'),
    pending: t('status.pending'),
    saving: t('status.saving'),
    saved: t('status.saved'),
    error: t('status.error')
  };
  saveEl.textContent = labels[store.state.saveState] || t('status.idle');
}

function updateSplitSelect() {
  const sel = $('split-doc-select');
  const current = sel.value;
  sel.innerHTML = '';
  sel.appendChild(el('option', { value: '', text: t('editor.splitSelect') }));
  for (const d of store.state.docs) {
    sel.appendChild(el('option', { value: d.id, text: `${d.name} (${t(`type.${d.type}`)})` }));
  }
  sel.value = store.getDoc(current) ? current : '';
}

function renderSplitDoc(docId) {
  const body = $('split-body');
  body.innerHTML = '';
  const doc = store.getDoc(docId);
  if (!doc) return;

  if (doc.type === 'text') {
    const box = el('div');
    box.innerHTML = sanitizeHtml(doc.data.html || '');
    body.appendChild(box);
  } else if (doc.type === 'storyboard') {
    doc.data.nodes.forEach((n, i) => {
      const safeImg = sanitizeImageSrc(n.img);
      body.appendChild(el('div', {
        style: { background: 'var(--bg-card)', border: '0.5px solid var(--hairline-strong)', borderRadius: 'var(--radius-lg)', padding: '12px', marginBottom: '10px', boxShadow: 'var(--shadow-sm)' }
      }, [
        safeImg ? el('img', { src: safeImg, alt: '', style: { width: '100%', maxHeight: '110px', objectFit: 'cover', borderRadius: '4px', marginBottom: '6px' } }) : null,
        el('div', { text: `#${n.sceneId || i + 1} ${n.title || t('sb.scene')}`, style: { fontWeight: '600', marginBottom: '4px' } }),
        el('div', { text: n.desc || '', style: { fontSize: '12px', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' } })
      ]));
    });
  } else if (doc.type === 'notes') {
    doc.data.items.forEach(n => {
      body.appendChild(el('div', {
        style: { background: 'var(--bg-card)', border: '0.5px solid var(--hairline-strong)', borderRadius: 'var(--radius-lg)', padding: '12px', marginBottom: '10px', boxShadow: 'var(--shadow-sm)' }
      }, [
        el('div', { text: n.title || t('type.notes'), style: { fontWeight: '600', marginBottom: '4px' } }),
        el('div', { text: n.body || '', style: { fontSize: '12px', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' } })
      ]));
    });
  } else {
    body.appendChild(el('div', { text: t('editor.splitUnsupported', { type: t(`type.${doc.type}`) }), style: { color: 'var(--text-muted)' } }));
  }
}

function toggleSplit() {
  splitOpen = !splitOpen;
  $('split-pane').classList.toggle('open', splitOpen);
  if (splitOpen) updateSplitSelect();
}

function setFocusMode(next) {
  focusMode = Boolean(next);
  document.body.classList.toggle('focus-mode', focusMode);
}

function toggleFocus() {
  setFocusMode(!focusMode);
}

/* ── Modals ── */
function openNewDocModal(preType = 'text') {
  const nameIn = el('input', { class: 'input', placeholder: t('sidebar.docName') });
  const typeIn = el('select', { class: 'input' }, TYPE_IDS.map(id => el('option', { value: id, text: t(`type.${id}`) })));
  typeIn.value = preType;
  const tplIn = el('select', { class: 'input' }, [
    el('option', { value: 'none', text: t('tpl.none') }),
    el('option', { value: 'roman', text: t('tpl.roman') }),
    el('option', { value: 'blog', text: t('tpl.blog') }),
    el('option', { value: 'char', text: t('tpl.char') })
  ]);
  const tplRow = el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sidebar.template') }), tplIn]);
  typeIn.addEventListener('change', () => { tplRow.style.display = typeIn.value === 'text' ? 'flex' : 'none'; });
  tplRow.style.display = preType === 'text' ? 'flex' : 'none';

  openModal({
    title: t('action.newDoc'),
    okLabel: t('action.create'),
    content: [
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sidebar.name') }), nameIn]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sidebar.type') }), typeIn]),
      tplRow
    ],
    onConfirm: () => {
      photopeaView.close();
      store.createDoc(typeIn.value, nameIn.value.trim() || undefined, tplIn.value);
    }
  });
  setTimeout(() => nameIn.focus(), 50);
}

function promptRenameDoc(doc) {
  const inp = el('input', { class: 'input', value: doc.name });
  openModal({
    title: t('sidebar.renameDoc'),
    content: el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sidebar.newName') }), inp]),
    onConfirm: () => store.renameDoc(doc.id, inp.value)
  });
  setTimeout(() => { inp.focus(); inp.select(); }, 50);
}

function promptNewFolder() {
  const inp = el('input', { class: 'input', placeholder: t('sidebar.folderName') });
  openModal({
    title: t('action.newFolder'),
    okLabel: t('action.create'),
    content: el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sidebar.name') }), inp]),
    onConfirm: () => {
      const name = inp.value.trim();
      if (!name) return false;
      store.createFolder(name);
    }
  });
  setTimeout(() => inp.focus(), 50);
}

function promptRenameFolder(folder) {
  const inp = el('input', { class: 'input', value: folder.name });
  openModal({
    title: t('sidebar.folderRename'),
    content: el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('sidebar.name') }), inp]),
    onConfirm: () => store.renameFolder(folder.id, inp.value)
  });
  setTimeout(() => { inp.focus(); inp.select(); }, 50);
}

function openBgPicker() {
  const list = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
    BG_PATTERN_IDS.map(id => el('button', {
      type: 'button',
      class: `dropdown-item${store.state.settings.bgPattern === id ? ' active-opt' : ''}`,
      text: t(`bg.${id}`),
      onClick: () => {
        store.updateSettings({ bgPattern: id });
        applyAppearance();
        list.querySelectorAll('.dropdown-item').forEach(b => b.classList.remove('active-opt'));
        list.children[BG_PATTERN_IDS.indexOf(id)].classList.add('active-opt');
      }
    }))
  );
  openModal({ title: t('action.bgPattern'), content: list, showOk: false, cancelLabel: t('action.close') });
}

function openWordGoalModal() {
  const inp = el('input', { class: 'input', type: 'number', min: '0', value: String(store.state.settings.wordGoal || 0) });
  openModal({
    title: t('action.wordGoal'),
    content: el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('wordGoal.label') }), inp]),
    onConfirm: () => {
      store.updateSettings({ wordGoal: Math.max(0, parseInt(inp.value, 10) || 0) });
      textView.updateProgress();
      notify(t('wordGoal.updated'), 'success');
    }
  });
}

function openShortcutsModal() {
  const items = [
    ['Ctrl+S', t('shortcut.save')],
    ['Ctrl+N', t('shortcut.newDoc')],
    ['Ctrl+K', t('shortcut.palette')],
    ['Ctrl+P', t('shortcut.searchDocs')],
    ['Ctrl+F', t('shortcut.find')],
    ['Ctrl+Shift+F', t('shortcut.focusMode')],
    ['Ctrl+Z', t('shortcut.undoEditorWb')],
    ['Esc', t('shortcut.escClose')]
  ];
  openModal({
    title: t('action.shortcuts'),
    showOk: false,
    cancelLabel: t('action.close'),
    content: el('div', { class: 'field-grid' }, items.map(([k, label]) =>
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        el('span', { class: 'kbd', text: k }),
        el('span', { text: label })
      ])
    ))
  });
}

function openSettingsModal() {
  openStructuredSettings({
    store,
    applyAppearance,
    aiView,
    onExportBackup: () => void handleExport('json'),
    onImportBackup: () => void handleImport('json')
  });
}

function initPanelResizers() {
  const SPECS = {
    sidebar: { cssVar: '--sidebar-w', key: 'sidebarWidth', min: 180, max: 420, def: 244, dir: 1 },
    ai: { cssVar: '--ai-w', key: 'aiWidth', min: 260, max: 560, def: 344, dir: -1 },
    split: { cssVar: '--split-w', key: 'splitWidth', min: 240, max: 640, def: 380, dir: -1 },
    outline: { cssVar: '--outline-w', key: 'outlineWidth', min: 160, max: 380, def: 224, dir: -1 }
  };
  document.querySelectorAll('[data-resize]').forEach(handle => {
    const spec = SPECS[handle.dataset.resize];
    if (!spec) return;
    handle.addEventListener('dblclick', () => {
      document.documentElement.style.setProperty(spec.cssVar, `${spec.def}px`);
      store.updateSettings({ [spec.key]: spec.def });
    });
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = store.state.settings[spec.key] || spec.def;
      let latestW = startW;
      handle.classList.add('active');
      document.body.classList.add('is-resizing');
      const onMove = (mv) => {
        latestW = Math.round(Math.max(spec.min, Math.min(spec.max, startW + (mv.clientX - startX) * spec.dir)));
        document.documentElement.style.setProperty(spec.cssVar, `${latestW}px`);
      };
      const onUp = () => {
        handle.classList.remove('active');
        document.body.classList.remove('is-resizing');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        store.updateSettings({ [spec.key]: latestW });
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });
}

function dispatchUndoRedo(kind) {
  const type = store.getActiveDoc()?.type;
  if (type === 'text') return kind === 'undo' ? textView.undo() : textView.redo();
  if (type === 'whiteboard') return kind === 'undo' ? whiteboardView.undo() : whiteboardView.redo();
  if (type === 'mindmap') return kind === 'undo' ? mindmapView.undo() : mindmapView.redo();
  document.execCommand(kind);
}

/* ── Import / Export ── */
async function handleImport(kind) {
  if (kind === 'txt') {
    const f = await pickFileText('.txt,text/plain');
    if (!f) return;
    const html = f.content.split(/\r?\n/).map(ln => ln.trim()).filter(Boolean).map(ln => `<p>${sanitizeHtml(ln)}</p>`).join('');
    store.importDoc({ type: 'text', name: f.name.replace(/\.txt$/i, ''), data: { html } });
    notify(t('toast.importedTxt'), 'success');
  } else if (kind === 'md') {
    const f = await pickFileText('.md,.markdown,text/markdown');
    if (!f) return;
    store.importDoc({ type: 'text', name: f.name.replace(/\.(md|markdown)$/i, ''), data: { html: mdToHtml(f.content) } });
    notify(t('toast.importedMd'), 'success');
  } else if (kind === 'html') {
    const f = await pickFileText('.html,.htm,text/html');
    if (!f) return;
    store.importDoc({ type: 'text', name: f.name.replace(/\.html?$/i, ''), data: { html: extractBodyHtml(f.content) } });
    notify(t('toast.importedHtml'), 'success');
  } else if (kind === 'csv') {
    const f = await pickFileText('.csv,.tsv,text/csv');
    if (!f) return;
    const sep = f.name.toLowerCase().endsWith('.tsv') ? '\t' : ',';
    const data = parseCsv(f.content, sep);
    store.importDoc({ type: 'table', name: f.name.replace(/\.(csv|tsv)$/i, ''), data });
    notify(t('toast.importedCsv', { count: data.rows.length }), 'success');
  } else if (kind === 'json') {
    const f = await pickFileText('.json,application/json');
    if (!f) return;
    try {
      const parsed = JSON.parse(f.content);
      const list = Array.isArray(parsed) ? parsed : parsed?.docs;
      const count = store.importBackupDocs(list);
      notify(t('toast.importedBackup', { count }), 'success');
    } catch {
      notify(t('toast.invalidBackup'), 'error');
    }
  }
}

async function saveTextExport(defaultName, content, filters, successMsg) {
  try {
    if (!String(content ?? '').length) { notify(t('toast.docEmpty'), 'info'); return; }
    const res = await api.saveTextFile({ defaultName: sanitizeFilename(defaultName), content, filters });
    if (!res?.canceled) notify(successMsg, 'success');
  } catch (err) {
    notify(err?.message || t('toast.exportFailed'), 'error');
  }
}

async function exportCsv() {
  const doc = store.getActiveDoc();
  if (doc?.type !== 'table') { notify(t('toast.openTableFirst'), 'info'); return; }
  await saveTextExport(`${doc.name}.csv`, '\ufeff' + serializeCsv(doc.data), [{ name: 'CSV', extensions: ['csv'] }], t('toast.exportedCsv'));
}

function docToPlainText(doc) {
  if (doc.type === 'text') return textView.getPlainText();
  if (doc.type === 'notes') return doc.data.items.map(n => `${n.title || t('type.notes')}\n${n.body || ''}`).join('\n\n');
  if (doc.type === 'storyboard') return doc.data.nodes.map((n, i) => `#${n.sceneId || i + 1} ${n.title}\n${n.desc}`).join('\n\n');
  if (doc.type === 'kanban') return doc.data.columns.map(c => `## ${c.title}\n${c.cards.map(k => `- ${k.title}${k.desc ? ': ' + k.desc : ''}`).join('\n')}`).join('\n\n');
  if (doc.type === 'table') return serializeCsv(doc.data);
  if (doc.type === 'mindmap') return doc.data.nodes.map(n => `- ${n.text}${n.notes ? ': ' + n.notes : ''}`).join('\n');
  return '';
}

function docToMarkdown(doc) {
  if (doc.type === 'text') return `# ${doc.name}\n\n${htmlToMd(doc.data.html)}`;
  if (doc.type === 'notes') return `# ${doc.name}\n\n` + doc.data.items.map(n => `## ${n.title || t('type.notes')}\n\n${n.body || ''}`).join('\n\n');
  if (doc.type === 'kanban') return `# ${doc.name}\n\n` + doc.data.columns.map(c => `## ${c.title}\n\n${c.cards.map(k => `- **${k.title}**${k.desc ? ` — ${k.desc}` : ''}`).join('\n')}`).join('\n\n');
  if (doc.type === 'table') {
    const h = doc.data.headers || [];
    const sep = h.map(() => '---').join(' | ');
    const rows = (doc.data.rows || []).map(r => `| ${h.map((_, i) => String(r?.[i] || '').replace(/\n/g, ' ')).join(' | ')} |`).join('\n');
    return `# ${doc.name}\n\n| ${h.join(' | ')} |\n| ${sep} |\n${rows}`;
  }
  return '';
}

async function handleExport(kind) {
  const doc = store.getActiveDoc();
  if (kind === 'json') {
    await store.flush();
    const payload = JSON.stringify({ schemaVersion: 2, docs: store.state.docs }, null, 2);
    await saveTextExport('writestudio-backup.json', payload, [{ name: 'JSON', extensions: ['json'] }], t('toast.backupSaved'));
    return;
  }
  if (!doc) { notify(t('toast.noDocOpen'), 'info'); return; }
  if (kind === 'csv') return exportCsv();
  if (kind === 'png') {
    if (doc.type !== 'whiteboard') { notify(t('toast.onlyWhiteboard'), 'info'); return; }
    try {
      const dataUrl = whiteboardView.exportPngDataUrl();
      if (!dataUrl) return;
      const res = await api.savePngFile({ defaultName: sanitizeFilename(`${doc.name}.png`), dataUrl });
      if (!res?.canceled) notify(t('toast.exportedPng'), 'success');
    } catch (err) {
      notify(err?.message || t('toast.pngFailed'), 'error');
    }
    return;
  }
  if (kind === 'txt') {
    const content = docToPlainText(doc);
    if (!content.trim()) { notify(t('toast.noExportText'), 'info'); return; }
    await saveTextExport(`${doc.name}.txt`, content, [{ name: 'Text', extensions: ['txt'] }], t('toast.exportedTxt'));
  } else if (kind === 'md') {
    const content = docToMarkdown(doc);
    if (!content.trim()) { notify(t('toast.unsupportedMd'), 'info'); return; }
    await saveTextExport(`${doc.name}.md`, content, [{ name: 'Markdown', extensions: ['md'] }], t('toast.exportedMd'));
  } else if (kind === 'html') {
    if (!['text', 'storyboard', 'table', 'notes', 'kanban', 'mindmap'].includes(doc.type)) { notify(t('toast.unsupportedHtml'), 'info'); return; }
    await saveTextExport(`${doc.name}.html`, buildExportHtml(doc, { customFonts: store.state.settings.customFonts }), [{ name: 'HTML', extensions: ['html'] }], t('toast.exportedHtml'));
  } else if (kind === 'docx') {
    if (doc.type !== 'text') { notify(t('toast.onlyTextDoc'), 'info'); return; }
    await saveTextExport(`${doc.name}.doc`, '\ufeff' + buildExportHtml(doc, { wordCompatible: true, customFonts: store.state.settings.customFonts }), [{ name: 'Word (.doc)', extensions: ['doc'] }], t('toast.exportedWord'));
  } else if (kind === 'pdf') {
    if (!['text', 'storyboard', 'table', 'notes', 'kanban', 'mindmap'].includes(doc.type)) { notify(t('toast.unsupportedPdf'), 'info'); return; }
    try {
      await store.flush();
      const html = buildExportHtml(doc, { customFonts: store.state.settings.customFonts });
      const res = await api.savePdfFile({
        defaultName: sanitizeFilename(`${doc.name}.pdf`),
        html,
        fontIds: extractReferencedFontIds(doc)
      });
      if (!res?.canceled) notify(t('toast.exportedPdf'), 'success');
    } catch (err) {
      notify(err?.message || t('toast.pdfFailed'), 'error');
    }
  }
}

/* ── Command Palette & Document Search (separated cleanly: Ctrl+K vs Ctrl+P) ── */
function getCommands() {
  return [
    { label: t('cmd.newText'), run: () => store.createDoc('text') },
    { label: t('cmd.newTable'), run: () => store.createDoc('table') },
    { label: t('cmd.newStoryboard'), run: () => store.createDoc('storyboard') },
    { label: t('cmd.newMindmap'), run: () => store.createDoc('mindmap') },
    { label: t('cmd.newWhiteboard'), run: () => store.createDoc('whiteboard') },
    { label: t('cmd.newFolder'), run: promptNewFolder },
    { label: t('cmd.toggleTheme'), run: () => { store.updateSettings({ theme: store.state.settings.theme === 'dark' ? 'light' : 'dark' }); applyAppearance(); } },
    { label: t('cmd.toggleFocus'), run: toggleFocus },
    { label: t('cmd.toggleSplit'), run: toggleSplit },
    { label: t('cmd.exportPdf'), run: () => handleExport('pdf') },
    { label: t('cmd.openSettings'), run: openSettingsModal }
  ];
}

function createListOverlay(overlayId, inputId, resultsId, getItems) {
  const overlay = $(overlayId);
  const input = $(inputId);
  const results = $(resultsId);
  let idx = 0;
  let items = [];

  function render() {
    items = getItems(input.value);
    results.innerHTML = '';
    if (!items.length) {
      results.appendChild(el('div', { text: t('palette.empty'), style: { padding: '14px', color: 'var(--text-muted)', textAlign: 'center' } }));
      return;
    }
    idx = Math.max(0, Math.min(idx, items.length - 1));
    items.forEach((item, i) => {
      results.appendChild(el('button', {
        type: 'button',
        class: `palette-item${i === idx ? ' active' : ''}`,
        onMouseEnter: () => { idx = i; results.querySelectorAll('.palette-item').forEach((n, j) => n.classList.toggle('active', j === i)); },
        onClick: () => { close(); item.run(); }
      }, [
        el('span', { text: item.label }),
        item.meta ? el('span', { class: 'palette-meta', text: item.meta }) : null
      ]));
    });
  }

  function open() {
    overlay.classList.add('open');
    input.value = '';
    idx = 0;
    render();
    input.focus();
  }

  function close() { overlay.classList.remove('open'); }

  input.addEventListener('input', () => { idx = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); idx = (idx + 1) % items.length; render(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); idx = (idx - 1 + items.length) % items.length; render(); }
    else if (e.key === 'Enter' && items[idx]) { e.preventDefault(); close(); items[idx].run(); }
    else if (e.key === 'Escape') close();
  });
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

  return { open, close, isOpen: () => overlay.classList.contains('open') };
}

/* ── Global Actions & Wiring ── */
function runAction(action) {
  switch (action) {
    case 'new-doc': return openNewDocModal();
    case 'new-folder': return promptNewFolder();
    case 'save-all': return store.flush().then(() => notify(t('status.allSaved'), 'success'));
    case 'toggle-theme':
      store.updateSettings({ theme: store.state.settings.theme === 'dark' ? 'light' : 'dark' });
      return applyAppearance();
    case 'toggle-sidebar':
      store.updateSettings({ sidebarOpen: !store.state.settings.sidebarOpen });
      return applyAppearance();
    case 'toggle-split': return toggleSplit();
    case 'toggle-ai': return aiView.toggleSidebar();
    case 'open-photopea': return photopeaView.open();
    case 'close-photopea': return photopeaView.close();
    case 'reload-photopea': return photopeaView.reload();
    case 'focus-mode': return toggleFocus();
    case 'bg-picker': return openBgPicker();
    case 'word-goal': return openWordGoalModal();
    case 'settings': return openSettingsModal();
    case 'shortcuts': return openShortcutsModal();
    case 'command-palette': return palette.open();
    case 'doc-search': return docSearch.open();
    case 'find': return store.getActiveDoc()?.type === 'text' ? textView.openFindBar() : notify(t('find.onlyText'), 'info');
    case 'cmd-undo': return dispatchUndoRedo('undo');
    case 'cmd-redo': return dispatchUndoRedo('redo');
    case 'cmd-select-all': if (store.getActiveDoc()?.type === 'text') { textView.focus(); document.execCommand('selectAll'); } return;
    case 'insert-table': return textView.promptInsertTable();
    case 'insert-hr': return textView.insertHtmlSnippet('<hr>');
    case 'insert-code': return textView.insertHtmlSnippet('<pre><code>// Code</code></pre>');
    case 'insert-quote': return textView.insertHtmlSnippet(`<blockquote>${t('insert.quote')}</blockquote>`);
    case 'insert-local-img': return textView.insertLocalImage();
    case 'insert-url-img': return textView.promptInsertImageUrl();
    case 'insert-date': return textView.insertHtmlSnippet(`<p>${new Date().toLocaleDateString(dateLocaleTag())}</p>`);
    default:
      if (action.startsWith('import-')) return handleImport(action.slice('import-'.length));
      if (action.startsWith('export-')) return handleExport(action.slice('export-'.length));
  }
}

let palette, docSearch;

function initDelegation() {
  document.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-menu-toggle]');
    if (toggle) {
      const dd = toggle.closest('.dropdown');
      const wasOpen = dd.classList.contains('open');
      document.querySelectorAll('.dropdown.open').forEach(x => x.classList.remove('open'));
      if (!wasOpen) dd.classList.add('open');
      return;
    }
    const actionBtn = e.target.closest('[data-action]');
    if (actionBtn) {
      document.querySelectorAll('.dropdown.open').forEach(x => x.classList.remove('open'));
      void runAction(actionBtn.dataset.action);
      return;
    }
    if (!e.target.closest('.dropdown')) {
      document.querySelectorAll('.dropdown.open').forEach(x => x.classList.remove('open'));
    }
  });

  $('btn-ai-clear').addEventListener('click', () => aiView.clearSidebarChat());
  $('split-doc-select').addEventListener('change', (e) => renderSplitDoc(e.target.value));
  $('sidebar-filter').addEventListener('input', (e) => {
    sidebarFilter = e.target.value || '';
    renderSidebar();
  });

  document.addEventListener('keydown', (e) => {
    const sc = store.state.settings.shortcuts || {};
    const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    const focusedSidebarItem = document.activeElement?.closest?.('#doc-list .doc-item');

    if (matchesShortcut(e, sc.save || 'Ctrl+S')) { e.preventDefault(); void runAction('save-all'); }
    else if (matchesShortcut(e, sc.newDoc || 'Ctrl+N')) { e.preventDefault(); openNewDocModal(store.state.settings.defaultDocType || 'text'); }
    else if (matchesShortcut(e, sc.palette || 'Ctrl+K')) { e.preventDefault(); palette.open(); }
    else if (matchesShortcut(e, sc.searchDocs || 'Ctrl+P')) { e.preventDefault(); docSearch.open(); }
    else if (matchesShortcut(e, sc.focusMode || 'Ctrl+Shift+F')) { e.preventDefault(); toggleFocus(); }
    else if (matchesShortcut(e, sc.find || 'Ctrl+F') && store.getActiveDoc()?.type === 'text') { e.preventDefault(); textView.openFindBar(); }
    else if (matchesShortcut(e, sc.redo || 'Ctrl+Y') && !isInput) { e.preventDefault(); dispatchUndoRedo('redo'); }
    else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z' && !isInput) { e.preventDefault(); dispatchUndoRedo('redo'); }
    else if (matchesShortcut(e, sc.undo || 'Ctrl+Z') && ['whiteboard', 'mindmap'].includes(store.getActiveDoc()?.type) && !isInput) { e.preventDefault(); dispatchUndoRedo('undo'); }
    else if (!isInput && focusedSidebarItem && matchesShortcut(e, sc.sidebarDeleteInstant || 'Shift+Delete')) {
      e.preventDefault();
      void quickDeleteDoc(focusedSidebarItem.dataset.docId, { instant: true });
    } else if (!isInput && focusedSidebarItem && (matchesShortcut(e, sc.sidebarDelete || 'Delete') || e.key === 'Backspace')) {
      e.preventDefault();
      void quickDeleteDoc(focusedSidebarItem.dataset.docId, { instant: false });
    } else if (!isInput && matchesShortcut(e, sc.sidebarRename || 'F2')) {
      const targetId = focusedSidebarItem?.dataset.docId || store.state.activeDocId;
      const doc = store.getDoc(targetId);
      if (doc) { e.preventDefault(); promptRenameDoc(doc); }
    } else if (!isInput && focusedSidebarItem && (matchesShortcut(e, sc.sidebarNext || 'ArrowDown') || matchesShortcut(e, sc.sidebarPrev || 'ArrowUp'))) {
      e.preventDefault();
      const items = [...document.querySelectorAll('#doc-list .doc-item')];
      const cur = items.indexOf(focusedSidebarItem);
      const step = matchesShortcut(e, sc.sidebarNext || 'ArrowDown') ? 1 : -1;
      const next = items[cur + step];
      if (next) {
        next.focus();
        photopeaView.close();
        store.openDoc(next.dataset.docId);
      }
    } else if (e.key === 'Escape') {
      document.querySelectorAll('.dropdown.open').forEach(x => x.classList.remove('open'));
      if ($('modal-overlay').classList.contains('open')) closeModal();
      else if (palette.isOpen()) palette.close();
      else if (docSearch.isOpen()) docSearch.close();
      else if ($('find-bar').classList.contains('open')) textView.closeFindBar();
      else if (focusMode) setFocusMode(false);
      else if (photopeaView.isOpen()) photopeaView.close();
    }
  });

  api.onGlobalFocusKey?.((kind) => {
    if (kind === 'toggle-focus') {
      toggleFocus();
    } else if (kind === 'escape-focus' && focusMode && photopeaView.isOpen()) {
      const overlayOpen = $('modal-overlay').classList.contains('open') || palette.isOpen() || docSearch.isOpen();
      if (!overlayOpen) setFocusMode(false);
    }
  });

  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (store.state.settings.theme === 'system') applyAppearance();
  });
  window.addEventListener('beforeunload', () => { void store.flush(); });
}

document.addEventListener('DOMContentLoaded', async () => {
  initModal();
  initContextMenuDismiss();
  hydrateChromeIcons();
  mountViews();
  initPanelResizers();

  palette = createListOverlay('palette-overlay', 'palette-input', 'palette-results', (q) => {
    const term = q.trim().toLowerCase();
    return getCommands().filter(c => c.label.toLowerCase().includes(term));
  });
  docSearch = createListOverlay('search-overlay', 'search-input', 'search-results', (q) =>
    store.searchDocs(q).map(d => ({
      label: d.name,
      meta: t(`type.${d.type}`),
      run: () => { photopeaView.close(); store.openDoc(d.id); }
    }))
  );

  store.subscribe((_, reason) => {
    if (reason === 'save-state') { updateStatusBar(); return; }
    if (reason === 'chat' || reason === 'keys') { aiView.renderSidebar(); return; }
    if (reason === 'settings') { applyAppearance(); updateStatusBar(); return; }
    applyAppearance();
    renderSidebar();
    renderTabs();
    renderActivePanel();
    if (splitOpen) updateSplitSelect();
  });

  initDelegation();

  await store.load();
  setLocale(store.state.settings.locale);
  if (!store.state.docs.length) {
    const welcome = store.createDoc('text', t('welcome.title'), 'none');
    store.updateDocData(welcome.id, d => {
      d.data.html = t('welcome.html');
    });
    lastLoadedDocId = null;
  } else if (store.state.settings.startupBehavior === 'empty') {
    store.state.activeDocId = null;
  } else if (store.state.settings.startupBehavior === 'new') {
    store.createDoc(store.state.settings.defaultDocType || 'text');
  }
  applyAppearance();
  renderSidebar();
  renderTabs();
  renderActivePanel();
  aiView.renderSidebar();

  // Silent background update check for packaged builds (never blocks startup or fails loudly offline).
  setTimeout(async () => {
    try {
      const info = await api.getUpdateInfo?.();
      if (!info || info.mode === 'dev') return;
      const res = await api.checkForUpdates?.();
      if (res?.ok && res.hasUpdate) {
        notify(t('update.toastAvailable', { version: res.latestVersion }), 'info', {
          durationMs: 8000,
          actionLabel: t('update.openBtn'),
          onAction: () => openSettingsModal()
        });
      }
    } catch {
      // Offline or rate-limited; ignore quietly.
    }
  }, 3000);
});
