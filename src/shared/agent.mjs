// src/shared/agent.mjs
// Safe parser & validator for AI agent actions inside ```ws-action blocks.

import { sanitizeHtml } from './sanitize.mjs';

const ALLOWED_ACTIONS = new Set([
  'insert_text',
  'replace_selection',
  'replace_document',
  'mindmap_add_nodes',
  'append_note'
]);

const ACTION_BLOCK_RE = /```ws-action\s*([\s\S]*?)```/gi;

function validateAction(raw) {
  if (!raw || typeof raw !== 'object' || !ALLOWED_ACTIONS.has(raw.action)) return null;
  if (raw.action === 'insert_text' || raw.action === 'replace_selection') {
    const html = sanitizeHtml(String(raw.html ?? raw.text ?? ''));
    return html ? { action: raw.action, html } : null;
  }
  if (raw.action === 'replace_document') {
    const html = sanitizeHtml(String(raw.html ?? raw.text ?? ''));
    if (!html) return null;
    const out = { action: 'replace_document', html };
    if (typeof raw.title === 'string' && raw.title.trim()) {
      out.title = raw.title.trim().slice(0, 120);
    }
    return out;
  }
  if (raw.action === 'mindmap_add_nodes') {
    if (!Array.isArray(raw.nodes)) return null;
    const nodes = raw.nodes
      .filter(n => n && typeof n.text === 'string' && n.text.trim())
      .slice(0, 20)
      .map(n => ({
        text: n.text.trim().slice(0, 120),
        parent: typeof n.parent === 'string' && n.parent.trim() ? n.parent.trim().slice(0, 120) : null,
        notes: typeof n.notes === 'string' ? n.notes.slice(0, 4000) : ''
      }));
    return nodes.length ? { action: 'mindmap_add_nodes', nodes } : null;
  }
  if (raw.action === 'append_note') {
    const title = String(raw.title ?? '').trim().slice(0, 200);
    const body = String(raw.body ?? '').trim().slice(0, 10000);
    return (title || body) ? { action: 'append_note', title, body } : null;
  }
  return null;
}

export function parseAgentActions(reply) {
  const src = String(reply ?? '');
  const actions = [];
  const cleanText = src.replace(ACTION_BLOCK_RE, (_, jsonStr) => {
    try {
      const parsed = JSON.parse(jsonStr.trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const valid = validateAction(item);
        if (valid) actions.push(valid);
      }
    } catch {
      // Ignore malformed agent blocks safely.
    }
    return '';
  }).replace(/\n{3,}/g, '\n\n').trim();

  return { text: cleanText, actions };
}

export function buildAgentSystemSuffix() {
  return [
    'Du kannst direkt im offenen Dokument arbeiten, indem du am Ende deiner Antwort einen oder mehrere ```ws-action``` JSON-Blöcke anhängst.',
    'Erlaubte Aktionen:',
    '- {"action":"insert_text","html":"<p>...</p>"}',
    '- {"action":"replace_selection","html":"<p>...</p>"}',
    '- {"action":"replace_document","title":"Optional","html":"<h1>...</h1><p>...</p>"}',
    '- {"action":"mindmap_add_nodes","nodes":[{"text":"Knoten","parent":"Optionaler Elternname","notes":"Optional"}]}',
    '- {"action":"append_note","title":"Titel","body":"Text"}',
    'Nutze ws-action nur, wenn der Nutzer eine konkrete Änderung im Dokument wünscht.'
  ].join('\n');
}
