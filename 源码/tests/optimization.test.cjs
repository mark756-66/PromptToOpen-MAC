const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { newProfile } = require('../profiles.js');
const { buildRequest, runOptimization } = require('../optimization.cjs');
const environment = { DEEPSEEK_API_KEY: 'sk-mock-local-test-only' };
const output = text => ({ status: 'completed', output: [{ type: 'reasoning', content: [{ type: 'reasoning_text', text: 'private reasoning' }] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] });
const sse = events => events.map(event => `data: ${JSON.stringify(event)}\r\n\r\n`).join('');
function streamResponse(text) {
  const bytes = new TextEncoder().encode(text);
  // Deliberately split UTF-8, SSE delimiters, CRLF and JSON across chunks.
  return new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += 5) controller.enqueue(bytes.slice(i, i + 5)); controller.close(); } }), { headers: { 'Content-Type': 'text/event-stream' } });
}

test('maps thinking controls correctly for both protocols and versioned base URLs', () => {
  const profile = newProfile();
  const response = buildRequest(profile, '草稿');
  assert.equal(response.url, 'https://api.deepseek.com/responses');
  assert.deepEqual(response.payload.reasoning, { effort: 'none' });
  assert.equal(response.payload.store, false);
  assert.equal(response.payload.thinking, undefined);
  profile.options.thinking = 'enabled'; profile.options.reasoningEffort = 'high';
  assert.equal(buildRequest(profile, '草稿').payload.reasoning.effort, 'high');
  profile.protocol = 'chat_completions'; profile.baseUrl = 'https://api.example.com/v1';
  const chat = buildRequest(profile, '草稿');
  assert.equal(chat.url, 'https://api.example.com/v1/chat/completions');
  assert.deepEqual(chat.payload.thinking, { type: 'enabled' });
  assert.equal(chat.payload.reasoning_effort, 'high');
  assert.equal(chat.payload.max_tokens, 2048);
});
test('real HTTP transport passes server-only Bearer auth and extracts nonstream Responses text', async t => {
  let received;
  const mock = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    received = { url: req.url, auth: req.headers.authorization, payload: JSON.parse(Buffer.concat(chunks).toString()) };
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(output('优化后的中文文本')));
  });
  mock.listen(0, '127.0.0.1'); await once(mock, 'listening');
  t.after(() => { mock.closeAllConnections(); mock.close(); });
  const profile = newProfile(); profile.baseUrl = `http://127.0.0.1:${mock.address().port}/v1`; profile.options.stream = false;
  const result = await runOptimization(profile, '请优化这段话', { environment });
  assert.equal(received.url, '/v1/responses');
  assert.equal(received.auth, `Bearer ${environment.DEEPSEEK_API_KEY}`);
  assert.ok(received.payload.input.includes('请优化这段话'));
  assert.equal(result.text, '优化后的中文文本');
  assert.ok(!JSON.stringify(result).includes('private reasoning'));
  assert.ok(!JSON.stringify(result).includes(environment.DEEPSEEK_API_KEY));
});
test('streams Responses across byte boundaries and ignores reasoning events', async () => {
  const deltas = [];
  const events = [ { type: 'response.reasoning_text.delta', delta: 'private reasoning' }, { type: 'response.output_text.delta', delta: '请明确' }, { type: 'response.output_text.delta', delta: '目标。' }, { type: 'response.completed', response: output('请明确目标。') } ];
  const result = await runOptimization(newProfile(), '输入', { environment, onDelta: text => deltas.push(text), fetchImpl: async () => streamResponse(sse(events)) });
  assert.equal(result.text, '请明确目标。'); assert.deepEqual(deltas, ['请明确', '目标。']);
});
test('streams Chat Completions and reads nonstream content without reasoning', async () => {
  const profile = newProfile(); profile.protocol = 'chat_completions';
  const stream = sse([{ choices: [{ index: 0, delta: { reasoning_content: 'private reasoning' }, finish_reason: null }] }, { choices: [{ index: 0, delta: { content: '结果' }, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }]) + 'data: [DONE]\n\n';
  assert.equal((await runOptimization(profile, '输入', { environment, fetchImpl: async () => streamResponse(stream) })).text, '结果');
  profile.options.stream = false;
  assert.equal((await runOptimization(profile, '输入', { environment, fetchImpl: async () => Response.json({ choices: [{ message: { content: '完整结果', reasoning_content: 'private' }, finish_reason: 'stop' }] }) })).text, '完整结果');
});
test('missing keys, empty drafts and unsupported Codex never send a request', async () => {
  let count = 0; const fetchImpl = async () => { count++; throw Error('unexpected'); };
  await assert.rejects(runOptimization(newProfile(), 'input', { environment: {}, fetchImpl }), { code: 'MISSING_KEY' });
  await assert.rejects(runOptimization(newProfile(), ' ', { environment, fetchImpl }), { code: 'EMPTY_DRAFT' });
  await assert.rejects(runOptimization(newProfile(), 'x'.repeat(20001), { environment, fetchImpl }), { code: 'DRAFT_TOO_LONG' });
  await assert.rejects(runOptimization(newProfile('codex'), 'input', { environment, fetchImpl }), { code: 'UNSUPPORTED_PROVIDER' });
  assert.equal(count, 0);
});
test('upstream errors never echo server keys, provider body or network exception details', async () => {
  for (const status of [400, 401, 402, 403, 404, 429, 500]) {
    await assert.rejects(runOptimization(newProfile(), 'input', { environment, fetchImpl: async () => new Response(environment.DEEPSEEK_API_KEY, { status }) }), error => error.code === `UPSTREAM_${status}` && !error.message.includes('sk-'));
  }
  await assert.rejects(runOptimization(newProfile(), 'input', { environment, fetchImpl: async () => { throw Error(environment.DEEPSEEK_API_KEY); } }), error => error.code === 'NETWORK_ERROR' && !error.message.includes('sk-'));
});
test('incomplete, empty, malformed and abruptly closed responses cannot succeed', async () => {
  const run = fetchImpl => runOptimization(newProfile(), 'input', { environment, fetchImpl });
  await assert.rejects(run(async () => Response.json({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } })), { code: 'INCOMPLETE' });
  await assert.rejects(run(async () => Response.json(output(''))), { code: 'EMPTY_OUTPUT' });
  await assert.rejects(run(async () => new Response('not-json')), /格式无效/);
  await assert.rejects(run(async () => streamResponse(sse([{ type: 'response.output_text.delta', delta: 'partial' }]))), { code: 'STREAM_INTERRUPTED' });
  await assert.rejects(run(async () => streamResponse(sse([{ type: 'response.failed', error: { message: environment.DEEPSEEK_API_KEY } }]))), error => !error.message.includes('sk-'));
});
test('timeouts and user cancellation abort upstream fetch', async () => {
  const waiting = async (url, { signal }) => new Promise((resolve, reject) => {
    if (signal.aborted) reject(new Error('aborted'));
    else signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
  await assert.rejects(runOptimization(newProfile(), 'input', { environment, fetchImpl: waiting, timeoutMs: 15 }), { code: 'TIMEOUT' });
  const controller = new AbortController();
  const request = runOptimization(newProfile(), 'input', { environment, fetchImpl: waiting, signal: controller.signal });
  controller.abort();
  await assert.rejects(request, { code: 'CANCELLED' });
});
