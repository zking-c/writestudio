const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createSecretsStore } = require('../src/main/secrets');

test('secrets store encrypts keys and never exposes raw values in status', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-secrets-'));
  try {
    const fakeSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(s, 'utf8').map(b => b ^ 0x5a),
      decryptString: (b) => Buffer.from(b.map(x => x ^ 0x5a)).toString('utf8')
    };
    const store = createSecretsStore(dir, fakeSafeStorage);
    const status = await store.setKey('openai', 'sk-demo-123');
    assert.equal(status.openai, true);
    assert.equal(status.claude, false);
    assert.equal(status.encryptionAvailable, true);
    assert.equal(await store.getKey('openai'), 'sk-demo-123');

    const rawFile = await fs.readFile(path.join(dir, 'secrets.bin'), 'utf8');
    assert.equal(rawFile.includes('sk-demo-123'), false);

    const cleared = await store.setKey('openai', '');
    assert.equal(cleared.openai, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('secrets store refuses plaintext fallback when encryption is unavailable', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-secrets-noenc-'));
  try {
    const store = createSecretsStore(dir, { isEncryptionAvailable: () => false });
    await assert.rejects(() => store.setKey('gemini', 'secret'), /Verschlüsselung/i);
    assert.equal((await store.getStatus()).encryptionAvailable, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
