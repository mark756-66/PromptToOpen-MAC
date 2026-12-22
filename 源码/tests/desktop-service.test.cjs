const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server.cjs');
const { requireKey } = require('../optimization.cjs');

test('desktop bridge requires its private token, updates runtime key and never returns secrets', async t => {
  const environment = {};
  const server = createAppServer({ environment, desktopToken: 'fake-private-token' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const config = await (await fetch(`${base}/api/config`)).json();
  const profile = config.profiles.find(p => p.id === config.activeProfileId);
  const setKey = (key, token = 'fake-private-token', id = profile.id) => fetch(`${base}/api/desktop/key`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileId: id, key }),
  });
  assert.equal((await setKey('fake-test-key', 'wrong-token')).status, 403);
  assert.equal((await setKey('fake-test-key', '', 'unknown')).status, 403);
  assert.equal((await setKey('fake-test-key', 'fake-private-token', 'unknown')).status, 400);
  assert.equal((await setKey('fake-test-key\n')).status, 400);
  const response = await setKey('fake-test-key');
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.ok(!body.includes('fake-test-key'));
  assert.equal(requireKey(profile, environment), 'fake-test-key');
  assert.equal((await (await fetch(`${base}/api/status`)).json()).keyConfigured, true);
  assert.ok(!(await (await fetch(`${base}/api/config`)).text()).includes('fake-test-key'));
  assert.equal((await fetch(`${base}/config/credentials.dpapi`)).status, 404);
  assert.equal((await setKey('')).status, 200);
  assert.equal((await (await fetch(`${base}/api/status`)).json()).keyConfigured, false);
});

test('web-only service never enables the desktop key endpoint', async t => {
  const server = createAppServer({ environment: {} });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/desktop/key`, { method: 'POST' });
  assert.equal(response.status, 405);
});
