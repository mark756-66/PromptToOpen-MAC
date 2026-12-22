// Requires node server.cjs on 127.0.0.1:4173. These tests never change config.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const base = 'http://127.0.0.1:4173';

test('local configuration service blocks foreign writes, plaintext keys and stale updates', async () => {
  const diskPath = path.join(__dirname, '..', 'config', 'providers.json');
  const before = await fs.readFile(diskPath, 'utf8');
  const response = await fetch(`${base}/api/config`);
  assert.equal(response.status, 200);
  const config = await response.json();
  const put = (origin, payload) => fetch(`${base}/api/config`, { method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  assert.equal((await put('https://foreign.example', { config, previous: config })).status, 403);
  const badConfig = structuredClone(config);
  badConfig.profiles[0].apiKey = 'fake-test-key';
  assert.equal((await put(base, { config: badConfig, previous: config })).status, 400);
  const staleConfig = structuredClone(config);
  staleConfig.profiles[0].name += ' stale';
  assert.equal((await put(base, { config, previous: staleConfig })).status, 409);
  assert.equal(await fs.readFile(diskPath, 'utf8'), before);
});

test('static service exposes only UI assets, never private config or Codex files', async () => {
  for (const resource of ['/config/providers.json', '/config/codex-home/config.toml', '/.codex/auth.json', '/server.cjs']) {
    assert.equal((await fetch(`${base}${resource}`)).status, 404);
  }
  assert.equal((await fetch(`${base}/config-ui.js`)).status, 200);
});
