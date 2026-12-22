// src/renderer/js/views/ai.js
// AI Agent UI (sidebar + aichat docs) with safe ws-action execution, undo snapshots, timeouts, and full i18n.

import { $, el, icon, openModal, confirmDialog, notify } from '../ui.js';
import { api } from '../api.js';
import { getLocale, t } from '../i18n.mjs';
import { genId } from '../../../shared/schema.mjs';
import { htmlToText } from '../../../shared/converters.mjs';
import { sanitizeHtml } from '../../../shared/sanitize.mjs';
import { buildAgentSystemSuffix, parseAgentActions } from '../../../shared/agent.mjs';

const TEMPLATE_KEYS = ['blog', 'structure', 'mindmap', 'summary', 'analyze', 'translate', 'stopslop', 'brainstorm'];
const QUICK_ACTION_KEYS = ['rewrite', 'continue', 'shorten', 'expand', 'formal', 'casual', 'fix', 'stopslop'];

function formatAiReplyToHtml(text) {
  const cleaned = String(text ?? '').replace(/```html/gi, '').replace(/```/g, '').trim();
  const withBreaks = /<[a-z][\s\S]*>/i.test(cleaned) ? cleaned : cleaned.replace(/\n/g, '<br>');
  return sanitizeHtml(withBreaks);
}

