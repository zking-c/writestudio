// src/main/updater.js
// Zero-dependency GitHub Releases updater supporting NSIS installer, portable EXE, and dev mode.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const GITHUB_OWNER = 'zking-c';
const GITHUB_REPO = 'writestudio';
const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com'
]);
const MAX_ASSET_BYTES = 250 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function parseVersion(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const [core, prerelease = ''] = cleaned.split('-', 2);
  const parts = core.split('.').map(n => Number.parseInt(n, 10));
  if (!parts.length || parts.some(n => !Number.isFinite(n) || n < 0)) return null;
  return { parts, prerelease };
}

function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return 0;
  const len = Math.max(va.parts.length, vb.parts.length);
  for (let i = 0; i < len; i++) {
    const da = va.parts[i] || 0;
    const db = vb.parts[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  if (va.prerelease === vb.prerelease) return 0;
  if (!va.prerelease) return 1;
  if (!vb.prerelease) return -1;
  return va.prerelease.localeCompare(vb.prerelease);
}

function detectInstallMode({ isPackaged, portableExePath } = {}) {
  if (!isPackaged) return 'dev';
  return portableExePath ? 'portable' : 'installer';
}

function isAllowedDownloadUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function selectReleaseAsset(assets, mode) {
  if (!Array.isArray(assets)) return null;
  const safeExe = assets.filter(a => {
    const name = String(a?.name || '');
    return name.toLowerCase().endsWith('.exe') && isAllowedDownloadUrl(a?.browser_download_url);
  });
  if (!safeExe.length) return null;

  const isSetup = (a) => /setup/i.test(String(a.name || ''));
  const picked = mode === 'portable'
    ? (safeExe.find(a => !isSetup(a)) || null)
    : (safeExe.find(isSetup) || null);
  if (!picked) return null;

  const digestMatch = String(picked.digest || '').match(/^sha256:([a-f0-9]{64})$/i);
  const size = Number(picked.size);
  return {
    name: String(picked.name),
    size: Number.isFinite(size) && size > 0 ? size : 0,
    url: String(picked.browser_download_url),
    sha256: digestMatch ? digestMatch[1].toLowerCase() : null
  };
}

function sanitizeVersionTag(ver) {
  return String(ver || 'latest').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32) || 'latest';
}

function resolveTargetPath({ mode, version, portableExePath, tempDir }) {
  const safeVer = sanitizeVersionTag(version);
  if (mode === 'portable' && portableExePath) {
    const dir = path.dirname(portableExePath);
    let candidate = path.join(dir, `WriteStudio-${safeVer}.exe`);
    if (path.resolve(candidate).toLowerCase() === path.resolve(portableExePath).toLowerCase()) {
      candidate = path.join(dir, `WriteStudio-${safeVer}-new.exe`);
    }
    return candidate;
  }
  return path.join(tempDir, `WriteStudio-Setup-${safeVer}.exe`);
}

