// tests/updater.test.js
// Unit tests for zero-dependency GitHub Releases updater (semver, asset selection, redirect/digest checks).

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  compareVersions,
  detectInstallMode,
  isAllowedDownloadUrl,
  selectReleaseAsset,
  createUpdater
} = require('../src/main/updater');

test('compareVersions handles leading v and numeric semver segments', () => {
  assert.equal(compareVersions('1.0.1', '1.0.0'), 1);
  assert.equal(compareVersions('v1.0.0', '1.0.1'), -1);
  assert.equal(compareVersions('v1.2.0', '1.2.0'), 0);
  assert.equal(compareVersions('1.10.0', '1.2.9'), 1);
  assert.equal(compareVersions('2.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.0.0-beta.1', '1.0.0'), -1);
});

test('detectInstallMode distinguishes portable, installer, and dev runs', () => {
  assert.equal(detectInstallMode({ isPackaged: false, portableExePath: '' }), 'dev');
  assert.equal(detectInstallMode({ isPackaged: true, portableExePath: 'C:\\Apps\\WriteStudio.exe' }), 'portable');
  assert.equal(detectInstallMode({ isPackaged: true, portableExePath: '' }), 'installer');
});

test('isAllowedDownloadUrl allows only GitHub HTTPS release hosts without credentials', () => {
  assert.equal(isAllowedDownloadUrl('https://github.com/zking-c/writestudio/releases/download/v1.0.1/WriteStudio-1.0.1.exe'), true);
  assert.equal(isAllowedDownloadUrl('https://objects.githubusercontent.com/some/path'), true);
  assert.equal(isAllowedDownloadUrl('https://release-assets.githubusercontent.com/some/path'), true);
  assert.equal(isAllowedDownloadUrl('http://github.com/zking-c/writestudio/releases/download/v1.0.1/a.exe'), false);
  assert.equal(isAllowedDownloadUrl('https://evil.example/WriteStudio.exe'), false);
  assert.equal(isAllowedDownloadUrl('https://user:pass@github.com/a.exe'), false);
});

test('selectReleaseAsset picks portable vs setup exe and validates digest', () => {
  const digestHex = 'a'.repeat(64);
  const assets = [
    {
      name: 'WriteStudio-Setup-1.0.1.exe',
      size: 123,
      digest: `sha256:${digestHex}`,
      browser_download_url: 'https://github.com/zking-c/writestudio/releases/download/v1.0.1/WriteStudio-Setup-1.0.1.exe'
    },
    {
      name: 'WriteStudio-1.0.1.exe',
      size: 120,
      browser_download_url: 'https://github.com/zking-c/writestudio/releases/download/v1.0.1/WriteStudio-1.0.1.exe'
    },
    {
      name: 'WriteStudio-Bad.exe',
      size: 99,
      browser_download_url: 'https://evil.example/WriteStudio-Bad.exe'
    }
  ];

  const setup = selectReleaseAsset(assets, 'installer');
  assert.equal(setup.name, 'WriteStudio-Setup-1.0.1.exe');
  assert.equal(setup.sha256, digestHex);

  const portable = selectReleaseAsset(assets, 'portable');
  assert.equal(portable.name, 'WriteStudio-1.0.1.exe');
  assert.equal(portable.sha256, null);

  assert.equal(selectReleaseAsset([assets[2]], 'portable'), null);
});

