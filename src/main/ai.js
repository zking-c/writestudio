// src/main/ai.js
// Main-process AI streaming proxy & live model discovery (Free-Tier + local Ollama support).

const ENDPOINTS = {
  openai: 'https://api.openai.com/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  zai: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
  claude: 'https://api.anthropic.com/v1/messages'
};

const MODEL_ENDPOINTS = {
  openai: 'https://api.openai.com/v1/models',
  openrouter: 'https://openrouter.ai/api/v1/models',
  deepseek: 'https://api.deepseek.com/v1/models',
  groq: 'https://api.groq.com/openai/v1/models',
  zai: 'https://open.bigmodel.cn/api/paas/v4/models',
  claude: 'https://api.anthropic.com/v1/models'
};

const SUPPORTED_PROVIDERS = new Set([
  'openai', 'openrouter', 'deepseek', 'groq', 'zai', 'claude', 'gemini', 'ollama'
]);

function safeOllamaBase(raw) {
  const s = String(raw || 'http://127.0.0.1:11434').trim();
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?$/i.test(s)
    ? s.replace(/\/$/, '')
    : 'http://127.0.0.1:11434';
}

function isLikelyFreeModel(provider, id) {
  const low = String(id || '').toLowerCase();
  if (provider === 'ollama') return true;
  if (provider === 'openrouter') return low.endsWith(':free') || low === 'openrouter/free';
  if (provider === 'gemini') return low.includes('flash') || low.includes('gemma');
  if (provider === 'zai') return low.includes('flash');
  if (provider === 'groq') return low.includes('gpt-oss') || low.includes('qwen') || low.includes('gemma');
  return false;
}