export function createAiView(store, { textView, mindmapView, onOpenSettings }) {
  const sidebarEl = $('ai-sidebar');
  const sidebarBody = $('ai-sidebar-body');
  const docPanel = $('aichat-panel');
  const quickMenu = $('quick-actions');

  let activeRequestId = null;
  let activeStreamTarget = null;
  let clientTimeoutId = null;
  let activeDocId = null;
  let lastSelection = '';
  let lastActionUndo = null;
  let toolbarEl = null;

  const sidebarUi = mountChatShell(sidebarBody, {
    getMessages: () => store.state.chat,
    addMessage: (role, content) => store.addChatMessage(role, content),
    mode: 'sidebar'
  });

  const docUi = mountChatShell(docPanel, {
    getMessages: () => store.getDoc(activeDocId)?.data?.messages || [],
    addMessage: (role, content) => {
      if (!activeDocId) return;
      store.updateDocData(activeDocId, d => {
        d.data.messages.push({ id: genId('msg'), role, content, createdAt: Date.now() });
        if (d.data.messages.length > 200) d.data.messages = d.data.messages.slice(-200);
      });
    },
    mode: 'doc'
  });

  function buildContextPrompt() {
    const doc = store.getActiveDoc();
    const isEn = getLocale() === 'en';
    let docContext = isEn ? 'No document open.' : 'Kein Dokument geöffnet.';
    if (doc?.type === 'text') {
      const full = textView.getPlainText();
      const sel = window.getSelection()?.toString()?.trim() || '';
      if (sel && sel.length > 4) {
        docContext = isEn
          ? `Open text document "${doc.name}". Selected text:\n${sel.slice(0, 6000)}`
          : `Offenes Textdokument "${doc.name}". Markierter Text:\n${sel.slice(0, 6000)}`;
      } else {
        docContext = isEn
          ? `Open text document "${doc.name}":\n${full.slice(-6000)}`
          : `Offenes Textdokument "${doc.name}":\n${full.slice(-6000)}`;
      }
    } else if (doc?.type === 'mindmap') {
      const nodes = doc.data.nodes.map(n => n.text).join(', ');
      docContext = isEn
        ? `Open mindmap "${doc.name}". Existing nodes: ${nodes}`
        : `Offene Mindmap "${doc.name}". Vorhandene Knoten: ${nodes}`;
    } else if (doc?.type === 'notes') {
      const snippet = doc.data.items.map(n => `${n.title}: ${n.body}`).join('\n').slice(0, 4000);
      docContext = isEn
        ? `Open notes "${doc.name}":\n${snippet}`
        : `Offene Notizen "${doc.name}":\n${snippet}`;
    } else if (doc) {
      docContext = isEn
        ? `Open document "${doc.name}" (${doc.type}).`
        : `Offenes Dokument "${doc.name}" (${doc.type}).`;
    }
    const projectCtx = store.state.settings.projectContext?.trim()
      ? `\n\n${isEn ? 'Project context' : 'Projekt-Kontext'}:\n${store.state.settings.projectContext.trim()}`
      : '';
    const customSys = store.state.settings.aiSystemPrompt?.trim()
      ? `\n\n${isEn ? 'User instruction' : 'Benutzer-Anweisung'}:\n${store.state.settings.aiSystemPrompt.trim()}`
      : '';
    const intro = isEn
      ? 'You are a concise writing and thinking agent inside WriteStudio.'
      : 'Du bist ein präziser Schreib- und Denk-Agent in WriteStudio.';
    return `${intro}\n${docContext}${projectCtx}${customSys}\n\n${buildAgentSystemSuffix()}`;
  }

  function snapshotActiveDoc() {
    const doc = store.getActiveDoc();
    if (!doc) return null;
    return { docId: doc.id, name: doc.name, data: structuredClone(doc.data) };
  }

  function restoreLastUndo() {
    if (!lastActionUndo) return;
    const snap = lastActionUndo;
    lastActionUndo = null;
    const doc = store.getDoc(snap.docId);
    if (!doc) return;
    store.updateDocData(snap.docId, d => {
      d.name = snap.name;
      d.data = snap.data;
    }, { notifyViews: true });
    if (doc.type === 'text' && store.state.activeDocId === snap.docId) textView.load(store.getDoc(snap.docId));
    if (doc.type === 'mindmap' && store.state.activeDocId === snap.docId) mindmapView?.load(store.getDoc(snap.docId));
    notify(t('ai.undone'), 'info');
    sidebarUi.render();
  }

  function executeAgentActions(actions) {
    if (!actions.length) return [];
    const doc = store.getActiveDoc();
    if (!doc) return [];
    const undoSnap = snapshotActiveDoc();
    const summaries = [];

    for (const act of actions) {
      if ((act.action === 'insert_text' || act.action === 'replace_selection') && doc.type === 'text') {
        textView.replaceSelectionOrInsert(act.html);
        summaries.push(t('ai.appliedText'));
      } else if (act.action === 'replace_document' && doc.type === 'text') {
        if (act.title) store.renameDoc(doc.id, act.title);
        textView.replaceDocumentHtml(act.html);
        summaries.push(t('ai.appliedReplaced'));
      } else if (act.action === 'mindmap_add_nodes' && doc.type === 'mindmap' && mindmapView) {
        const count = mindmapView.addNodesFromAi(act.nodes);
        if (count > 0) summaries.push(t('ai.appliedMindmap', { count }));
      } else if (act.action === 'append_note' && doc.type === 'notes') {
        store.updateDocData(doc.id, d => {
          d.data.items.push({ id: genId('nt'), title: act.title, body: act.body, color: 'blue', pinned: false });
        }, { notifyViews: true });
        summaries.push(t('ai.appliedNote'));
      }
    }

    if (summaries.length) lastActionUndo = undoSnap;
    return summaries;
  }

  function populateQuickActions() {
    quickMenu.innerHTML = '';
    QUICK_ACTION_KEYS.forEach(key => {
      quickMenu.appendChild(el('button', {
        type: 'button',
        class: 'dropdown-item',
        text: t(`ai.qa.${key}`),
        onClick: () => {
          quickMenu.classList.remove('open');
          if (!lastSelection) return;
          sidebarEl.classList.remove('hidden');
          document.body.classList.add('ai-open');
          sidebarUi.render();
          sidebarUi.send(t(`ai.qa.${key}Prompt`) + lastSelection);
        }
      }));
    });
  }

  function mountChatShell(root, { getMessages, addMessage, mode }) {
    const messagesEl = el('div', { class: 'chat-messages' });
    const tplPanel = el('div', { class: 'tpl-list' });
    const tplBtn = el('button', { type: 'button', class: 'btn sm', text: t('ai.templates'), style: { flex: '1' }, onClick: () => tplPanel.classList.toggle('open') });
    const ctxBtn = el('button', { type: 'button', class: 'btn sm', text: t('ai.context'), style: { flex: '1' }, onClick: openProjectContextModal });

    function populateTemplates() {
      tplPanel.innerHTML = '';
      TEMPLATE_KEYS.forEach(key => {
        tplPanel.appendChild(el('button', {
          type: 'button',
          class: 'dropdown-item',
          text: t(`ai.tpl.${key}`),
          onClick: () => { inputEl.value = t(`ai.tpl.${key}Prompt`); tplPanel.classList.remove('open'); inputEl.focus(); }
        }));
      });
    }

    const stopBtn = el('button', {
      type: 'button',
      class: 'btn sm danger',
      style: { display: 'none', alignSelf: 'flex-start' },
      onClick: () => stopStream()
    }, [icon('stop', 12), t('ai.stop')]);

    const inputEl = el('textarea', {
      class: 'chat-input',
      placeholder: t('ai.placeholder'),
      onKeyDown: (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          send(inputEl.value.trim());
        }
      }
    });

    const sendBtn = el('button', {
      type: 'button',
      class: 'btn primary sm',
      title: t('action.send'),
      'aria-label': t('action.sendMsg'),
      onClick: () => send(inputEl.value.trim())
    }, [icon('send', 13)]);

    function render() {
      messagesEl.innerHTML = '';
      inputEl.placeholder = t('ai.placeholder');
      tplBtn.textContent = t('ai.templates');
      ctxBtn.textContent = t('ai.context');
      sendBtn.title = t('action.send');
      sendBtn.setAttribute('aria-label', t('action.sendMsg'));
      stopBtn.lastChild.textContent = t('ai.stop');
      populateTemplates();

      const provider = store.state.settings.aiProvider;
      const hasKey = provider === 'ollama' || Boolean(store.state.keyStatus?.[provider]);
      if (!hasKey) {
        messagesEl.appendChild(el('div', { class: 'chat-empty' }, [
          el('div', { text: t('ai.noKey', { provider }) }),
          el('button', { type: 'button', class: 'btn primary sm', text: t('ai.openSettings'), onClick: () => onOpenSettings?.() })
        ]));
        return;
      }
      const messages = getMessages();
      if (!messages.length) {
        messagesEl.appendChild(el('div', { class: 'chat-empty', text: t('ai.empty') }));
        return;
      }
      messages.forEach(msg => {
        const bubble = el('div', { class: `chat-msg ${msg.role}` }, [
          el('div', { text: msg.content })
        ]);
        if (msg.role === 'assistant') {
          bubble.appendChild(el('div', { class: 'chat-msg-actions' }, [
            el('button', {
              type: 'button', class: 'btn sm', text: t('action.insert'), style: { height: '22px', fontSize: '11px' },
              onClick: () => {
                if (store.getActiveDoc()?.type !== 'text') { notify(t('ai.openTextFirst'), 'error'); return; }
                lastActionUndo = snapshotActiveDoc();
                textView.replaceSelectionOrInsert(formatAiReplyToHtml(msg.content));
                notify(t('ai.appliedText'), 'success');
              }
            }),
            el('button', {
              type: 'button', class: 'btn sm', text: t('action.replace'), style: { height: '22px', fontSize: '11px' },
              onClick: async () => {
                if (store.getActiveDoc()?.type !== 'text') { notify(t('ai.openTextFirst'), 'error'); return; }
                if (!(await confirmDialog(t('ai.replaceTitle'), t('ai.replaceMsg'), t('action.replace')))) return;
                lastActionUndo = snapshotActiveDoc();
                textView.replaceDocumentHtml(formatAiReplyToHtml(msg.content));
                notify(t('ai.appliedReplaced'), 'success');
              }
            })
          ]));
        }
        messagesEl.appendChild(bubble);
      });

      if (lastActionUndo) {
        messagesEl.appendChild(el('div', { class: 'chat-action-badge' }, [
          el('span', { text: t('ai.lastChange') }),
          el('button', {
            type: 'button',
            class: 'btn sm',
            style: { height: '21px', fontSize: '11px', padding: '0 8px' },
            text: t('ai.undo'),
            onClick: restoreLastUndo
          })
        ]));
      }
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    async function send(text) {
      if (!text || activeRequestId) return;
      const provider = store.state.settings.aiProvider;
      if (provider !== 'ollama' && !store.state.keyStatus?.[provider]) {
        notify(t('ai.noKey', { provider }), 'error');
        return;
      }
      addMessage('user', text);
      inputEl.value = '';
      render();

      const streamBubble = el('div', { class: 'chat-msg assistant', text: '…' });
      messagesEl.appendChild(streamBubble);
      messagesEl.scrollTop = messagesEl.scrollHeight;

      const reqId = genId('req');
      activeRequestId = reqId;
      activeStreamTarget = { mode, docId: activeDocId, node: streamBubble, buffer: '', addMessage, render, stopBtn, messagesEl };
      stopBtn.style.display = 'inline-flex';
      clearTimeout(clientTimeoutId);
      clientTimeoutId = setTimeout(() => {
        if (activeRequestId === reqId) {
          api.abortAi(reqId);
          finishStream({ error: t('ai.timeout') });
        }
      }, 47000);

      try {
        await api.streamAi({
          requestId: reqId,
          provider,
          model: store.state.settings.aiModel,
          ollamaUrl: store.state.settings.ollamaUrl,
          systemPrompt: buildContextPrompt(),
          messages: getMessages().map(m => ({ role: m.role, content: m.content }))
        });
      } catch (err) {
        finishStream({ error: err?.message || t('ai.requestFailed') });
      }
    }

    populateTemplates();
    root.innerHTML = '';
    root.appendChild(el('div', { class: 'chat-shell' }, [
      messagesEl,
      el('div', { class: 'chat-composer' }, [
        el('div', { class: 'chat-tools' }, [tplBtn, ctxBtn]),
        tplPanel,
        stopBtn,
        el('div', { class: 'chat-input-box' }, [inputEl, sendBtn])
      ])
    ]));

    return { render, send, stopBtn };
  }

  function finishStream({ aborted = false, error = null } = {}) {
    clearTimeout(clientTimeoutId);
    clientTimeoutId = null;
    const target = activeStreamTarget;
    activeRequestId = null;
    activeStreamTarget = null;
    if (!target) return;
    target.stopBtn.style.display = 'none';
    if (error) {
      target.node.textContent = `${t('ai.errorPrefix')}: ${error}`;
      target.node.style.borderColor = 'var(--red)';
      return;
    }
    const { text, actions } = parseAgentActions(target.buffer);
    const summaries = !aborted ? executeAgentActions(actions) : [];
    const displayText = [
      text || (summaries.length ? '' : target.buffer.trim()),
      summaries.length ? `→ ${summaries.join(' ')}` : ''
    ].filter(Boolean).join('\n\n');

    if (displayText) {
      target.addMessage('assistant', aborted ? `${displayText}\n(${t('ai.stopped')})` : displayText);
    }
    if (summaries.length) notify(summaries[0], 'success');
    target.render();
  }

  function stopStream() {
    if (!activeRequestId) return;
    api.abortAi(activeRequestId);
  }

  api.onAiChunk(({ requestId, delta }) => {
    if (requestId !== activeRequestId || !activeStreamTarget) return;
    activeStreamTarget.buffer += delta;
    const { text } = parseAgentActions(activeStreamTarget.buffer);
    activeStreamTarget.node.textContent = text || t('ai.working');
    activeStreamTarget.messagesEl.scrollTop = activeStreamTarget.messagesEl.scrollHeight;
  });

  api.onAiDone(({ requestId, aborted }) => {
    if (requestId !== activeRequestId) return;
    finishStream({ aborted });
  });

  api.onAiError(({ requestId, error }) => {
    if (requestId !== activeRequestId) return;
    finishStream({ error });
  });

  function openProjectContextModal() {
    const area = el('textarea', {
      class: 'input',
      style: { minHeight: '130px' },
      placeholder: t('ai.contextPlaceholder')
    }, store.state.settings.projectContext || '');
    openModal({
      title: t('ai.contextTitle'),
      content: [
        el('div', { class: 'field-hint', text: t('ai.contextHint') }),
        area
      ],
      onConfirm: () => {
        store.updateSettings({ projectContext: area.value.trim() });
        notify(t('ai.contextSaved'), 'success');
      }
    });
  }

  function toggleSidebar() {
    const hidden = sidebarEl.classList.toggle('hidden');
    document.body.classList.toggle('ai-open', !hidden);
    if (!hidden) sidebarUi.render();
  }

  populateQuickActions();

  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('#quick-actions')) return;
    const editor = $('editor');
    const sel = window.getSelection();
    const text = sel?.toString()?.trim() || '';
    if (text.length > 3 && editor?.contains(sel.anchorNode)) {
      e.preventDefault();
      lastSelection = htmlToText(text);
      quickMenu.style.left = `${Math.min(e.clientX, window.innerWidth - 210)}px`;
      quickMenu.style.top = `${Math.min(e.clientY, window.innerHeight - 280)}px`;
      quickMenu.classList.add('open');
    }
  });
  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('#quick-actions')) quickMenu.classList.remove('open');
  });

  function populateToolbar() {
    if (!toolbarEl) return;
    toolbarEl.innerHTML = '';
    toolbarEl.appendChild(el('button', {
      type: 'button', class: 'tb-btn', text: t('ai.clearChat'),
      onClick: async () => {
        if (!activeDocId) return;
        if (!(await confirmDialog(t('ai.clearChat'), t('ai.clearDocMsg'), t('action.clear')))) return;
        store.updateDocData(activeDocId, d => { d.data.messages = []; });
        docUi.render();
      }
    }));
  }

  function buildToolbar() {
    toolbarEl = el('div', { class: 'toolbar-group', dataset: { toolbar: 'aichat' } });
    populateToolbar();
    return toolbarEl;
  }

  return {
    buildToolbar,
    toggleSidebar,
    renderSidebar: () => sidebarUi.render(),
    refreshLocale() {
      populateQuickActions();
      populateToolbar();
      sidebarUi.render();
      if (activeDocId) docUi.render();
    },
    clearSidebarChat: async () => {
      if (!store.state.chat.length) return;
      if (!(await confirmDialog(t('ai.clearChat'), t('ai.clearSideMsg'), t('action.clear')))) return;
      store.clearChat();
      sidebarUi.render();
    },
    load(doc) {
      activeDocId = doc.id;
      docUi.render();
    }
  };
}