test('createUpdater checks GitHub releases, verifies PE + sha256, downloads, spawns, and quits', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-updater-test-'));
  const fakeExeBytes = Buffer.from('MZfake-portable-binary-payload');
  const sha256 = crypto.createHash('sha256').update(fakeExeBytes).digest('hex');
  const spawned = [];
  let quitCalled = false;

  const fetchImpl = async (url) => {
    if (String(url).includes('api.github.com')) {
      return new Response(JSON.stringify({
        tag_name: 'v1.0.1',
        body: 'Fix deleted docs reappearing',
        html_url: 'https://github.com/zking-c/writestudio/releases/tag/v1.0.1',
        published_at: '2026-12-23T12:00:00Z',
        assets: [
          {
            name: 'WriteStudio-1.0.1.exe',
            size: fakeExeBytes.length,
            digest: `sha256:${sha256}`,
            browser_download_url: 'https://github.com/zking-c/writestudio/releases/download/v1.0.1/WriteStudio-1.0.1.exe'
          }
        ]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(fakeExeBytes, { status: 200 });
  };

  try {
    const updater = createUpdater({
      app: { isPackaged: true, getVersion: () => '1.0.0', quit: () => { quitCalled = true; } },
      shell: { openExternal: async () => true },
      fetchImpl,
      spawnImpl: (file, args, opts) => {
        spawned.push({ file, args, opts });
        return { unref() {} };
      },
      tempDir: tmpDir,
      env: { PORTABLE_EXECUTABLE_FILE: path.join(tmpDir, 'WriteStudio-1.0.0.exe') },
      quitDelayMs: 5
    });

    const check = await updater.checkForUpdates();
    assert.equal(check.ok, true);
    assert.equal(check.hasUpdate, true);
    assert.equal(check.latestVersion, '1.0.1');
    assert.equal(check.mode, 'portable');
    assert.equal(check.asset.name, 'WriteStudio-1.0.1.exe');

    const res = await updater.downloadAndInstall();
    assert.equal(res.ok, true);
    assert.equal(res.action, 'launched-portable');
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].file, path.join(tmpDir, 'WriteStudio-1.0.1.exe'));
    const written = await fs.readFile(spawned[0].file);
    assert.deepEqual(written, fakeExeBytes);

    await new Promise(r => setTimeout(r, 25));
    assert.equal(quitCalled, true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('createUpdater rejects untrusted redirects and bad sha256 digests', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-updater-sec-'));
  const fakeExe = Buffer.from('MZpayload');
  try {
    const updater = createUpdater({
      app: { isPackaged: true, getVersion: () => '1.0.0', quit: () => {} },
      shell: { openExternal: async () => true },
      fetchImpl: async (url) => {
        if (String(url).includes('api.github.com')) {
          return new Response(JSON.stringify({
            tag_name: 'v1.0.2',
            html_url: 'https://github.com/zking-c/writestudio/releases/tag/v1.0.2',
            assets: [{
              name: 'WriteStudio-Setup-1.0.2.exe',
              size: fakeExe.length,
              digest: `sha256:${'0'.repeat(64)}`,
              browser_download_url: 'https://github.com/zking-c/writestudio/releases/download/v1.0.2/WriteStudio-Setup-1.0.2.exe'
            }]
          }), { status: 200 });
        }
        return new Response(null, { status: 302, headers: { location: 'https://evil.example/drop.exe' } });
      },
      spawnImpl: () => { throw new Error('must not spawn'); },
      tempDir: tmpDir,
      env: {}
    });
    await updater.checkForUpdates();
    await assert.rejects(() => updater.downloadAndInstall(), /host|url|redirect/i);

    const updaterBadHash = createUpdater({
      app: { isPackaged: true, getVersion: () => '1.0.0', quit: () => {} },
      shell: { openExternal: async () => true },
      fetchImpl: async (url) => {
        if (String(url).includes('api.github.com')) {
          return new Response(JSON.stringify({
            tag_name: 'v1.0.2',
            html_url: 'https://github.com/zking-c/writestudio/releases/tag/v1.0.2',
            assets: [{
              name: 'WriteStudio-Setup-1.0.2.exe',
              size: fakeExe.length,
              digest: `sha256:${'0'.repeat(64)}`,
              browser_download_url: 'https://github.com/zking-c/writestudio/releases/download/v1.0.2/WriteStudio-Setup-1.0.2.exe'
            }]
          }), { status: 200 });
        }
        return new Response(fakeExe, { status: 200 });
      },
      spawnImpl: () => { throw new Error('must not spawn'); },
      tempDir: tmpDir,
      env: {}
    });
    await updaterBadHash.checkForUpdates();
    await assert.rejects(() => updaterBadHash.downloadAndInstall(), /checksum|sha256|hash/i);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('createUpdater handles 404 (no releases yet) gracefully', async () => {
  const updater = createUpdater({
    app: { isPackaged: false, getVersion: () => '1.0.1', quit: () => {} },
    shell: { openExternal: async () => true },
    fetchImpl: async () => new Response('Not Found', { status: 404 }),
    env: {}
  });
  const res = await updater.checkForUpdates();
  assert.equal(res.ok, true);
  assert.equal(res.hasUpdate, false);
  assert.equal(res.noReleases, true);
  assert.equal(res.currentVersion, '1.0.1');
});
