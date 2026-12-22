// src/main/secrets.js
// Encrypted API-key vault backed by Electron safeStorage (keys never sent back to renderer).

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ALLOWED_KEYS = new Set([
  'openai', 'claude', 'gemini', 'openrouter', 'deepseek', 'groq', 'zai',
  'sync:gdrive', 'sync:webdav', 'sync:s3'
]);

function createSecretsStore(baseDir, safeStorage) {
  const vaultPath = path.join(baseDir, 'secrets.bin');
  let cache = null;

  function canEncrypt() {
    return Boolean(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
  }

  async function loadAll() {
    if (cache) return cache;
    if (!canEncrypt()) {
      cache = {};
      return cache;
    }
    try {
      const buf = await fs.readFile(vaultPath);
      const plain = safeStorage.decryptString(buf);
      const parsed = JSON.parse(plain);
      cache = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      cache = {};
    }
    return cache;
  }

  async function saveAll(map) {
    if (!canEncrypt()) {
      throw new Error('OS-Verschlüsselung ist nicht verfügbar; API-Key wurde nicht im Klartext gespeichert.');
    }
    await fs.mkdir(path.dirname(vaultPath), { recursive: true });
    const encrypted = safeStorage.encryptString(JSON.stringify(map));
    const tmp = `${vaultPath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmp, encrypted);
    await fs.rename(tmp, vaultPath);
    cache = map;
  }

  async function getKey(provider) {
    if (!ALLOWED_KEYS.has(provider)) return '';
    const map = await loadAll();
    return typeof map[provider] === 'string' ? map[provider] : '';
  }

  async function getStatus() {
    const map = await loadAll();
    const status = { encryptionAvailable: canEncrypt(), ollama: true };
    for (const p of ALLOWED_KEYS) {
      status[p] = Boolean(map[p]);
    }
    return status;
  }

  async function setKey(provider, value) {
    if (!ALLOWED_KEYS.has(provider)) throw new Error('Unknown secret key');
    const trimmed = String(value ?? '').trim().slice(0, 2048);
    const map = { ...(await loadAll()) };
    if (!trimmed) delete map[provider];
    else map[provider] = trimmed;
    await saveAll(map);
    return getStatus();
  }

  async function importLegacyKeys(keys) {
    if (!keys || typeof keys !== 'object' || !canEncrypt()) return false;
    const map = { ...(await loadAll()) };
    let changed = false;
    for (const [provider, val] of Object.entries(keys)) {
      if (ALLOWED_KEYS.has(provider) && typeof val === 'string' && val.trim() && !map[provider]) {
        map[provider] = val.trim().slice(0, 2048);
        changed = true;
      }
    }
    if (changed) await saveAll(map);
    return changed;
  }

  return { getKey, getStatus, setKey, importLegacyKeys };
}

module.exports = { createSecretsStore };