function createAiProxy(secretsStore) {
  const activeControllers = new Map();

  function abort(requestId) {
    const ctrl = activeControllers.get(requestId);
    if (ctrl) {
      ctrl.abort();
      activeControllers.delete(requestId);
    }
    return true;
  }

  function sanitizeError(err, key) {
    let msg = err?.message || String(err);
    if (key) msg = msg.split(key).join('[REDACTED]');
    return msg.slice(0, 240);
  }

  async function listModels(provider, ollamaUrl) {
    if (!SUPPORTED_PROVIDERS.has(provider)) throw new Error('Unbekannter AI-Provider');
    const apiKey = provider === 'ollama' ? '' : await secretsStore.getKey(provider);
    if (provider !== 'ollama' && !apiKey) {
      throw new Error('Kein API-Key für diesen Provider gespeichert.');
    }

    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 15000);
    try {
      let url;
      let headers = {};
      if (provider === 'gemini') {
        url = 'https://generativelanguage.googleapis.com/v1beta/models';
        headers = { 'x-goog-api-key': apiKey };
      } else if (provider === 'claude') {
        url = MODEL_ENDPOINTS.claude;
        headers = { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
      } else if (provider === 'ollama') {
        url = `${safeOllamaBase(ollamaUrl)}/api/tags`;
      } else {
        url = MODEL_ENDPOINTS[provider];
        headers = { Authorization: provider === 'zai' ? apiKey : `Bearer ${apiKey}` };
      }

      const res = await fetch(url, { method: 'GET', headers, signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();

      let ids = [];
      if (provider === 'gemini') {
        ids = (json.models || [])
          .filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
          .map(m => String(m.name || '').replace(/^models\//, ''));
      } else if (provider === 'ollama') {
        ids = (json.models || []).map(m => String(m.name || ''));
      } else {
        ids = (json.data || []).map(m => String(m.id || ''));
      }

      return [...new Set(ids.filter(Boolean))]
        .slice(0, 200)
        .map(id => ({ id, free: isLikelyFreeModel(provider, id) }))
        .sort((a, b) => Number(b.free) - Number(a.free) || a.id.localeCompare(b.id));
    } catch (err) {
      throw new Error(sanitizeError(err, apiKey));
    } finally {
      clearTimeout(tid);
    }
  }

  async function stream(webContents, payload) {
    const { requestId, provider, model, ollamaUrl, systemPrompt, messages } = payload || {};
    if (typeof requestId !== 'string' || !requestId) throw new Error('Invalid requestId');
    if (!SUPPORTED_PROVIDERS.has(provider)) throw new Error('Unbekannter AI-Provider');

    const apiKey = provider === 'ollama' ? '' : await secretsStore.getKey(provider);
    if (provider !== 'ollama' && !apiKey) {
      throw new Error('Kein API-Key für diesen Provider gespeichert.');
    }

    const cleanMessages = (Array.isArray(messages) ? messages : [])
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-40)
      .map(m => ({ role: m.role, content: m.content.slice(0, 24000) }));

    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 45000);
    activeControllers.set(requestId, controller);
    const send = (channel, data) => {
      if (!webContents.isDestroyed()) webContents.send(channel, { requestId, ...data });
    };

    try {
      let res;
      if (provider === 'claude') {
        res = await fetch(ENDPOINTS.claude, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01'
          },
          body: JSON.stringify({
            model: String(model || 'claude-sonnet-4-20250514').slice(0, 120),
            system: String(systemPrompt || '').slice(0, 20000),
            max_tokens: 4096,
            stream: true,
            messages: cleanMessages
          })
        });
      } else if (provider === 'gemini') {
        const safeModel = String(model || 'gemini-3.8-flash').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 100);
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(safeModel)}:streamGenerateContent?alt=sse`;
        res = await fetch(url, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: String(systemPrompt || '').slice(0, 20000) }] },
            contents: cleanMessages.map(m => ({
              role: m.role === 'user' ? 'user' : 'model',
              parts: [{ text: m.content }]
            }))
          })
        });
      } else {
        const endpoint = provider === 'ollama'
          ? `${safeOllamaBase(ollamaUrl)}/v1/chat/completions`
          : ENDPOINTS[provider];
        const headers = { 'Content-Type': 'application/json' };
        if (provider !== 'ollama') {
          headers.Authorization = provider === 'zai' ? apiKey : `Bearer ${apiKey}`;
        }
        if (provider === 'openrouter') {
          headers['HTTP-Referer'] = 'https://writestudio.local';
          headers['X-Title'] = 'WriteStudio';
        }
        res = await fetch(endpoint, {
          method: 'POST',
          signal: controller.signal,
          headers,
          body: JSON.stringify({
            model: String(model || 'openai/gpt-oss-20b').slice(0, 140),
            stream: true,
            messages: [
              { role: 'system', content: String(systemPrompt || '').slice(0, 20000) },
              ...cleanMessages
            ]
          })
        });
      }

      if (!res.ok) {
        const body = await res.text();
        throw new Error(`HTTP ${res.status}: ${body.slice(0, 160)}`);
      }
      if (!res.body) throw new Error('Leere Streaming-Antwort');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') break;
          try {
            const parsed = JSON.parse(data);
            const delta = provider === 'claude'
              ? (parsed.type === 'content_block_delta' ? parsed.delta?.text : '')
              : provider === 'gemini'
                ? parsed.candidates?.[0]?.content?.parts?.[0]?.text
                : parsed.choices?.[0]?.delta?.content;
            if (delta) send('ai:chunk', { delta });
          } catch {
            // Skip incomplete SSE frames.
          }
        }
      }
      send('ai:done', {});
    } catch (err) {
      if (timedOut) send('ai:error', { error: 'Zeitüberschreitung nach 45 s.' });
      else if (err?.name === 'AbortError') send('ai:done', { aborted: true });
      else send('ai:error', { error: sanitizeError(err, apiKey) });
    } finally {
      clearTimeout(timeoutId);
      activeControllers.delete(requestId);
    }
    return true;
  }

  return { stream, abort, listModels };
}

module.exports = { createAiProxy, isLikelyFreeModel };
