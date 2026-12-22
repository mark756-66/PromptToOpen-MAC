const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { once } = require('node:events');
const { createAppServer } = require('../server.cjs');
const configPath = path.join(__dirname, '..', 'config', 'providers.json');
async function service(t, options = {}) {
  const server = createAppServer({ configPath, ...options });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const config = await (await fetch(`${url}/api/config`)).json();
  const post = (payload, origin = url, signal) => fetch(`${url}/api/optimize`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal });
  return { url, post, config };
}
test('optimization endpoint rejects foreign origin, changed profile and missing keys without upstream calls', async t => {
  let count = 0;
  const { post, config, url } = await service(t, { environment: {}, fetchImpl: async () => { count++; } });
  const payload = { draft: '测试草稿', profileId: config.activeProfileId };
  assert.equal((await post(payload, 'https://foreign.example')).status, 403);
  assert.equal((await post({ ...payload, profileId: 'missing' })).status, 409);
  assert.equal((await post({ ...payload, draft: '' })).status, 400);
  const missing = await post(payload); assert.equal(missing.status, 400); assert.match((await missing.json()).error, /未检测到/);
  const status = await (await fetch(`${url}/api/status`)).json(); assert.equal(status.keyConfigured, false);
  assert.equal(count, 0);
});
test('optimization endpoint forwards deltas and result but never exposes credentials', async t => {
  const environment = { DEEPSEEK_API_KEY: 'sk-local-mock-key' };
  const { post, config, url } = await service(t, { environment, fetchImpl: async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer sk-local-mock-key');
    assert.ok(url.endsWith('/responses'));
    return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '真实调用路径的模拟结果' }] }] });
  } });
  const response = await post({ draft: '测试', profileId: config.activeProfileId });
  assert.equal(response.status, 200);
  const text = await response.text(); const events = text.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.map(event => event.type), ['start', 'delta', 'done']);
  assert.equal(events[2].text, '真实调用路径的模拟结果');
  assert.ok(!text.includes('sk-local-mock-key'));
  const status = await (await fetch(`${url}/api/status`)).json(); assert.equal(status.keyConfigured, true);
  assert.ok(!JSON.stringify(status).includes('sk-local-mock-key'));
});
test('client cancellation aborts provider request and blocks concurrent optimization', async t => {
  let resolveStarted; const started = new Promise(resolve => { resolveStarted = resolve; });
  let resolveAborted; const aborted = new Promise(resolve => { resolveAborted = resolve; });
  const { post, config } = await service(t, { environment: { DEEPSEEK_API_KEY: 'mock-key' }, fetchImpl: async (url, { signal }) => {
    resolveStarted();
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => { resolveAborted(); reject(Error('cancelled')); }, { once: true }));
  } });
  const controller = new AbortController();
  const payload = { draft: '测试', profileId: config.activeProfileId };
  const first = await post(payload, undefined, controller.signal);
  await started;
  assert.equal((await post(payload)).status, 409);
  controller.abort();
  await Promise.race([aborted, new Promise((_, reject) => setTimeout(() => reject(Error('upstream was not cancelled')), 1000))]);
  await first.body.cancel().catch(() => {});
});
