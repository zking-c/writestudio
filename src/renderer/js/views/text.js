// src/renderer/js/views/text.js
// Rich-text editor: preserved selection across toolbar selects, clean inline font/size spans,
// cursor-synced font dropdown, sanitized paste, alignment, outline, versions, and write modes.

import { $, el, icon, openModal, closeModal, confirmDialog, notify } from '../ui.js';
import { pickImageDataUrl } from '../api.js';
import { getLocale, t } from '../i18n.mjs';
import { escHtml, sanitizeColor, sanitizeHtml, sanitizeImageSrc, sanitizeUrl } from '../../../shared/sanitize.mjs';
import { getTextStats } from '../../../shared/converters.mjs';
import { genId, isDefaultUntitledName, MAX_VERSIONS, DOCUMENT_FONTS } from '../../../shared/schema.mjs';

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TD', 'TH', 'BLOCKQUOTE', 'PRE']);
const LEGACY_FONT_SIZE_PX = { 1: '10px', 2: '13px', 3: '16px', 4: '18px', 5: '24px', 6: '32px', 7: '40px' };

export function createTextView(store, { onToggleSplit, onStatsChange }) {
  const editor = $('editor');
  const editorPage = $('editor-page');
  const titleInput = $('doc-title-input');
  const outlinePanel = $('outline-panel');
  const outlineContent = $('outline-content');
  const findBar = $('find-bar');
  const findInput = $('find-input');
  const replaceInput = $('replace-input');
  const findCount = $('find-count');
  const progressBar = $('word-progress-bar');

  let activeDocId = null;
  let toolbarRefs = null;
  let toolbarEl = null;
  let findMatches = [];
  let findIdx = 0;
  let resizeTarget = null;
  let resizeBox = null;
  let savedRange = null;

  /* ── Selection preservation ── */
  function captureSelection() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) {
      savedRange = range.cloneRange();
    }
  }

  function restoreSelection() {
    editor.focus();
    const sel = window.getSelection();
    if (!sel) return null;
    if (savedRange && editor.contains(savedRange.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRange);
      return savedRange;
    }
    return sel.rangeCount && editor.contains(sel.getRangeAt(0).commonAncestorContainer)
      ? sel.getRangeAt(0)
      : null;
  }

  function hideResizeBox() {
    if (resizeBox) { resizeBox.remove(); resizeBox = null; }
    resizeTarget = null;
  }

  function showResizeBox(elTarget) {
    hideResizeBox();
    resizeTarget = elTarget;
    const knob = el('div', { class: 'editor-resize-knob', title: t('action.resizeElement') });
    const box = el('div', { class: 'editor-resize-box' }, [knob]);
    const syncRect = () => {
      if (!resizeTarget || !editor.contains(resizeTarget)) { hideResizeBox(); return; }
      const r = resizeTarget.getBoundingClientRect();
      box.style.left = `${r.left}px`;
      box.style.top = `${r.top}px`;
      box.style.width = `${r.width}px`;
      box.style.height = `${r.height}px`;
    };
    knob.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startW = elTarget.getBoundingClientRect().width;
      const onMove = (mv) => {
        const nextW = Math.max(80, Math.min(editor.clientWidth, Math.round(startW + (mv.clientX - startX))));
        elTarget.style.width = `${nextW}px`;
        if (elTarget.tagName === 'IMG') elTarget.style.height = 'auto';
        syncRect();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        commitContent();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
    document.body.appendChild(box);
    resizeBox = box;
    syncRect();
  }

  /* ── HTML normalization (removes <font> & empty <span> shells) ── */
  function normalizeEditorDom(root) {
    root.querySelectorAll('mark[data-ws-find="1"]').forEach(m => {
      m.replaceWith(document.createTextNode(m.textContent || ''));
    });

    root.querySelectorAll('font').forEach(f => {
      const span = document.createElement('span');
      const face = f.getAttribute('face');
      const size = f.getAttribute('size');
      const color = f.getAttribute('color');
      if (face) span.style.fontFamily = face;
      if (size && LEGACY_FONT_SIZE_PX[size]) span.style.fontSize = LEGACY_FONT_SIZE_PX[size];
      const safeCol = color ? sanitizeColor(color) : '';
      if (safeCol) span.style.color = safeCol;
      while (f.firstChild) span.appendChild(f.firstChild);
      if (span.getAttribute('style')) f.replaceWith(span);
      else f.replaceWith(...span.childNodes);
    });

    // Unwrap attribute-less or empty-style <span> wrappers (bottom-up).
    const spans = [...root.querySelectorAll('span')].reverse();
    for (const sp of spans) {
      if (sp.hasAttribute('style') && !sp.getAttribute('style').trim()) {
        sp.removeAttribute('style');
      }
      if (!sp.attributes.length) {
        sp.replaceWith(...sp.childNodes);
      } else if (!sp.childNodes.length) {
        sp.remove();
      }
    }
    root.normalize();
  }

  function cleanEditorHtmlForSave() {
    const clone = editor.cloneNode(true);
    normalizeEditorDom(clone);
    return sanitizeHtml(clone.innerHTML);
  }

  function clearFindHighlights() {
    editor.querySelectorAll('mark[data-ws-find="1"]').forEach(m => {
      m.replaceWith(document.createTextNode(m.textContent || ''));
    });
    editor.normalize();
    findMatches = [];
    findIdx = 0;
    findCount.textContent = '0';
  }

  function syncEmptyState() {
    const text = (editor.textContent || '').replace(/\u200B/g, '').trim();
    const hasMedia = Boolean(editor.querySelector('img, table, hr, pre'));
    editor.dataset.empty = (!text && !hasMedia) ? 'true' : 'false';
  }

  function commitContent() {
    if (!activeDocId) return;
    syncEmptyState();
    const html = cleanEditorHtmlForSave();
    store.updateDocData(activeDocId, doc => {
      doc.data.html = html;
    });
    updateProgress();
    onStatsChange?.();
    if (outlinePanel.classList.contains('open')) renderOutline();
  }

  function updateProgress() {
    const goal = store.state.settings.wordGoal || 0;
    if (!goal) {
      progressBar.style.transform = 'scaleX(0)';
      return;
    }
    const { words } = getTextStats(editor.innerText || '');
    progressBar.style.transform = `scaleX(${Math.min(1, words / goal)})`;
  }

  /* ── Font resolution & live cursor sync ── */
  function resolveFontCss(fontId) {
    const builtIn = DOCUMENT_FONTS.find(f => f.id === fontId);
    if (builtIn) return builtIn.css;
    const custom = (store.state.settings.customFonts || []).find(f => f.id === fontId);
    if (custom) return `"ws-${custom.id}", system-ui, sans-serif`;
    return null;
  }

  function matchFontIdFromFamily(rawFamily) {
    const ff = String(rawFamily || '').toLowerCase();
    if (!ff) return '';
    const customMatch = ff.match(/ws-(fnt_[a-f0-9]{12})/);
    if (customMatch) {
      const exists = (store.state.settings.customFonts || []).some(f => f.id === customMatch[1]);
      if (exists) return customMatch[1];
    }
    const first = ff.split(',')[0].replace(/['"]/g, '').trim();
    for (const f of DOCUMENT_FONTS) {
      const primary = f.css.split(',')[0].replace(/['"]/g, '').trim().toLowerCase();
      if (first === primary || first === f.id) return f.id;
    }
    if (ff.includes('georgia') && !ff.includes('new york') && !ff.includes('palatino') && !ff.includes('cambria')) return 'georgia';
    if (ff.includes('palatino')) return 'palatino';
    if (ff.includes('cambria')) return 'cambria';
    if (ff.includes('calibri')) return 'calibri';
    if (ff.includes('consolas')) return 'consolas';
    if (ff.includes('sf mono') || ff.includes('cascadia') || ff.includes('monospace')) return 'mono';
    if (ff.includes('sf pro') || ff.includes('segoe ui') || ff.includes('sans-serif')) return 'sans';
    if (ff.includes('new york') || ff.includes('iowan') || ff.includes('serif')) return 'serif';
    return '';
  }

  function detectActiveFontId() {
    const sel = window.getSelection();
    let node = sel?.anchorNode;
    if (node && editor.contains(node)) {
      if (node.nodeType === 3) node = node.parentElement;
      while (node && node !== editor) {
        if (node.style?.fontFamily) {
          const id = matchFontIdFromFamily(node.style.fontFamily);
          if (id) return id;
        }
        node = node.parentElement;
      }
    }
    const doc = store.getDoc(activeDocId);
    return doc?.type === 'text' ? (doc.data?.font || '') : '';
  }

  function updateToolbarState() {
    if (!toolbarRefs) return;
    for (const [cmd, btn] of Object.entries(toolbarRefs.cmdButtons)) {
      try {
        btn.classList.toggle('active', document.queryCommandState(cmd));
      } catch {
        btn.classList.remove('active');
      }
    }
    if (toolbarRefs.modeSelect) {
      toolbarRefs.modeSelect.value = store.state.settings.writeMode;
    }
    if (toolbarRefs.fontSelect && document.activeElement !== toolbarRefs.fontSelect) {
      const detected = detectActiveFontId();
      toolbarRefs.fontSelect.value = [...toolbarRefs.fontSelect.options].some(o => o.value === detected)
        ? detected
        : '';
    }
  }

  function applyWriteMode(mode) {
    editor.classList.remove('mode-modern', 'mode-novel', 'mode-typewriter');
    editor.classList.add(`mode-${mode}`);
    if (editorPage) {
      editorPage.classList.remove('mode-modern', 'mode-novel', 'mode-typewriter');
      editorPage.classList.add(`mode-${mode}`);
    }
  }

  function applyDocumentFont(fontId) {
    const css = resolveFontCss(fontId);
    if (css) {
      editor.style.setProperty('--doc-font', css);
    } else {
      const s = store.state.settings;
      const globalFonts = {
        serif: DOCUMENT_FONTS[0].css,
        sans: 'var(--font-ui)',
        mono: 'var(--font-mono)'
      };
      const resolved = globalFonts[s.editorFont] || resolveFontCss(s.editorFont);
      if (resolved) editor.style.setProperty('--doc-font', resolved);
      else editor.style.removeProperty('--doc-font');
    }
    if (toolbarRefs?.fontSelect && document.activeElement !== toolbarRefs.fontSelect) {
      toolbarRefs.fontSelect.value = css && [...toolbarRefs.fontSelect.options].some(o => o.value === fontId) ? fontId : '';
    }
  }

  function refreshFontOptions(customFonts = []) {
    const sel = toolbarRefs?.fontSelect;
    if (!sel) return;
    const activeDoc = store.getDoc(activeDocId);
    const cur = sel.value || (activeDoc?.type === 'text' ? (activeDoc.data?.font || '') : '');
    sel.innerHTML = '';
    sel.appendChild(el('option', { value: '', text: t('editor.fontDefault') }));
    DOCUMENT_FONTS.forEach(f => sel.appendChild(el('option', { value: f.id, text: f.label })));
    customFonts.forEach(f => sel.appendChild(el('option', { value: f.id, text: `${f.name} (${t('settings.customSuffix')})` })));
    sel.value = [...sel.options].some(o => o.value === cur) ? cur : '';
  }

  function stripStylePropRecursive(root, jsProp) {
    root.querySelectorAll('span, font').forEach(elNode => {
      if (elNode.style && elNode.style[jsProp]) {
        elNode.style[jsProp] = '';
      }
    });
  }

  function applyInlineStyleToSelection(cssProp, jsProp, value) {
    const range = restoreSelection();
    if (!range) return false;
    if (range.collapsed) {
      const spanHtml = `<span style="${cssProp}:${escHtml(value)}">&#8203;</span>`;
      document.execCommand('insertHTML', false, spanHtml);
      captureSelection();
      commitContent();
      updateToolbarState();
      return true;
    }

    const wrapper = document.createElement('div');
    wrapper.appendChild(range.cloneContents());
    normalizeEditorDom(wrapper);
    stripStylePropRecursive(wrapper, jsProp);
    normalizeEditorDom(wrapper);

    const hasBlocks = [...wrapper.querySelectorAll('*')].some(node => BLOCK_TAGS.has(node.tagName));
    if (hasBlocks) {
      const walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => n.nodeValue && n.nodeValue.length > 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
      });
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      for (const tn of textNodes) {
        const sp = document.createElement('span');
        sp.style[jsProp] = value;
        tn.replaceWith(sp);
        sp.appendChild(tn);
      }
    } else {
      const sp = document.createElement('span');
      sp.style[jsProp] = value;
      while (wrapper.firstChild) sp.appendChild(wrapper.firstChild);
      wrapper.appendChild(sp);
    }

    const cleanHtml = sanitizeHtml(wrapper.innerHTML);
    document.execCommand('insertHTML', false, cleanHtml);
    captureSelection();
    commitContent();
    updateToolbarState();
    return true;
  }

  function execFormat(cmd, value = null) {
    restoreSelection();
    if (cmd === 'removeFormat') {
      document.execCommand('removeFormat', false, null);
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.rangeCount) {
        const wrapper = document.createElement('div');
        wrapper.appendChild(sel.getRangeAt(0).cloneContents());
        normalizeEditorDom(wrapper);
        wrapper.querySelectorAll('span').forEach(sp => {
          sp.style.fontFamily = '';
          sp.style.fontSize = '';
          sp.style.color = '';
          sp.style.backgroundColor = '';
        });
        normalizeEditorDom(wrapper);
        document.execCommand('insertHTML', false, sanitizeHtml(wrapper.innerHTML));
      }
    } else if (cmd === 'foreColor' && value) {
      const safe = sanitizeColor(value);
      if (safe) applyInlineStyleToSelection('color', 'color', safe);
      return;
    } else {
      document.execCommand(cmd, false, value);
    }
    captureSelection();
    commitContent();
    updateToolbarState();
  }

  function applyFontToSelectionOrDoc(fontId) {
    const css = resolveFontCss(fontId);
    if (!css) {
      if (activeDocId) store.updateDocData(activeDocId, d => { d.data.font = null; });
      applyDocumentFont(null);
      return;
    }
    const hasSavedSelection = savedRange && !savedRange.collapsed && editor.contains(savedRange.commonAncestorContainer);
    if (hasSavedSelection) {
      applyInlineStyleToSelection('font-family', 'fontFamily', css);
      if (toolbarRefs?.fontSelect) toolbarRefs.fontSelect.value = fontId;
    } else if (activeDocId) {
      store.updateDocData(activeDocId, d => { d.data.font = fontId; });
      applyDocumentFont(fontId);
    }
  }

  function applyFontSize(px) {
    const size = Math.min(96, Math.max(8, parseInt(px, 10) || 0));
    if (!size) return;
    applyInlineStyleToSelection('font-size', 'fontSize', `${size}px`);
  }

  function handleMarkdownShortcuts() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    let node = sel.focusNode;
    let block = node?.nodeType === 3 ? node.parentNode : node;
    while (block && block !== editor && !['DIV', 'P', 'H1', 'H2', 'H3', 'BLOCKQUOTE'].includes(block.tagName)) {
      block = block.parentNode;
    }
    if (!block || block === editor) return;
    const target = block.textContent.trim() === '' && block.previousElementSibling ? block.previousElementSibling : block;
    const text = target.textContent || '';
    const map = [
      ['### ', 'H3'],
      ['## ', 'H2'],
      ['# ', 'H1'],
      ['> ', 'BLOCKQUOTE']
    ];
    for (const [prefix, tag] of map) {
      if (text.startsWith(prefix) && target.tagName !== tag) {
        const range = document.createRange();
        range.setStart(target, 0);
        range.setEnd(target, target.childNodes.length);
        sel.removeAllRanges();
        sel.addRange(range);
        const body = text.slice(prefix.length);
        document.execCommand('formatBlock', false, tag);
        if (body) {
          document.execCommand('insertText', false, body);
        } else {
          document.execCommand('delete', false, null);
        }
        captureSelection();
        commitContent();
        return;
      }
    }
  }

  /* ── Find & replace ── */
  function runFind() {
    clearFindHighlights();
    const query = findInput.value;
    if (!query) return;
    const qLower = query.toLowerCase();
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        return n.nodeValue && n.nodeValue.toLowerCase().includes(qLower)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      }
    });
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);

    for (const node of textNodes) {
      const value = node.nodeValue || '';
      const lower = value.toLowerCase();
      let pos = 0;
      let idx;
      const frag = document.createDocumentFragment();
      while ((idx = lower.indexOf(qLower, pos)) !== -1) {
        if (idx > pos) frag.appendChild(document.createTextNode(value.slice(pos, idx)));
        const mark = el('mark', { dataset: { wsFind: '1' }, text: value.slice(idx, idx + query.length) });
        frag.appendChild(mark);
        findMatches.push(mark);
        pos = idx + query.length;
      }
      if (pos < value.length) frag.appendChild(document.createTextNode(value.slice(pos)));
      node.replaceWith(frag);
    }
    findCount.textContent = String(findMatches.length);
    if (findMatches.length) {
      findIdx = 0;
      findMatches[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function nextMatch() {
    if (!findMatches.length) return;
    findIdx = (findIdx + 1) % findMatches.length;
    findMatches[findIdx].scrollIntoView({ block: 'center', behavior: 'smooth' });
    findCount.textContent = `${findIdx + 1}/${findMatches.length}`;
  }

  function replaceAll() {
    const query = findInput.value;
    if (!query) return;
    const replacement = replaceInput.value;
    runFind();
    const count = findMatches.length;
    if (!count) { notify(t('find.none'), 'info'); return; }
    for (const mark of findMatches) {
      mark.replaceWith(document.createTextNode(replacement));
    }
    editor.normalize();
    findMatches = [];
    findCount.textContent = '0';
    commitContent();
    notify(t('find.replaced', { count }), 'success');
  }

  /* ── Outline & versions ── */
  function renderOutline() {
    outlineContent.innerHTML = '';
    const headings = editor.querySelectorAll('h1, h2, h3, h4');
    if (!headings.length) {
      outlineContent.appendChild(el('div', { text: t('editor.noHeadings'), style: { fontSize: '12px', color: 'var(--text-muted)' } }));
      return;
    }
    headings.forEach(h => {
      const level = Number(h.tagName[1]) - 1;
      outlineContent.appendChild(el('button', {
        type: 'button',
        class: 'outline-item',
        style: { paddingLeft: `${6 + level * 12}px` },
        text: h.textContent?.trim() || t('editor.untitled'),
        onClick: () => h.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }));
    });
  }

  function toggleOutline() {
    outlinePanel.classList.toggle('open');
    if (outlinePanel.classList.contains('open')) renderOutline();
  }

  function saveSnapshot() {
    if (!activeDocId) return;
    const html = cleanEditorHtmlForSave();
    store.updateDocData(activeDocId, doc => {
      if (!Array.isArray(doc.versions)) doc.versions = [];
      doc.versions.push({
        id: genId('ver'),
        createdAt: Date.now(),
        label: new Date().toLocaleString(getLocale() === 'en' ? 'en-US' : 'de-DE'),
        content: html
      });
      if (doc.versions.length > MAX_VERSIONS) doc.versions = doc.versions.slice(-MAX_VERSIONS);
    });
    notify(t('editor.versionSaved'), 'success');
  }

  function openHistory() {
    const doc = store.getDoc(activeDocId);
    if (!doc) return;
    const versions = doc.versions || [];
    if (!versions.length) {
      notify(t('editor.versionEmpty'), 'info');
      return;
    }
    const list = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
    [...versions].reverse().forEach((v, idx) => {
      const num = versions.length - idx;
      list.appendChild(el('div', { class: 'version-row' }, [
        el('div', {}, [
          el('div', { text: t('editor.versionLabel', { num }), style: { fontWeight: '600', fontSize: '13px' } }),
          el('div', { text: v.label, style: { fontSize: '11.5px', color: 'var(--text-muted)' } })
        ]),
        el('button', {
          type: 'button',
          class: 'btn sm',
          text: t('action.restore'),
          onClick: async () => {
            const ok = await confirmDialog(t('editor.versionRestoreTitle'), t('editor.versionRestoreMsg', { num }), t('action.restore'));
            if (!ok) return;
            replaceDocumentHtml(v.content);
            closeModal();
            notify(t('editor.versionRestored'), 'success');
          }
        })
      ]));
    });
    openModal({ title: t('editor.versionHistory'), content: list, showOk: false, cancelLabel: t('action.close') });
  }

  /* ── Modals & inserts (always restore savedRange first) ── */
  function promptInsertTable() {
    captureSelection();
    const rowsIn = el('input', { class: 'input', type: 'number', value: '3', min: '1', max: '30' });
    const colsIn = el('input', { class: 'input', type: 'number', value: '3', min: '1', max: '12' });
    openModal({
      title: t('editor.insertTable'),
      okLabel: t('action.insert'),
      content: el('div', { class: 'field-grid' }, [
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('editor.rows') }), rowsIn]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('editor.cols') }), colsIn])
      ]),
      onConfirm: () => {
        const rows = Math.min(30, Math.max(1, parseInt(rowsIn.value, 10) || 3));
        const cols = Math.min(12, Math.max(1, parseInt(colsIn.value, 10) || 3));
        let html = '<table><thead><tr>';
        for (let c = 0; c < cols; c++) html += `<th>${escHtml(t('editor.colN', { n: c + 1 }))}</th>`;
        html += '</tr></thead><tbody>';
        for (let r = 0; r < rows; r++) {
          html += '<tr>' + '<td></td>'.repeat(cols) + '</tr>';
        }
        html += '</tbody></table><p></p>';
        restoreSelection();
        document.execCommand('insertHTML', false, html);
        captureSelection();
        commitContent();
      }
    });
  }

  function promptInsertLink() {
    captureSelection();
    const urlIn = el('input', { class: 'input', type: 'url', placeholder: 'https://example.com' });
    openModal({
      title: t('editor.insertLink'),
      okLabel: t('action.insert'),
      content: el('label', { class: 'field' }, [el('span', { class: 'field-label', text: 'URL' }), urlIn]),
      onConfirm: () => {
        const safe = sanitizeUrl(urlIn.value);
        if (!safe) { notify(t('editor.invalidUrl'), 'error'); return false; }
        const range = restoreSelection();
        if (range && range.collapsed) {
          document.execCommand('insertHTML', false, `<a href="${escHtml(safe)}" rel="noopener noreferrer">${escHtml(safe)}</a>`);
        } else {
          document.execCommand('createLink', false, safe);
        }
        captureSelection();
        commitContent();
      }
    });
    setTimeout(() => urlIn.focus(), 50);
  }

  function promptInsertImageUrl() {
    captureSelection();
    const urlIn = el('input', { class: 'input', type: 'url', placeholder: 'https://example.com/image.png' });
    openModal({
      title: t('insert.urlImg'),
      okLabel: t('action.insert'),
      content: el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('editor.imgUrl') }), urlIn]),
      onConfirm: () => {
        const safe = sanitizeImageSrc(urlIn.value);
        if (!safe) { notify(t('editor.invalidImgUrl'), 'error'); return false; }
        restoreSelection();
        document.execCommand('insertHTML', false, `<img src="${escHtml(safe)}" alt="" style="max-width:100%;border-radius:6px">`);
        captureSelection();
        commitContent();
      }
    });
    setTimeout(() => urlIn.focus(), 50);
  }

  async function insertLocalImage() {
    captureSelection();
    const picked = await pickImageDataUrl();
    if (!picked) return;
    if (picked.error) { notify(picked.error, 'error'); return; }
    const safe = sanitizeImageSrc(picked.dataUrl);
    if (!safe) { notify(t('editor.unsupportedImg'), 'error'); return; }
    restoreSelection();
    document.execCommand('insertHTML', false, `<img src="${escHtml(safe)}" alt="" style="max-width:100%;border-radius:6px">`);
    captureSelection();
    commitContent();
  }

  function insertHtmlSnippet(snippet) {
    restoreSelection();
    document.execCommand('insertHTML', false, sanitizeHtml(snippet));
    captureSelection();
    commitContent();
  }

  function replaceSelectionOrInsert(rawHtml) {
    restoreSelection();
    document.execCommand('insertHTML', false, sanitizeHtml(rawHtml));
    captureSelection();
    commitContent();
  }

  function replaceDocumentHtml(rawHtml) {
    const clean = sanitizeHtml(rawHtml);
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
      // Use insertHTML so Ctrl+Z cleanly reverses AI/version replacements.
      document.execCommand('insertHTML', false, clean || '<p><br></p>');
    } else {
      editor.innerHTML = clean;
    }
    captureSelection();
    commitContent();
  }

  /* ── Toolbar ── */
  function populateToolbar() {
    if (!toolbarEl) return;
    toolbarEl.innerHTML = '';
    const cmdButtons = {};
    const makeBtn = (label, title, cmd, extra = {}) => {
      const btn = el('button', {
        type: 'button',
        class: 'tb-btn',
        title,
        'aria-label': title,
        onMouseDown: (e) => { captureSelection(); e.preventDefault(); },
        onClick: () => execFormat(cmd),
        ...extra
      }, typeof label === 'string' ? label : [label]);
      if (cmd) cmdButtons[cmd] = btn;
      return btn;
    };

    const blockSelect = el('select', {
      class: 'tb-select tb-pill',
      'aria-label': t('editor.blockFormat'),
      title: t('editor.blockFormat'),
      onMouseDown: captureSelection,
      onFocus: captureSelection,
      onChange: (e) => {
        if (e.target.value) execFormat('formatBlock', e.target.value);
        e.target.value = '';
      }
    }, [
      el('option', { value: '', text: t('editor.blockParagraph') }),
      el('option', { value: 'p', text: t('editor.blockBody') }),
      el('option', { value: 'h1', text: t('editor.blockH1') }),
      el('option', { value: 'h2', text: t('editor.blockH2') }),
      el('option', { value: 'h3', text: t('editor.blockH3') }),
      el('option', { value: 'blockquote', text: t('editor.blockQuote') }),
      el('option', { value: 'pre', text: t('editor.blockCode') })
    ]);

    const fontSelect = el('select', {
      class: 'tb-select tb-pill',
      'aria-label': t('editor.fontAria'),
      title: t('editor.fontTitle'),
      onMouseDown: captureSelection,
      onFocus: captureSelection,
      onChange: (e) => applyFontToSelectionOrDoc(e.target.value)
    }, [
      el('option', { value: '', text: t('editor.fontDefault') }),
      ...DOCUMENT_FONTS.map(f => el('option', { value: f.id, text: f.label }))
    ]);

    const sizeSelect = el('select', {
      class: 'tb-select tb-pill',
      'aria-label': t('editor.fontSizeTitle'),
      title: t('editor.fontSizeTitle'),
      onMouseDown: captureSelection,
      onFocus: captureSelection,
      onChange: (e) => { applyFontSize(e.target.value); e.target.value = ''; }
    }, [
      el('option', { value: '', text: t('editor.fontSize') }),
      ...['12', '14', '15', '16', '18', '20', '24', '28', '34'].map(sz => el('option', { value: sz, text: `${sz} px` }))
    ]);

    const modeSelect = el('select', {
      class: 'tb-select tb-pill',
      'aria-label': t('editor.writeMode'),
      title: t('editor.writeMode'),
      onChange: (e) => {
        const mode = e.target.value;
        store.updateSettings({ writeMode: mode });
        applyWriteMode(mode);
      }
    }, [
      el('option', { value: 'modern', text: t('editor.modeModern') }),
      el('option', { value: 'novel', text: t('editor.modeNovel') }),
      el('option', { value: 'typewriter', text: t('editor.modeTypewriter') })
    ]);

    toolbarRefs = { cmdButtons, modeSelect, fontSelect };
    refreshFontOptions(store.state.settings.customFonts || []);
    const activeDoc = store.getDoc(activeDocId);
    fontSelect.value = activeDoc?.type === 'text' ? (activeDoc.data?.font || '') : '';
    modeSelect.value = store.state.settings.writeMode;

    toolbarEl.append(
      makeBtn(icon('undo', 14), `${t('action.undo')} (Ctrl+Z)`, 'undo'),
      makeBtn(icon('redo', 14), `${t('action.redo')} (Ctrl+Y)`, 'redo'),
      el('div', { class: 'tb-sep' }),
      makeBtn(icon('bold', 14), t('editor.bold'), 'bold'),
      makeBtn(icon('italic', 14), t('editor.italic'), 'italic'),
      makeBtn(icon('underline', 14), t('editor.underline'), 'underline'),
      makeBtn('X₂', t('editor.subscript'), 'subscript', { class: 'tb-btn tb-sub' }),
      makeBtn('X²', t('editor.superscript'), 'superscript', { class: 'tb-btn tb-sub' }),
      el('div', { class: 'tb-sep' }),
      blockSelect,
      fontSelect,
      sizeSelect,
      el('input', {
        type: 'color', class: 'tb-color', title: t('editor.textColor'), 'aria-label': t('editor.textColor'),
        onMouseDown: captureSelection,
        onFocus: captureSelection,
        onChange: (e) => execFormat('foreColor', e.target.value)
      }),
      el('div', { class: 'tb-sep' }),
      makeBtn(icon('alignLeft', 14), t('editor.alignLeft'), 'justifyLeft'),
      makeBtn(icon('alignCenter', 14), t('editor.alignCenter'), 'justifyCenter'),
      makeBtn(icon('alignRight', 14), t('editor.alignRight'), 'justifyRight'),
      el('div', { class: 'tb-sep' }),
      makeBtn(icon('listBullet', 14), t('editor.bulletList'), 'insertUnorderedList'),
      makeBtn(icon('listOrdered', 14), t('editor.orderedList'), 'insertOrderedList'),
      el('button', { type: 'button', class: 'tb-btn', title: t('editor.insertLink'), 'aria-label': t('editor.insertLink'), onMouseDown: e => { captureSelection(); e.preventDefault(); }, onClick: promptInsertLink }, [icon('link', 14)]),
      el('button', { type: 'button', class: 'tb-btn', title: t('editor.insertTable'), 'aria-label': t('editor.insertTable'), onMouseDown: e => { captureSelection(); e.preventDefault(); }, onClick: promptInsertTable }, [icon('table', 14)]),
      makeBtn(icon('clearFormat', 14), t('editor.clearFormat'), 'removeFormat'),
      el('div', { class: 'tb-sep' }),
      modeSelect,
      el('button', { type: 'button', class: 'tb-btn', title: t('editor.outline'), 'aria-label': t('editor.outline'), onClick: toggleOutline }, [icon('outline', 14)]),
      el('button', { type: 'button', class: 'tb-btn', title: t('editor.saveVersion'), 'aria-label': t('editor.saveVersion'), onClick: saveSnapshot }, [icon('save', 14)]),
      el('button', { type: 'button', class: 'tb-btn', title: t('editor.versionHistory'), 'aria-label': t('editor.versionHistory'), onClick: openHistory }, [icon('history', 14)]),
      el('button', { type: 'button', class: 'tb-btn', title: t('action.split'), 'aria-label': t('action.split'), onClick: () => onToggleSplit?.() }, [icon('split', 14)]),
      el('button', { type: 'button', class: 'tb-btn', title: `${t('find.title')} (Ctrl+F)`, 'aria-label': t('find.title'), onClick: openFindBar }, [icon('search', 14)])
    );
  }

  function buildToolbar() {
    toolbarEl = el('div', { class: 'toolbar-group', dataset: { toolbar: 'text' } });
    populateToolbar();
    return toolbarEl;
  }

  function openFindBar() {
    findBar.classList.add('open');
    findInput.focus();
    findInput.select();
  }

  function closeFindBar() {
    findBar.classList.remove('open');
    clearFindHighlights();
  }

  /* ── Events ── */
  editor.addEventListener('input', () => { captureSelection(); commitContent(); });
  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      document.execCommand('insertText', false, '    ');
    }
  });
  editor.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') handleMarkdownShortcuts();
    captureSelection();
    updateToolbarState();
  });
  editor.addEventListener('mouseup', () => { captureSelection(); updateToolbarState(); });
  editor.addEventListener('paste', (e) => {
    const cd = e.clipboardData;
    if (!cd) return;
    e.preventDefault();
    const rawHtml = cd.getData('text/html');
    const rawText = cd.getData('text/plain');
    let clean = '';
    if (rawHtml) {
      const scratch = document.createElement('div');
      scratch.innerHTML = sanitizeHtml(rawHtml);
      normalizeEditorDom(scratch);
      // Drop external background colors pasted from websites so dark/light themes stay readable.
      scratch.querySelectorAll('[style]').forEach(node => {
        node.style.backgroundColor = '';
        node.style.color = '';
        if (!node.getAttribute('style')?.trim()) node.removeAttribute('style');
      });
      normalizeEditorDom(scratch);
      clean = sanitizeHtml(scratch.innerHTML);
    } else if (rawText) {
      const lines = rawText.replace(/\r\n/g, '\n').split('\n');
      clean = lines.length > 1
        ? lines.map(ln => (ln.trim() ? `<p>${escHtml(ln)}</p>` : '<p><br></p>')).join('')
        : escHtml(rawText);
    }
    if (clean) {
      document.execCommand('insertHTML', false, clean);
      captureSelection();
      commitContent();
    }
  });
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === editor) {
      captureSelection();
      updateToolbarState();
    }
  });

  titleInput.addEventListener('input', () => {
    if (!activeDocId) return;
    const next = titleInput.value.trim() || t('editor.untitled');
    store.renameDoc(activeDocId, next);
  });
  titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      editor.focus();
    }
  });

  editor.addEventListener('click', (e) => {
    const imgOrTable = e.target.closest('img, table');
    if (imgOrTable && editor.contains(imgOrTable)) showResizeBox(imgOrTable);
    else hideResizeBox();
  });
  $('editor-wrap').addEventListener('scroll', () => {
    if (resizeTarget && resizeBox) showResizeBox(resizeTarget);
  });

  $('editor-wrap').addEventListener('mousedown', (e) => {
    if (e.target === $('editor-wrap') || e.target === editorPage) {
      hideResizeBox();
      setTimeout(() => editor.focus(), 0);
    }
  });

  findInput.addEventListener('input', runFind);
  findInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nextMatch(); } });
  $('find-next').addEventListener('click', nextMatch);
  $('find-replace').addEventListener('click', replaceAll);
  $('find-close').addEventListener('click', closeFindBar);

  return {
    buildToolbar,
    refreshLocale() {
      populateToolbar();
      if (outlinePanel.classList.contains('open')) renderOutline();
    },
    load(doc) {
      activeDocId = doc.id;
      savedRange = null;
      hideResizeBox();
      titleInput.value = isDefaultUntitledName(doc.name) ? '' : (doc.name || '');
      applyWriteMode(store.state.settings.writeMode);
      applyDocumentFont(doc.data?.font || null);
      const tmp = document.createElement('div');
      tmp.innerHTML = sanitizeHtml(doc.data?.html || '');
      normalizeEditorDom(tmp);
      editor.innerHTML = tmp.innerHTML;
      syncEmptyState();
      clearFindHighlights();
      updateProgress();
      updateToolbarState();
      if (outlinePanel.classList.contains('open')) renderOutline();
    },
    syncTitle(name) {
      if (document.activeElement !== titleInput) {
        titleInput.value = isDefaultUntitledName(name) ? '' : (name || '');
      }
    },
    getPlainText: () => editor.innerText || '',
    getHtml: () => cleanEditorHtmlForSave(),
    getStats: () => getTextStats(editor.innerText || ''),
    applyWriteMode,
    updateProgress,
    openFindBar,
    closeFindBar,
    promptInsertTable,
    promptInsertImageUrl,
    insertLocalImage,
    insertHtmlSnippet,
    replaceSelectionOrInsert,
    replaceDocumentHtml,
    applyAppearanceSettings(s) {
      const activeDoc = store.getDoc(activeDocId);
      editor.style.fontSize = `${s.editorFontSize || 16}px`;
      editor.style.lineHeight = String(s.editorLineHeight || 1.78);
      if (editorPage) editorPage.style.maxWidth = `${s.editorMaxWidth || 740}px`;
      applyDocumentFont(activeDoc?.type === 'text' ? (activeDoc.data?.font || null) : null);
    },
    refreshFontOptions,
    undo: () => { editor.focus(); document.execCommand('undo'); captureSelection(); commitContent(); },
    redo: () => { editor.focus(); document.execCommand('redo'); captureSelection(); commitContent(); },
    focus: () => editor.focus()
  };
}
