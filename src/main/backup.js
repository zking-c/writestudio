// src/main/backup.js
// Local backup snapshots, pruning, storage stats, and non-destructive v1 legacy archiving.

const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicWriteJson } = require('./storage');

async function dirStats(dirPath) {
  let bytes = 0;
  let files = 0;
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dirPath, e.name);
      if (e.isFile()) {
        const st = await fs.stat(full);
        bytes += st.size;
        files += 1;
      }
    }
  } catch {
    // Missing folder yields zero stats.
  }
  return { bytes, files };
}

function createBackupManager(baseDir) {
  const backupsDir = path.join(baseDir, 'backups');
  const projectsDir = path.join(baseDir, 'projects');
  const archiveDir = path.join(baseDir, 'legacy-archive');

  async function getStorageStats() {
    const [projStats, backupStats] = await Promise.all([dirStats(projectsDir), dirStats(backupsDir)]);
    let projectCount = 0;
    let legacyFilesCount = 0;
    try {
      const files = await fs.readdir(projectsDir);
      projectCount = files.filter(f => f.endsWith('.json')).length;
      legacyFilesCount = files.filter(f => f.endsWith('.wsproj')).length;
    } catch {
      // Ignore missing dir.
    }
    try {
      await fs.access(path.join(baseDir, 'ws-config.json'));
      legacyFilesCount += 1;
    } catch {
      // No legacy config.
    }
    return {
      dataDir: baseDir,
      schemaVersion: 2,
      projectCount,
      legacyFilesCount,
      totalBytes: projStats.bytes + backupStats.bytes,
      backupCount: backupStats.files
    };
  }

  async function listBackups() {
    try {
      const entries = await fs.readdir(backupsDir);
      const list = [];
      for (const name of entries) {
        if (!/^backup-[a-z0-9_-]+\.json$/i.test(name)) continue;
        const full = path.join(backupsDir, name);
        const st = await fs.stat(full);
        list.push({ name, sizeBytes: st.size, createdAt: st.mtimeMs });
      }
      return list.sort((a, b) => b.createdAt - a.createdAt);
    } catch {
      return [];
    }
  }

  async function pruneBackups(maxKeep = 10) {
    const limit = Math.max(1, Math.min(30, Number(maxKeep) || 10));
    const list = await listBackups();
    for (const old of list.slice(limit)) {
      await fs.unlink(path.join(backupsDir, old.name)).catch(() => {});
    }
  }

  async function createSnapshot(docs, maxKeep = 10) {
    await fs.mkdir(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `backup-${stamp}.json`;
    const payload = { schemaVersion: 2, createdAt: Date.now(), docs: Array.isArray(docs) ? docs : [] };
    await atomicWriteJson(path.join(backupsDir, name), payload);
    await pruneBackups(maxKeep);
    return { name, createdAt: payload.createdAt };
  }

  async function readSnapshot(name) {
    if (!/^backup-[a-z0-9_-]+\.json$/i.test(String(name || ''))) {
      throw new Error('Invalid backup filename');
    }
    const raw = await fs.readFile(path.join(backupsDir, name), 'utf8');
    return JSON.parse(raw);
  }

  async function archiveLegacyFiles() {
    await fs.mkdir(archiveDir, { recursive: true });
    let moved = 0;
    try {
      const entries = await fs.readdir(projectsDir);
      for (const f of entries) {
        if (!f.endsWith('.wsproj')) continue;
        await fs.rename(path.join(projectsDir, f), path.join(archiveDir, f));
        moved++;
      }
    } catch {
      // Ignore missing dir.
    }
    const legacyCfg = path.join(baseDir, 'ws-config.json');
    try {
      await fs.access(legacyCfg);
      await fs.rename(legacyCfg, path.join(archiveDir, 'ws-config.json'));
      moved++;
    } catch {
      // No legacy config.
    }
    return { moved, archiveDir };
  }

  async function maybeAutoBackup(settings, listProjects) {
    const mode = settings?.autoBackup || 'off';
    if (mode === 'off') return null;
    const intervalMs = mode === 'weekly' ? 7 * 86400_000 : 86400_000;
    const list = await listBackups();
    if (list.length && Date.now() - list[0].createdAt < intervalMs) return null;
    const docs = await listProjects();
    return createSnapshot(docs, settings.maxBackups || 10);
  }

  return { getStorageStats, listBackups, createSnapshot, readSnapshot, pruneBackups, archiveLegacyFiles, maybeAutoBackup };
}

module.exports = { createBackupManager };
