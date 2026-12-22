const test = require('node:test');
const assert = require('node:assert/strict');
const { isLikelyFreeModel } = require('../src/main/ai');
const { assertSafeEndpoint, buildS3Headers } = require('../src/main/sync');

test('isLikelyFreeModel detects free-tier providers and models', () => {
  assert.equal(isLikelyFreeModel('openrouter', 'openrouter/free'), true);
  assert.equal(isLikelyFreeModel('openrouter', 'google/gemma-4-27b-it:free'), true);
  assert.equal(isLikelyFreeModel('openrouter', 'openai/gpt-5'), false);
  assert.equal(isLikelyFreeModel('gemini', 'gemini-3.8-flash'), true);
  assert.equal(isLikelyFreeModel('ollama', 'qwen3'), true);
});

test('assertSafeEndpoint enforces https except localhost/127.0.0.1', () => {
  assert.equal(assertSafeEndpoint('https://cloud.example.com').protocol, 'https:');
  assert.equal(assertSafeEndpoint('http://127.0.0.1:9000').hostname, '127.0.0.1');
  assert.throws(() => assertSafeEndpoint('http://remote.example.com'), /https/i);
});

test('buildS3Headers generates valid AWS4-HMAC-SHA256 authorization header', () => {
  const headers = buildS3Headers({
    method: 'PUT',
    url: new URL('https://example.r2.cloudflarestorage.com/bucket/backup.json'),
    region: 'auto',
    accessKey: 'AKIAEXAMPLE',
    secretKey: 'SECRETEXAMPLE',
    body: '{}',
    contentType: 'application/json'
  });
  assert.match(headers.Authorization, /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/.+\/auto\/s3\/aws4_request/);
  assert.ok(headers['x-amz-content-sha256']);
  assert.ok(headers['x-amz-date']);
});

test('normalizeDocument keeps valid text font and drops invalid values', async () => {
  const { normalizeDocument } = await import('../src/shared/schema.mjs');
  const good = normalizeDocument({ id: 't1', type: 'text', data: { html: '<p>Hi</p>', font: 'georgia' } });
  const bad = normalizeDocument({ id: 't2', type: 'text', data: { html: '<p>Hi</p>', font: 'evil;url(x)' } });
  assert.equal(good.data.font, 'georgia');
  assert.equal(bad.data.font, null);
});
