// src/main/sync.js
// Extensible Cloud & Self-Hosted Sync providers (Google Drive, WebDAV, S3-compatible with SigV4).

const crypto = require('node:crypto');

function assertSafeEndpoint(rawUrl) {
  const parsed = new URL(String(rawUrl || ''));
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
    throw new Error('Sync-URL muss https:// nutzen (oder http://localhost).');
  }
  return parsed;
}

function assertSafeRemotePath(rawPath, fallback) {
  const cleaned = String(rawPath || fallback).replace(/\\/g, '/').replace(/^\/+/, '');
  if (cleaned.split('/').some(seg => seg === '..' || seg === '.')) {
    throw new Error('Ungültiger Sync-Dateipfad.');
  }
  return cleaned || fallback;
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function buildS3Headers({ method, url, region, accessKey, secretKey, body = '', contentType = '' }) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);
  const canonicalUri = url.pathname || '/';
  const canonicalQuery = [...url.searchParams.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const hdrs = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate
  };
  if (contentType) hdrs['content-type'] = contentType;
  const sortedKeys = Object.keys(hdrs).sort();
  const canonicalHeaders = sortedKeys.map(k => `${k}:${hdrs[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    ...hdrs,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  };
}

function createSyncManager(secretsStore) {
  async function runWebdav(method, config, body = null) {
    const base = assertSafeEndpoint(config.webdavUrl);
    const remotePath = assertSafeRemotePath(config.webdavPath, 'writestudio-backup.json');
    const targetUrl = new URL(remotePath, base.toString().endsWith('/') ? base : `${base}/`);
    const secret = await secretsStore.getKey('sync:webdav');
    if (!config.webdavUser || !secret) throw new Error('WebDAV Benutzer oder App-Passwort fehlt.');
    const auth = Buffer.from(`${config.webdavUser}:${secret}`).toString('base64');
    const res = await fetch(targetUrl, {
      method,
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: `Basic ${auth}`,
        ...(method === 'PUT' ? { 'Content-Type': 'application/json' } : {})
      },
      body: method === 'PUT' ? body : undefined
    });
    return res;
  }

  async function runS3(method, config, body = '') {
    const base = assertSafeEndpoint(config.s3Endpoint);
    const bucket = String(config.s3Bucket || '').trim();
    if (!/^[a-z0-9][a-z0-9.-]{1,62}$/i.test(bucket)) throw new Error('Ungültiger S3 Bucket-Name.');
    const key = assertSafeRemotePath(config.s3ObjectKey, 'writestudio-backup.json');
    if (!config.s3AccessKey) throw new Error('S3 Access Key fehlt.');
    const secretKey = await secretsStore.getKey('sync:s3');
    if (!secretKey) throw new Error('S3 Secret Key fehlt.');
    const url = new URL(`${bucket}/${key}`, base.toString().endsWith('/') ? base : `${base}/`);
    if (method === 'HEAD') url.pathname = `/${bucket}`;
    const headers = buildS3Headers({
      method,
      url,
      region: config.s3Region || 'auto',
      accessKey: config.s3AccessKey,
      secretKey,
      body,
      contentType: method === 'PUT' ? 'application/json' : ''
    });
    return fetch(url, { method, headers, signal: AbortSignal.timeout(20000), body: method === 'PUT' ? body : undefined });
  }

  async function testConnection(provider, config = {}) {
    if (provider === 'webdav') {
      const res = await runWebdav('HEAD', config);
      if (res.status === 401 || res.status === 403) throw new Error(`Auth fehlgeschlagen (${res.status})`);
      if (res.status >= 500) throw new Error(`Serverfehler (${res.status})`);
      return { ok: true, status: res.status };
    }
    if (provider === 's3') {
      const res = await runS3('HEAD', config);
      if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
      return { ok: true, status: res.status };
    }
    if (provider === 'gdrive') {
      const token = await secretsStore.getKey('sync:gdrive');
      if (!token) throw new Error('Google Drive OAuth-Token fehlt.');
      const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
        signal: AbortSignal.timeout(20000),
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error(`Google Drive HTTP ${res.status}`);
      const info = await res.json();
      return { ok: true, user: info.user?.emailAddress || 'Verbunden' };
    }
    throw new Error('Kein Sync-Provider gewählt.');
  }

  async function pushSnapshot(provider, config = {}, payloadJson) {
    if (provider === 'webdav') {
      const res = await runWebdav('PUT', config, payloadJson);
      if (!res.ok) throw new Error(`WebDAV Upload HTTP ${res.status}`);
      return { ok: true, syncedAt: Date.now() };
    }
    if (provider === 's3') {
      const res = await runS3('PUT', config, payloadJson);
      if (!res.ok) throw new Error(`S3 Upload HTTP ${res.status}`);
      return { ok: true, syncedAt: Date.now() };
    }
    if (provider === 'gdrive') {
      const token = await secretsStore.getKey('sync:gdrive');
      if (!token) throw new Error('Google Drive OAuth-Token fehlt.');
      const meta = {
        name: 'writestudio-backup.json',
        mimeType: 'application/json',
        ...(config.gdriveFolderId ? { parents: [config.gdriveFolderId] } : {})
      };
      const boundary = `ws_${crypto.randomBytes(8).toString('hex')}`;
      const body = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify(meta),
        `--${boundary}`,
        'Content-Type: application/json',
        '',
        payloadJson,
        `--${boundary}--`
      ].join('\r\n');
      const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
        method: 'POST',
        signal: AbortSignal.timeout(20000),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`
        },
        body
      });
      if (!res.ok) throw new Error(`Google Drive Upload HTTP ${res.status}`);
      return { ok: true, syncedAt: Date.now() };
    }
    throw new Error('Kein Sync-Provider gewählt.');
  }

  return { testConnection, pushSnapshot };
}

module.exports = { createSyncManager, buildS3Headers, assertSafeEndpoint };