function createUpdater({
  app,
  shell,
  fetchImpl = fetch,
  spawnImpl = spawn,
  tempDir = os.tmpdir(),
  env = process.env,
  quitDelayMs = 400
}) {
  let lastChecked = null;
  let installing = false;

  function getInfo() {
    const currentVersion = String(app?.getVersion?.() || '0.0.0');
    const portableExePath = String(env?.PORTABLE_EXECUTABLE_FILE || '');
    const mode = detectInstallMode({ isPackaged: Boolean(app?.isPackaged), portableExePath });
    return { currentVersion, mode, repoUrl: RELEASES_PAGE_URL };
  }

  async function checkForUpdates() {
    const { currentVersion, mode } = getInfo();
    const res = await fetchImpl(RELEASES_API_URL, {
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `WriteStudio/${currentVersion}`
      }
    });
    if (res.status === 404) {
      lastChecked = null;
      return {
        ok: true,
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        noReleases: true,
        notes: '',
        releaseUrl: RELEASES_PAGE_URL,
        publishedAt: null,
        asset: null,
        mode
      };
    }
    if (!res.ok) {
      throw new Error(`GitHub API HTTP ${res.status}`);
    }
    const data = await res.json();
    const latestVersion = String(data?.tag_name || '').trim().replace(/^v/i, '');
    if (!parseVersion(latestVersion)) {
      throw new Error('Invalid release version tag');
    }
    const rawUrl = String(data?.html_url || RELEASES_PAGE_URL);
    const releaseUrl = isAllowedDownloadUrl(rawUrl) ? rawUrl : RELEASES_PAGE_URL;
    const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;
    const asset = selectReleaseAsset(data?.assets, mode);

    const result = {
      ok: true,
      currentVersion,
      latestVersion,
      hasUpdate,
      noReleases: false,
      notes: String(data?.body || '').slice(0, 4000),
      releaseUrl,
      publishedAt: data?.published_at || null,
      asset,
      mode
    };
    lastChecked = result;
    return result;
  }

  async function fetchVerifiedStream(startUrl) {
    let url = startUrl;
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      if (!isAllowedDownloadUrl(url)) {
        throw new Error('Blocked untrusted download host or URL');
      }
      const res = await fetchImpl(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(120000),
        headers: { 'User-Agent': `WriteStudio/${getInfo().currentVersion}` }
      });
      if (res.status >= 300 && res.status < 400) {
        const nextLoc = res.headers?.get?.('location');
        if (!nextLoc) throw new Error('Invalid redirect response');
        url = new URL(nextLoc, url).toString();
        continue;
      }
      if (!res.ok) {
        throw new Error(`Download HTTP ${res.status}`);
      }
      if (!res.body) {
        throw new Error('Empty download body');
      }
      return res;
    }
    throw new Error('Too many download redirects');
  }

  async function downloadToFile(url, destPath, asset) {
    const tmpPath = `${destPath}.${crypto.randomUUID()}.tmp`;
    const res = await fetchVerifiedStream(url);
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(tmpPath);
    let totalBytes = 0;
    let firstTwo = null;

    try {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        totalBytes += chunk.length;
        if (totalBytes > MAX_ASSET_BYTES) {
          throw new Error('Update file exceeds size limit');
        }
        if (!firstTwo && chunk.length >= 2) {
          firstTwo = chunk.subarray(0, 2);
        } else if (!firstTwo && totalBytes === 1) {
          firstTwo = Buffer.from(chunk);
        } else if (firstTwo && firstTwo.length === 1 && chunk.length >= 1) {
          firstTwo = Buffer.concat([firstTwo, chunk.subarray(0, 1)]);
        }
        hash.update(chunk);
        await new Promise((resolve, reject) => {
          out.write(chunk, err => (err ? reject(err) : resolve()));
        });
      }
      await new Promise((resolve, reject) => out.end(err => (err ? reject(err) : resolve())));

      if (!firstTwo || firstTwo[0] !== 0x4d || firstTwo[1] !== 0x5a) {
        throw new Error('Downloaded file is not a valid Windows executable');
      }
      if (asset.size > 0 && totalBytes !== asset.size) {
        throw new Error('Downloaded file size mismatch');
      }
      if (asset.sha256) {
        const actual = hash.digest('hex');
        if (actual !== asset.sha256) {
          throw new Error('Update checksum (sha256) verification failed');
        }
      }
      await fsp.rename(tmpPath, destPath);
    } catch (err) {
      out.destroy();
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  async function downloadAndInstall() {
    if (installing) return { ok: false, reason: 'busy' };
    if (!lastChecked || !lastChecked.hasUpdate) {
      return { ok: false, reason: 'no-update' };
    }
    const { mode } = getInfo();
    if (mode === 'dev' || !lastChecked.asset) {
      await shell.openExternal(lastChecked.releaseUrl || RELEASES_PAGE_URL);
      return { ok: true, action: 'opened-browser' };
    }

    installing = true;
    try {
      const portableExePath = String(env?.PORTABLE_EXECUTABLE_FILE || '');
      let destPath = resolveTargetPath({ mode, version: lastChecked.latestVersion, portableExePath, tempDir });
      try {
        await fsp.mkdir(path.dirname(destPath), { recursive: true });
        await downloadToFile(lastChecked.asset.url, destPath, lastChecked.asset);
      } catch (err) {
        // Portable folder may be read-only (e.g. USB write-protected or Program Files): fall back to tempDir.
        if (mode === 'portable' && err && ['EACCES', 'EPERM', 'EROFS'].includes(err.code)) {
          destPath = resolveTargetPath({ mode: 'portable', version: lastChecked.latestVersion, portableExePath: path.join(tempDir, 'WriteStudio.exe'), tempDir });
          await fsp.mkdir(path.dirname(destPath), { recursive: true });
          await downloadToFile(lastChecked.asset.url, destPath, lastChecked.asset);
        } else {
          throw err;
        }
      }

      const child = spawnImpl(destPath, [], { detached: true, stdio: 'ignore' });
      child?.unref?.();
      setTimeout(() => { app?.quit?.(); }, quitDelayMs);
      return {
        ok: true,
        action: mode === 'portable' ? 'launched-portable' : 'launched-installer',
        filePath: destPath
      };
    } finally {
      installing = false;
    }
  }

  async function openReleasesPage() {
    await shell.openExternal(RELEASES_PAGE_URL);
    return true;
  }

  return { getInfo, checkForUpdates, downloadAndInstall, openReleasesPage };
}

module.exports = {
  GITHUB_OWNER,
  GITHUB_REPO,
  RELEASES_API_URL,
  RELEASES_PAGE_URL,
  compareVersions,
  detectInstallMode,
  isAllowedDownloadUrl,
  selectReleaseAsset,
  createUpdater
};
