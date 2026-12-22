const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeConfig, normalizeProfile, newProfile } = require('../profiles.js');

test('normalizes base URLs while preserving compatible version paths', () => {
  const profile = newProfile();
  profile.baseUrl = 'https://api.example.com/v1/';
  assert.equal(normalizeProfile(profile).baseUrl, 'https://api.example.com/v1');
  profile.baseUrl = 'http://127.0.0.1:11434/v1';
  assert.equal(normalizeProfile(profile).baseUrl, profile.baseUrl);
  profile.baseUrl = 'http://api.example.com';
  assert.throws(() => normalizeProfile(profile), /HTTPS/);
});
test('rejects embedded credentials, complete endpoints and plaintext key fields', () => {
  for (const baseUrl of ['https://user:secret@example.com', 'https://example.com?key=secret', 'https://example.com/responses', 'https://example.com/chat/completions']) {
    assert.throws(() => normalizeProfile({ ...newProfile(), baseUrl }));
  }
  assert.throws(() => normalizeProfile({ ...newProfile(), apiKey: 'fake-test-key' }), /不支持/);
  const profile = newProfile();
  profile.credential.envVar = 'sk-fake-test-key';
  assert.throws(() => normalizeProfile(profile), /变量名称/);
});
test('keeps Codex directory strictly isolated within the project', () => {
  const profile = newProfile('codex');
  assert.equal(normalizeProfile(profile).isolatedHome, 'config/codex-home');
  for (const isolatedHome of ['../.codex', 'C:/Users/example-user/.codex', 'config/codex-home/../..']) {
    assert.throws(() => normalizeProfile({ ...profile, isolatedHome }), /目录/);
  }
});
test('checks active profile, unique IDs, bounds and option types', () => {
  const profile = newProfile();
  const config = { schemaVersion: 1, activeProfileId: profile.id, profiles: [profile] };
  assert.equal(normalizeConfig(config).profiles.length, 1);
  assert.throws(() => normalizeConfig({ ...config, activeProfileId: 'missing' }), /不存在/);
  assert.throws(() => normalizeConfig({ ...config, profiles: [profile, profile] }), /重复/);
  for (const options of [{ timeoutSeconds: -1 }, { timeoutSeconds: 12.5 }, { maxOutputTokens: 100000 }, { stream: 'true' }]) {
    assert.throws(() => normalizeProfile({ ...profile, options }));
  }
});
