// src/renderer/js/settings.js
// Structured 5-tab Settings: Free-tier AI + live model fetch, interactive shortcut recorder,
// and redesigned Data / Backup / Cloud & Self-Hosted Sync cards.

import { el, openModal, notify } from './ui.js';
import { api } from './api.js';
import { t } from './i18n.mjs';
import { AI_PROVIDERS, DEFAULT_ACCENT, DEFAULT_ACCENT_LIGHT, DEFAULT_UI_FONT, DOC_TYPES } from '../../shared/schema.mjs';
import { DEFAULT_SHORTCUTS, eventToCombo, findShortcutConflicts, normalizeShortcutMap } from '../../shared/shortcuts.mjs';

const UI_FONTS = [
  { value: DEFAULT_UI_FONT, label: 'System / SF Pro' },
  { value: "'Segoe UI', system-ui, sans-serif", label: 'Segoe UI' },
  { value: "'Georgia', serif", label: 'Georgia (Serif)' },
  { value: "'Cascadia Code', ui-monospace, monospace", label: 'Monospace' }
];

function formatBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

export function openStructuredSettings({ store, applyAppearance, aiView, onExportBackup, onImportBackup }) {
  const s = store.state.settings;

  // ── General ──
  const langIn = el('select', { class: 'input' }, [
    el('option', { value: 'de', text: 'Deutsch' }),
    el('option', { value: 'en', text: 'English' })
  ]);
  langIn.value = s.locale || 'de';

  const startupIn = el('select', { class: 'input' }, [
    el('option', { value: 'last', text: t('settings.startup.last') }),
    el('option', { value: 'empty', text: t('settings.startup.empty') }),
    el('option', { value: 'new', text: t('settings.startup.new') })
  ]);
  startupIn.value = s.startupBehavior || 'last';

  const autoSaveIn = el('input', { class: 'input', type: 'number', min: '250', max: '10000', step: '50', value: String(s.autoSaveMs || 450) });
  const defaultTypeIn = el('select', { class: 'input' }, DOC_TYPES.filter(d => d !== 'aichat').map(id =>
    el('option', { value: id, text: t(`type.${id}`) })
  ));
  defaultTypeIn.value = s.defaultDocType || 'text';

  // ── Updates card ──
  const updateBadge = el('span', { class: 'sync-badge', text: 'v—' });
  const updateStatusEl = el('div', { class: 'field-hint', text: t('update.idle') });
  const updateNotesEl = el('div', {
    class: 'field-hint',
    style: { display: 'none', whiteSpace: 'pre-wrap', maxHeight: '110px', overflowY: 'auto' }
  });
  const installUpdateBtn = el('button', {
    type: 'button',
    class: 'btn primary sm',
    text: t('update.installBtn'),
    style: { display: 'none' }
  });
  const checkUpdateBtn = el('button', {
    type: 'button',
    class: 'btn sm',
    text: t('update.checkBtn')
  });
  let currentUpdateResult = null;

  void api.getUpdateInfo?.().then(info => {
    if (!info) return;
    const modeLbl = t(`update.mode.${info.mode || 'dev'}`);
    updateBadge.textContent = `v${info.currentVersion} · ${modeLbl}`;
  }).catch(() => {});

  checkUpdateBtn.addEventListener('click', async () => {
    checkUpdateBtn.disabled = true;
    installUpdateBtn.style.display = 'none';
    updateNotesEl.style.display = 'none';
    updateStatusEl.textContent = t('update.checking');
    try {
      const res = await api.checkForUpdates?.();
      currentUpdateResult = res;
      if (!res?.ok) throw new Error(t('update.failed'));
      updateBadge.textContent = `v${res.currentVersion} · ${t(`update.mode.${res.mode || 'dev'}`)}`;
      if (res.noReleases) {
        updateStatusEl.textContent = t('update.noReleases');
      } else if (!res.hasUpdate) {
        updateStatusEl.textContent = t('update.upToDate', { version: res.currentVersion });
      } else {
        updateStatusEl.textContent = t('update.available', { version: res.latestVersion });
        if (res.notes) {
          updateNotesEl.textContent = res.notes;
          updateNotesEl.style.display = 'block';
        }
        installUpdateBtn.textContent = (res.mode !== 'dev' && res.asset) ? t('update.installBtn') : t('update.openBtn');
        installUpdateBtn.style.display = 'inline-flex';
      }
    } catch (err) {
      updateStatusEl.textContent = err?.message || t('update.failed');
    } finally {
      checkUpdateBtn.disabled = false;
    }
  });

  installUpdateBtn.addEventListener('click', async () => {
    if (!currentUpdateResult?.hasUpdate) return;
    installUpdateBtn.disabled = true;
    checkUpdateBtn.disabled = true;
    updateStatusEl.textContent = t('update.downloading');
    try {
      await store.flush();
      const res = await api.installUpdate?.();
      if (res?.action === 'launched-installer') {
        updateStatusEl.textContent = t('update.launchingInstaller');
      } else if (res?.action === 'launched-portable') {
        updateStatusEl.textContent = t('update.launchingPortable');
      } else if (res?.action === 'opened-browser') {
        updateStatusEl.textContent = t('update.available', { version: currentUpdateResult.latestVersion });
      } else {
        throw new Error(t('update.failed'));
      }
    } catch (err) {
      updateStatusEl.textContent = err?.message || t('update.failed');
      notify(err?.message || t('update.failed'), 'error');
    } finally {
      installUpdateBtn.disabled = false;
      checkUpdateBtn.disabled = false;
    }
  });

  // ── Appearance ──
  const themeIn = el('select', { class: 'input' }, [
    el('option', { value: 'dark', text: t('settings.theme.dark') }),
    el('option', { value: 'light', text: t('settings.theme.light') }),
    el('option', { value: 'system', text: t('settings.theme.system') })
  ]);
  themeIn.value = s.theme || 'dark';
  const accentIn = el('input', { type: 'color', class: 'input', value: s.accentColor, style: { height: '34px', padding: '2px' } });
  const resetAccentBtn = el('button', {
    type: 'button', class: 'btn sm', text: t('settings.accentReset'),
    onClick: () => { accentIn.value = themeIn.value === 'light' ? DEFAULT_ACCENT_LIGHT : DEFAULT_ACCENT; }
  });
  let draftCustomFonts = Array.isArray(s.customFonts) ? s.customFonts.map(f => ({ ...f })) : [];
  const fontIn = el('select', { class: 'input' });
  const customUiFontIn = el('input', { class: 'input', placeholder: t('settings.systemFontPlaceholder') });
  fontIn.addEventListener('change', () => { customUiFontIn.value = ''; });
  const editorFontIn = el('select', { class: 'input' });
  const customFontsListEl = el('div', { class: 'backup-list' });

  function initCustomUiFontField() {
    const knownVals = new Set([
      ...UI_FONTS.map(f => f.value),
      ...draftCustomFonts.map(f => `"ws-${f.id}", system-ui, sans-serif`)
    ]);
    const current = s.uiFont || DEFAULT_UI_FONT;
    if (!knownVals.has(current)) {
      const firstFamily = current.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '') || '';
      customUiFontIn.value = firstFamily;
    }
  }

  function rebuildFontSelects() {
    const curUi = fontIn.value || s.uiFont || DEFAULT_UI_FONT;
    fontIn.innerHTML = '';
    UI_FONTS.forEach(f => fontIn.appendChild(el('option', { value: f.value, text: f.label })));
    draftCustomFonts.forEach(f => fontIn.appendChild(el('option', { value: `"ws-${f.id}", system-ui, sans-serif`, text: `${f.name} (${t('settings.customSuffix')})` })));
    fontIn.value = [...fontIn.options].some(o => o.value === curUi) ? curUi : DEFAULT_UI_FONT;

    const curEd = editorFontIn.value || s.editorFont || 'serif';
    editorFontIn.innerHTML = '';
    [
      ['serif', t('settings.editorFontSerif')],
      ['sans', t('settings.editorFontSans')],
      ['mono', t('settings.editorFontMono')]
    ].forEach(([val, lbl]) => editorFontIn.appendChild(el('option', { value: val, text: lbl })));
    draftCustomFonts.forEach(f => editorFontIn.appendChild(el('option', { value: f.id, text: `${f.name} (${t('settings.customSuffix')})` })));
    editorFontIn.value = [...editorFontIn.options].some(o => o.value === curEd) ? curEd : 'serif';

    customFontsListEl.innerHTML = '';
    if (!draftCustomFonts.length) {
      customFontsListEl.appendChild(el('div', { class: 'field-hint', text: t('settings.customFontsEmpty') }));
    } else {
      draftCustomFonts.forEach(f => {
        customFontsListEl.appendChild(el('div', { class: 'backup-row' }, [
          el('span', { text: `${f.name} (${f.format})` }),
          el('button', {
            type: 'button', class: 'btn sm danger', text: t('action.remove'), style: { height: '22px', fontSize: '11px' },
            onClick: async () => {
              await api.deleteFont?.(f.file).catch(() => {});
              draftCustomFonts = draftCustomFonts.filter(x => x.id !== f.id);
              const patch = { customFonts: draftCustomFonts };
              if (store.state.settings.editorFont === f.id) patch.editorFont = 'serif';
              if (String(store.state.settings.uiFont || '').includes(`ws-${f.id}`)) patch.uiFont = DEFAULT_UI_FONT;
              store.updateSettings(patch);
              if (editorFontIn.value === f.id) editorFontIn.value = 'serif';
              if (fontIn.value.includes(`ws-${f.id}`)) fontIn.value = DEFAULT_UI_FONT;
              applyAppearance();
              rebuildFontSelects();
            }
          })
        ]));
      });
    }
  }
  initCustomUiFontField();
  rebuildFontSelects();

  const importFontBtn = el('button', {
    type: 'button',
    class: 'btn sm',
    text: t('settings.customFontsImport'),
    onClick: async () => {
      try {
        const res = await api.importFont?.();
        if (!res || res.canceled || !res.font) return;
        draftCustomFonts.push(res.font);
        store.updateSettings({ customFonts: draftCustomFonts });
        applyAppearance();
        rebuildFontSelects();
        notify(t('toast.fontImported', { name: res.font.name }), 'success');
      } catch (err) {
        notify(err?.message || t('toast.fontImportFailed'), 'error');
      }
    }
  });
  const editorSizeIn = el('input', { class: 'input', type: 'number', min: '12', max: '28', value: String(s.editorFontSize || 16) });
  const lineHeightIn = el('input', { class: 'input', type: 'number', min: '1.3', max: '2.3', step: '0.05', value: String(s.editorLineHeight || 1.78) });
  const maxWidthIn = el('input', { class: 'input', type: 'number', min: '560', max: '1100', step: '20', value: String(s.editorMaxWidth || 740) });
  const animIn = el('input', { type: 'checkbox', checked: s.animationsEnabled !== false });

  // ── AI Assistant (Free-Tier focus + live model discovery + custom ID) ──
  const provIn = el('select', { class: 'input' }, AI_PROVIDERS.map(p => el('option', { value: p.id, text: p.label })));
  provIn.value = s.aiProvider;
  const modelIn = el('select', { class: 'input', style: { flex: '1' } });
  const freeBadge = el('span', { class: 'free-badge', text: t('settings.freeBadge') });
  const customModelIn = el('input', { class: 'input', placeholder: t('settings.customModelPlaceholder'), value: s.aiModel || '' });
  const ollamaUrlIn = el('input', { class: 'input', value: s.ollamaUrl || 'http://127.0.0.1:11434', placeholder: 'http://127.0.0.1:11434' });
  const ollamaWrap = el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.ollamaUrl') }), ollamaUrlIn]);
  const keyIn = el('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: t('settings.apiKeyPlaceholder') });
  const keyHint = el('div', { class: 'field-hint' });
  const keyWrap = el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.apiKey') }), keyIn, keyHint]);
  const sysPromptIn = el('textarea', { class: 'input', style: { minHeight: '84px' } }, s.aiSystemPrompt || '');

  const fetchedCache = new Map();
  let currentModelList = [];

  function syncFreeBadge() {
    const selectedId = customModelIn.value.trim() || modelIn.value;
    const match = currentModelList.find(m => m.id === selectedId);
    const isFree = Boolean(match?.free) || provIn.value === 'ollama' || selectedId.endsWith(':free') || selectedId === 'openrouter/free';
    freeBadge.style.display = isFree ? 'inline-flex' : 'none';
  }

  function fillModelOptions(list, preferred) {
    currentModelList = list;
    modelIn.innerHTML = '';
    for (const m of list) {
      modelIn.appendChild(el('option', {
        value: m.id,
        text: m.free ? `${m.id}  [${t('settings.freeBadge')}]` : m.id
      }));
    }
    const target = list.some(m => m.id === preferred) ? preferred : (list[0]?.id || preferred || '');
    if (list.some(m => m.id === target)) modelIn.value = target;
    syncFreeBadge();
  }

  function syncProvider() {
    const prov = AI_PROVIDERS.find(p => p.id === provIn.value) || AI_PROVIDERS[0];
    const list = fetchedCache.get(prov.id) || prov.models;
    const preferred = prov.id === s.aiProvider ? s.aiModel : prov.defaultModel;
    fillModelOptions(list, preferred);
    customModelIn.value = preferred || '';
    ollamaWrap.style.display = prov.id === 'ollama' ? 'flex' : 'none';
    keyWrap.style.display = prov.requiresKey === false ? 'none' : 'flex';
    const stored = Boolean(store.state.keyStatus?.[prov.id]);
    const enc = store.state.keyStatus?.encryptionAvailable !== false;
    keyHint.textContent = !enc
      ? t('settings.keyEncUnavailable')
      : (stored ? t('settings.keyStored', { provider: prov.label }) : t('settings.keyMissing', { provider: prov.label }));
    syncFreeBadge();
  }

  const fetchModelsBtn = el('button', {
    type: 'button',
    class: 'btn sm',
    text: t('settings.fetchModels'),
    onClick: async () => {
      fetchModelsBtn.disabled = true;
      try {
        if (keyIn.value.trim() && provIn.value !== 'ollama') {
          const st = await api.setApiKey(provIn.value, keyIn.value.trim());
          store.setKeyStatus(st);
          keyIn.value = '';
        }
        const live = await api.listAiModels(provIn.value, ollamaUrlIn.value.trim());
        if (Array.isArray(live) && live.length) {
          fetchedCache.set(provIn.value, live);
          fillModelOptions(live, customModelIn.value.trim() || live[0].id);
          notify(t('toast.modelsLoaded', { count: live.length }), 'success');
        } else {
          notify(t('toast.noModels'), 'info');
        }
      } catch (err) {
        notify(err?.message || t('toast.fetchModelsFailed'), 'error');
      } finally {
        fetchModelsBtn.disabled = false;
      }
    }
  });

  provIn.addEventListener('change', syncProvider);
  modelIn.addEventListener('change', () => { customModelIn.value = modelIn.value; syncFreeBadge(); });
  customModelIn.addEventListener('input', syncFreeBadge);
  syncProvider();

  const clearKeyBtn = el('button', {
    type: 'button', class: 'btn sm danger', text: t('settings.keyRemove'),
    onClick: async () => {
      try {
        const status = await api.setApiKey(provIn.value, '');
        store.setKeyStatus(status);
        syncProvider();
        aiView.renderSidebar();
        notify(t('toast.keyRemoved'), 'info');
      } catch (err) {
        notify(err?.message || t('ai.errorPrefix'), 'error');
      }
    }
  });

  // ── Interactive Shortcut Recorder ──
  let draftShortcuts = normalizeShortcutMap(s.shortcuts);
  let recordingId = null;
  let shortcutQuery = '';
  const scSearch = el('input', { class: 'input', type: 'search', placeholder: t('shortcut.filter') });
  const scList = el('div', { class: 'sc-groups' });

  function renderShortcuts() {
    scList.innerHTML = '';
    const conflicts = findShortcutConflicts(draftShortcuts);
    const q = shortcutQuery.trim().toLowerCase();
    const groups = ['global', 'editor', 'sidebar', 'mindmap'];
    for (const scope of groups) {
      const defs = DEFAULT_SHORTCUTS.filter(d => d.scope === scope && (!q || t(`shortcut.${d.id}`).toLowerCase().includes(q) || (draftShortcuts[d.id] || '').toLowerCase().includes(q)));
      if (!defs.length) continue;
      const box = el('div', { class: 'sc-group' }, [
        el('div', { class: 'sc-group-title', text: t(`shortcut.group.${scope}`) })
      ]);
      for (const def of defs) {
        const combo = draftShortcuts[def.id] ?? '';
        const conflictOther = conflicts.get(def.id);
        const recBtn = el('button', {
          type: 'button',
          class: `sc-recorder${recordingId === def.id ? ' recording' : ''}${conflictOther ? ' conflict' : ''}`,
          text: recordingId === def.id ? t('shortcut.pressKey') : (combo || '—'),
          onClick: () => {
            recordingId = recordingId === def.id ? null : def.id;
            renderShortcuts();
          }
        });
        const resetOne = el('button', {
          type: 'button',
          class: 'row-btn',
          title: t('action.reset'),
          text: '↺',
          onClick: () => { draftShortcuts[def.id] = def.combo; recordingId = null; renderShortcuts(); }
        });
        box.appendChild(el('div', { class: 'shortcut-row' }, [
          el('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
            el('span', { text: t(`shortcut.${def.id}`) }),
            conflictOther ? el('span', { class: 'sc-conflict-msg', text: t('shortcut.conflict', { other: t(`shortcut.${conflictOther}`) }) }) : null
          ]),
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '5px' } }, [recBtn, resetOne])
        ]));
      }
      scList.appendChild(box);
    }
  }

  const onRecordKey = (e) => {
    if (!recordingId) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { recordingId = null; renderShortcuts(); return; }
    if (e.key === 'Backspace') { draftShortcuts[recordingId] = ''; recordingId = null; renderShortcuts(); return; }
    const combo = eventToCombo(e);
    if (!combo) return;
    draftShortcuts[recordingId] = combo;
    recordingId = null;
    renderShortcuts();
  };
  document.addEventListener('keydown', onRecordKey, true);
  scSearch.addEventListener('input', () => { shortcutQuery = scSearch.value; renderShortcuts(); });
  renderShortcuts();

  const resetAllScBtn = el('button', {
    type: 'button',
    class: 'btn sm',
    text: t('shortcut.resetAll'),
    onClick: () => { draftShortcuts = normalizeShortcutMap({}); recordingId = null; renderShortcuts(); }
  });

  // ── Data, Backup & Cloud/Self-Hosted Sync Cards ──
  const pathVal = el('div', { class: 'data-path', text: '…' });
  const statGrid = el('div', { class: 'data-stats' });
  const archiveBtn = el('button', { type: 'button', class: 'btn sm', text: t('data.archiveLegacy'), style: { display: 'none' } });
  const backupListEl = el('div', { class: 'backup-list' });

  async function refreshDataCards() {
    try {
      const info = await api.getStorageInfo?.();
      if (info) {
        pathVal.textContent = info.dataDir;
        statGrid.innerHTML = '';
        [
          [t('data.statSchema'), `v${info.schemaVersion}`],
          [t('data.statDocs'), String(info.projectCount)],
          [t('data.statSize'), formatBytes(info.totalBytes)],
          [t('data.statLegacy'), String(info.legacyFilesCount)]
        ].forEach(([lbl, val]) => {
          statGrid.appendChild(el('div', { class: 'data-stat' }, [
            el('div', { class: 'data-stat-val', text: val }),
            el('div', { class: 'data-stat-lbl', text: lbl })
          ]));
        });
        archiveBtn.style.display = info.legacyFilesCount > 0 ? 'inline-flex' : 'none';
      }
      const backups = await api.listBackups?.();
      backupListEl.innerHTML = '';
      if (!backups?.length) {
        backupListEl.appendChild(el('div', { class: 'field-hint', text: '—' }));
      } else {
        backups.slice(0, 6).forEach(b => {
          backupListEl.appendChild(el('div', { class: 'backup-row' }, [
            el('span', { text: `${new Date(b.createdAt).toLocaleString()} (${formatBytes(b.sizeBytes)})` }),
            el('button', {
              type: 'button', class: 'btn sm', text: t('data.restore'), style: { height: '22px', fontSize: '11px' },
              onClick: async () => {
                const payload = await api.readBackup(b.name);
                const count = store.importBackupDocs(payload?.docs || []);
                notify(t('toast.docsLoaded', { count }), 'success');
              }
            })
          ]));
        });
      }
    } catch {
      pathVal.textContent = t('data.unavailable');
    }
  }
  archiveBtn.addEventListener('click', async () => {
    const res = await api.archiveLegacyFiles?.();
    notify(t('toast.filesArchived', { count: res?.moved || 0 }), 'success');
    void refreshDataCards();
  });
  void refreshDataCards();

  const autoBackupIn = el('select', { class: 'input' }, [
    el('option', { value: 'off', text: t('data.off') }),
    el('option', { value: 'daily', text: t('data.daily') }),
    el('option', { value: 'weekly', text: t('data.weekly') })
  ]);
  autoBackupIn.value = s.autoBackup || 'off';
  const maxBackupsIn = el('input', { class: 'input', type: 'number', min: '1', max: '30', value: String(s.maxBackups || 10) });

  // Cloud / Self-Hosted Sync
  const syncProvIn = el('select', { class: 'input' }, [
    el('option', { value: 'none', text: t('data.syncNone') }),
    el('option', { value: 'gdrive', text: 'Google Drive' }),
    el('option', { value: 'webdav', text: 'WebDAV / Nextcloud' }),
    el('option', { value: 's3', text: t('data.syncS3') })
  ]);
  syncProvIn.value = s.syncProvider || 'none';
  const syncStatusBadge = el('span', { class: 'sync-badge', text: s.syncProvider !== 'none' && s.lastSyncAt ? t('data.connected') : t('data.disconnected') });

  const sc = s.syncConfig || {};
  const gdriveFolderIn = el('input', { class: 'input', placeholder: t('data.gdriveFolder'), value: sc.gdriveFolderId || '' });
  const gdriveTokenIn = el('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: t('data.gdriveToken') });
  const wdUrlIn = el('input', { class: 'input', placeholder: 'https://cloud.example.com/remote.php/dav/files/user', value: sc.webdavUrl || '' });
  const wdUserIn = el('input', { class: 'input', placeholder: t('data.wdUser'), value: sc.webdavUser || '' });
  const wdPathIn = el('input', { class: 'input', placeholder: '/writestudio-backup.json', value: sc.webdavPath || '/writestudio-backup.json' });
  const wdPassIn = el('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: t('data.wdPass') });
  const s3EndpointIn = el('input', { class: 'input', placeholder: 'https://xxx.r2.cloudflarestorage.com', value: sc.s3Endpoint || '' });
  const s3RegionIn = el('input', { class: 'input', placeholder: 'auto', value: sc.s3Region || 'auto' });
  const s3BucketIn = el('input', { class: 'input', placeholder: 'Bucket', value: sc.s3Bucket || '' });
  const s3AccessIn = el('input', { class: 'input', placeholder: 'Access Key ID', value: sc.s3AccessKey || '' });
  const s3KeyIn = el('input', { class: 'input', placeholder: 'writestudio-backup.json', value: sc.s3ObjectKey || 'writestudio-backup.json' });
  const s3SecretIn = el('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: t('data.s3Secret') });

  const syncFieldsBox = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
  function renderSyncFields() {
    syncFieldsBox.innerHTML = '';
    if (syncProvIn.value === 'gdrive') {
      syncFieldsBox.append(gdriveFolderIn, gdriveTokenIn);
    } else if (syncProvIn.value === 'webdav') {
      syncFieldsBox.append(wdUrlIn, el('div', { class: 'field-grid' }, [wdUserIn, wdPathIn]), wdPassIn);
    } else if (syncProvIn.value === 's3') {
      syncFieldsBox.append(el('div', { class: 'field-grid' }, [s3EndpointIn, s3RegionIn]), el('div', { class: 'field-grid' }, [s3BucketIn, s3KeyIn]), el('div', { class: 'field-grid' }, [s3AccessIn, s3SecretIn]));
    }
  }
  syncProvIn.addEventListener('change', renderSyncFields);
  renderSyncFields();

  function readSyncConfig() {
    return {
      gdriveFolderId: gdriveFolderIn.value.trim(),
      webdavUrl: wdUrlIn.value.trim(),
      webdavUser: wdUserIn.value.trim(),
      webdavPath: wdPathIn.value.trim() || '/writestudio-backup.json',
      s3Endpoint: s3EndpointIn.value.trim(),
      s3Region: s3RegionIn.value.trim() || 'auto',
      s3Bucket: s3BucketIn.value.trim(),
      s3AccessKey: s3AccessIn.value.trim(),
      s3ObjectKey: s3KeyIn.value.trim() || 'writestudio-backup.json'
    };
  }

  async function saveSyncSecretIfEntered() {
    if (syncProvIn.value === 'gdrive' && gdriveTokenIn.value.trim()) await api.setApiKey('sync:gdrive', gdriveTokenIn.value.trim());
    if (syncProvIn.value === 'webdav' && wdPassIn.value.trim()) await api.setApiKey('sync:webdav', wdPassIn.value.trim());
    if (syncProvIn.value === 's3' && s3SecretIn.value.trim()) await api.setApiKey('sync:s3', s3SecretIn.value.trim());
  }

  const testSyncBtn = el('button', {
    type: 'button', class: 'btn sm', text: t('data.syncTest'),
    onClick: async () => {
      try {
        await saveSyncSecretIfEntered();
        await api.testSync(syncProvIn.value, readSyncConfig());
        syncStatusBadge.textContent = t('data.connected');
        syncStatusBadge.classList.add('ok');
        notify(t('data.connected'), 'success');
      } catch (err) {
        syncStatusBadge.textContent = t('data.disconnected');
        syncStatusBadge.classList.remove('ok');
        notify(err?.message || t('toast.syncError'), 'error');
      }
    }
  });

  const pushSyncBtn = el('button', {
    type: 'button', class: 'btn primary sm', text: t('data.syncNow'),
    onClick: async () => {
      try {
        await store.flush();
        await saveSyncSecretIfEntered();
        const res = await api.pushSync(syncProvIn.value, readSyncConfig());
        store.updateSettings({ syncProvider: syncProvIn.value, syncConfig: readSyncConfig(), lastSyncAt: res.syncedAt });
        syncStatusBadge.textContent = t('data.connected');
        syncStatusBadge.classList.add('ok');
        notify(t('toast.syncOk'), 'success');
      } catch (err) {
        notify(err?.message || t('toast.syncError'), 'error');
      }
    }
  });

  // ── Assemble 5 tabs ──
  const panels = {
    general: el('div', { class: 'settings-pane active' }, [
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.language') }), langIn]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.startup') }), startupIn]),
      el('div', { class: 'field-grid' }, [
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.autosave') }), autoSaveIn]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.defaultType') }), defaultTypeIn])
      ]),
      el('section', { class: 'data-card' }, [
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          el('span', { class: 'data-card-head', text: t('update.title') }),
          updateBadge
        ]),
        updateStatusEl,
        updateNotesEl,
        el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
          checkUpdateBtn,
          installUpdateBtn,
          el('button', { type: 'button', class: 'btn sm', text: t('update.releasesBtn'), onClick: () => api.openReleasesPage?.() })
        ])
      ])
    ]),
    appearance: el('div', { class: 'settings-pane' }, [
      el('div', { class: 'field-grid' }, [
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.theme') }), themeIn]),
        el('div', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.accent') }), el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [accentIn, resetAccentBtn])])
      ]),
      el('div', { class: 'field-grid' }, [
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.font') }), fontIn]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.editorFont') }), editorFontIn])
      ]),
      el('div', { class: 'field-grid' }, [
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.editorSize') }), editorSizeIn]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.lineHeight') }), lineHeightIn])
      ]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.maxWidth') }), maxWidthIn]),
      el('div', { class: 'data-card' }, [
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          el('span', { class: 'field-label', text: t('settings.customFontsTitle') }),
          importFontBtn
        ]),
        customUiFontIn,
        customFontsListEl
      ]),
      el('label', { class: 'settings-check' }, [animIn, el('span', { text: t('settings.animations') })])
    ]),
    ai: el('div', { class: 'settings-pane' }, [
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.provider') }), provIn]),
      el('div', { class: 'field' }, [
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
          el('span', { class: 'field-label', text: t('settings.model') }),
          freeBadge
        ]),
        el('div', { style: { display: 'flex', gap: '6px' } }, [modelIn, fetchModelsBtn])
      ]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.customModel') }), customModelIn]),
      ollamaWrap,
      keyWrap,
      el('div', {}, [clearKeyBtn]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('settings.systemPrompt') }), sysPromptIn])
    ]),
    shortcuts: el('div', { class: 'settings-pane' }, [
      el('div', { style: { display: 'flex', gap: '8px' } }, [scSearch, resetAllScBtn]),
      scList
    ]),
    data: el('div', { class: 'settings-pane' }, [
      el('section', { class: 'data-card' }, [
        el('div', { class: 'data-card-head', text: t('data.storageTitle') }),
        pathVal,
        el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
          el('button', { type: 'button', class: 'btn sm', text: t('data.copyPath'), onClick: () => { void navigator.clipboard?.writeText(pathVal.textContent || ''); notify(t('action.ok'), 'success'); } }),
          el('button', { type: 'button', class: 'btn sm', text: t('settings.openDataDir'), onClick: () => api.openDataDir?.() }),
          el('button', {
            type: 'button', class: 'btn sm', text: t('data.changeDir'),
            onClick: async () => {
              const res = await api.changeDataDir?.();
              if (res?.ok) notify(t('toast.restartRequired'), 'info');
            }
          }),
          archiveBtn
        ]),
        statGrid
      ]),
      el('section', { class: 'data-card' }, [
        el('div', { class: 'data-card-head', text: t('data.backupTitle') }),
        el('div', { class: 'field-grid' }, [
          el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('data.autoBackup') }), autoBackupIn]),
          el('label', { class: 'field' }, [el('span', { class: 'field-label', text: t('data.maxBackups') }), maxBackupsIn])
        ]),
        el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
          el('button', {
            type: 'button', class: 'btn primary sm', text: t('data.createNow'),
            onClick: async () => {
              await store.flush();
              await api.createBackup(Number(maxBackupsIn.value) || 10);
              notify(t('toast.backupCreated'), 'success');
              void refreshDataCards();
            }
          }),
          el('button', { type: 'button', class: 'btn sm', text: t('settings.exportBackup'), onClick: () => onExportBackup?.() }),
          el('button', { type: 'button', class: 'btn sm', text: t('settings.importBackup'), onClick: () => onImportBackup?.() })
        ]),
        backupListEl
      ]),
      el('section', { class: 'data-card' }, [
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
          el('span', { class: 'data-card-head', text: t('data.syncTitle') }),
          syncStatusBadge
        ]),
        syncProvIn,
        syncFieldsBox,
        el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [testSyncBtn, pushSyncBtn])
      ])
    ])
  };

  const tabMeta = [
    ['general', t('settings.tab.general')],
    ['appearance', t('settings.tab.appearance')],
    ['ai', t('settings.tab.ai')],
    ['shortcuts', t('settings.tab.shortcuts')],
    ['data', t('settings.tab.data')]
  ];
  const nav = el('nav', { class: 'settings-nav' });
  const body = el('div', { class: 'settings-content' }, Object.values(panels));
  tabMeta.forEach(([id, label], idx) => {
    nav.appendChild(el('button', {
      type: 'button',
      class: `settings-tab${idx === 0 ? ' active' : ''}`,
      text: label,
      onClick: (e) => {
        nav.querySelectorAll('.settings-tab').forEach(b => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
        Object.entries(panels).forEach(([pid, pane]) => pane.classList.toggle('active', pid === id));
      }
    }));
  });

  openModal({
    title: t('settings.title'),
    okLabel: t('settings.save'),
    cancelLabel: t('action.cancel'),
    wide: true,
    content: el('div', { class: 'settings-shell' }, [nav, body]),
    onConfirm: async () => {
      document.removeEventListener('keydown', onRecordKey, true);
      const nextModel = customModelIn.value.trim() || modelIn.value;
      if (provIn.value !== 'ollama' && keyIn.value.trim()) {
        try {
          const status = await api.setApiKey(provIn.value, keyIn.value.trim());
          store.setKeyStatus(status);
        } catch (err) {
          notify(err?.message || t('ai.errorPrefix'), 'error');
          return false;
        }
      }
      await saveSyncSecretIfEntered().catch(() => {});
      const rawCustomSys = customUiFontIn.value.trim().replace(/[;{}]/g, '');
      const chosenUiFont = rawCustomSys ? `'${rawCustomSys.replace(/'/g, '')}', system-ui, sans-serif` : fontIn.value;
      store.updateSettings({
        locale: langIn.value,
        startupBehavior: startupIn.value,
        autoSaveMs: Number(autoSaveIn.value),
        defaultDocType: defaultTypeIn.value,
        theme: themeIn.value,
        accentColor: accentIn.value,
        uiFont: chosenUiFont,
        editorFont: editorFontIn.value,
        customFonts: draftCustomFonts,
        editorFontSize: Number(editorSizeIn.value),
        editorLineHeight: Number(lineHeightIn.value),
        editorMaxWidth: Number(maxWidthIn.value),
        animationsEnabled: animIn.checked,
        aiProvider: provIn.value,
        aiModel: nextModel,
        ollamaUrl: ollamaUrlIn.value.trim(),
        aiSystemPrompt: sysPromptIn.value.trim(),
        shortcuts: draftShortcuts,
        autoBackup: autoBackupIn.value,
        maxBackups: Number(maxBackupsIn.value) || 10,
        syncProvider: syncProvIn.value,
        syncConfig: readSyncConfig()
      });
      applyAppearance();
      aiView.renderSidebar();
      notify(t('settings.saved'), 'success');
    }
  });

  const cleanup = () => document.removeEventListener('keydown', onRecordKey, true);
  document.getElementById('modal-cancel')?.addEventListener('click', cleanup, { once: true });
  document.getElementById('modal-x')?.addEventListener('click', cleanup, { once: true });
}
