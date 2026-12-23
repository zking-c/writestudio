// src/main/storage.js
// Async atomic JSON storage with strict ID validation and non-destructive v1 migration.

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function atomicWriteJson(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  const payload = JSON.stringify(data, null, 2);
  await fs.writeFile(tmpPath, payload, 'utf8');
  await fs.rename(tmpPath, filePath);
}

async function readJsonSafe(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function resolveProjectPath(projectsDir, id, isValidId) {
  if (!isValidId(id)) {
    throw new Error(`Invalid project id: ${String(id).slice(0, 40)}`);
  }
  const resolvedBase = path.resolve(projectsDir) + path.sep;
  const resolvedTarget = path.resolve(projectsDir, `${id}.json`);
  if (!resolvedTarget.startsWith(resolvedBase)) {
    throw new Error('Invalid project path');
  }
  return resolvedTarget;
}

async function createStorage(baseDir, { onLegacyKeys } = {}) {
  const schema = await import('../shared/schema.mjs');
  const {
    isValidId,
    normalizeDocument,
    normalizeSettings,
    normalizeChatMessage,
    migrateV1Config,
    migrateV1Document,
    MAX_CHAT_MESSAGES
  } = schema;

  const settingsPath = path.join(baseDir, 'settings.json');
  const chatPath = path.join(baseDir, 'chat.json');
  const legacyConfigPath = path.join(baseDir, 'ws-config.json');
  const legacyMigratedPath = path.join(baseDir, 'legacy-migrated.json');
  const projectsDir = path.join(baseDir, 'projects');

  await fs.mkdir(projectsDir, { recursive: true });

  const settingsExisted = await exists(settingsPath);
  const markerExisted = await exists(legacyMigratedPath);
  const rawMarker = markerExisted ? await readJsonSafe(legacyMigratedPath, null) : null;
  const migratedIds = new Set(
    Array.isArray(rawMarker?.migratedIds) ? rawMarker.migratedIds.filter(isValidId) : []
  );
  let markerDirty = !markerExisted;

  // Non-destructive one-time migration from legacy v1 files.
  if (!settingsExisted && (await exists(legacyConfigPath))) {
    const legacyCfg = await readJsonSafe(legacyConfigPath, null);
    if (legacyCfg && typeof legacyCfg === 'object') {
      const { settings, extractedKeys } = migrateV1Config(legacyCfg);
      await atomicWriteJson(settingsPath, settings);
      if (onLegacyKeys && Object.keys(extractedKeys).length > 0) {
        await onLegacyKeys(extractedKeys);
      }
    }
  }

  const entries = await fs.readdir(projectsDir);
  for (const file of entries) {
    if (!file.endsWith('.wsproj')) continue;
    const id = file.slice(0, -'.wsproj'.length);
    if (!isValidId(id) || migratedIds.has(id)) continue;
    // Existing v2 installs without a marker already ran v1 migration; record instead of resurrecting deleted docs.
    if (!markerExisted && settingsExisted) {
      migratedIds.add(id);
      markerDirty = true;
      continue;
    }
    const target = resolveProjectPath(projectsDir, id, isValidId);
    if (await exists(target)) {
      migratedIds.add(id);
      markerDirty = true;
      continue;
    }
    const legacyDoc = await readJsonSafe(path.join(projectsDir, file), null);
    if (legacyDoc && typeof legacyDoc === 'object') {
      const migrated = migrateV1Document({ ...legacyDoc, id });
      await atomicWriteJson(target, migrated);
      migratedIds.add(id);
      markerDirty = true;
    }
  }

  if (markerDirty) {
    await atomicWriteJson(legacyMigratedPath, { migratedIds: [...migratedIds] });
  }

  async function getSettings() {
    const raw = await readJsonSafe(settingsPath, {});
    return normalizeSettings(raw);
  }

  async function saveSettings(raw) {
    const { settings } = migrateV1Config(raw);
    await atomicWriteJson(settingsPath, settings);
    return true;
  }

  async function listProjects() {
    const files = await fs.readdir(projectsDir);
    const docs = [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const id = file.slice(0, -'.json'.length);
      if (!isValidId(id)) continue;
      const raw = await readJsonSafe(resolveProjectPath(projectsDir, id, isValidId), null);
      if (!raw || typeof raw !== 'object') continue;
      try {
        docs.push(normalizeDocument({ ...raw, id }));
      } catch {
        // Skip invalid entries without blocking healthy projects.
      }
    }
    return docs.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function saveProject(id, raw) {
    const target = resolveProjectPath(projectsDir, id, isValidId);
    const normalized = normalizeDocument({ ...raw, id });
    const serialized = JSON.stringify(normalized);
    if (Buffer.byteLength(serialized, 'utf8') > 25 * 1024 * 1024) {
      throw new Error('Document exceeds 25 MB limit');
    }
    await atomicWriteJson(target, normalized);
    return { ok: true, updatedAt: normalized.updatedAt };
  }

  async function deleteProject(id) {
    const target = resolveProjectPath(projectsDir, id, isValidId);
    try {
      await fs.unlink(target);
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    }
    if (!migratedIds.has(id) && (await exists(path.join(projectsDir, `${id}.wsproj`)))) {
      migratedIds.add(id);
      await atomicWriteJson(legacyMigratedPath, { migratedIds: [...migratedIds] });
    }
    return true;
  }

  async function getChat() {
    const raw = await readJsonSafe(chatPath, []);
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeChatMessage).filter(Boolean).slice(-MAX_CHAT_MESSAGES);
  }

  async function saveChat(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const normalized = list.map(normalizeChatMessage).filter(Boolean).slice(-MAX_CHAT_MESSAGES);
    await atomicWriteJson(chatPath, normalized);
    return true;
  }

  return { getSettings, saveSettings, listProjects, saveProject, deleteProject, getChat, saveChat };
}

module.exports = { createStorage, atomicWriteJson };
