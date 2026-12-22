// Project-local configuration and API gateway; never reads ~/.codex.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { timingSafeEqual } = require('node:crypto');
const { normalizeConfig } = require('./profiles.js');
const { runOptimization, requireKey, validateDraft, ApiError } = require('./optimization.cjs');
const root = __dirname;
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/profiles.js', ['profiles.js', 'text/javascript; charset=utf-8']],
  ['/config-ui.js', ['config-ui.js', 'text/javascript; charset=utf-8']],
  ['/desktop.js', ['desktop.js', 'text/javascript; charset=utf-8']],
]);
function send(res, status, value) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
}
function createAppServer({ configPath = path.join(root, 'config', 'providers.json'), environment = process.env, fetchImpl = fetch, desktopToken = null } = {}) {
let writeQueue = Promise.resolve();
let optimizing = false;
async function readConfig() {
  return normalizeConfig(JSON.parse(await fs.readFile(configPath, 'utf8')));
}
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 128 * 1024) throw new ApiError('请求内容过大。', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new ApiError('请求必须为有效的 JSON。', 400); }
}
async function saveConfig(config, expected) {
  const operation = writeQueue.then(async () => {
    const previous = await readConfig();
    // Optimistic concurrency avoids overwriting changes from another tab.
    if (JSON.stringify(previous) !== JSON.stringify(normalizeConfig(expected))) {
      const error = new Error('配置已在其他窗口修改，请刷新后重新编辑'); error.status = 409; throw error;
    }
    const temporary = `${configPath}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    await fs.rename(temporary, configPath);
    return config;
  });
  writeQueue = operation.catch(() => {});
  return operation;
}
const server = http.createServer(async (req, res) => {
  const boundPort = server.address()?.port;
  if (![ `127.0.0.1:${boundPort}`, `localhost:${boundPort}` ].includes(req.headers.host)) return send(res, 403, { error: '仅允许本机访问' });
  const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
  const allowedWrite = req.headers.origin === `http://${req.headers.host}` && (req.headers['content-type'] || '').startsWith('application/json');
  try {
    if (pathname === '/api/desktop/key' && desktopToken) {
      const supplied = Buffer.from(req.headers.authorization || '');
      const expected = Buffer.from(`Bearer ${desktopToken}`);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return send(res, 403, { error: '仅允许桌面应用设置密钥' });
      if (req.method !== 'POST') return send(res, 405, { error: '不支持的操作' });
      if (optimizing) return send(res, 409, { error: '请等待优化结束后再更换密钥。' });
      const payload = await body(req);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(key => !['profileId', 'key'].includes(key))) throw new ApiError('密钥设置格式无效。', 400);
      const config = await readConfig();
      const profile = config.profiles.find(item => item.id === payload.profileId);
      if (!profile?.credential) throw new ApiError('请选择已保存的 API 档案。', 400);
      if (typeof payload.key !== 'string' || payload.key.length > 4096 || /[\x00-\x1f]/.test(payload.key)) throw new ApiError('密钥格式无效。', 400);
      const key = payload.key.trim();
      if (key) environment[profile.credential.envVar] = key;
      else delete environment[profile.credential.envVar];
      return send(res, 200, { envVar: profile.credential.envVar, keyConfigured: Boolean(key) });
    }
    if (pathname === '/api/status' && req.method === 'GET') {
      const config = await readConfig();
      const profile = config.profiles.find(item => item.id === config.activeProfileId);
      const supported = profile.type !== 'codex';
      return send(res, 200, { profileId: profile.id, supported, keyConfigured: supported && Boolean(environment[profile.credential.envVar]?.trim()) });
    }
    if (pathname === '/api/optimize') {
      if (req.method !== 'POST') return send(res, 405, { error: '不支持的操作' });
      if (!allowedWrite) return send(res, 403, { error: '优化请求必须来自本地应用' });
      if (optimizing) return send(res, 409, { error: '已有优化正在进行，请等待完成或先取消。' });
      const payload = await body(req);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(key => !['draft', 'profileId'].includes(key))) throw new ApiError('优化请求格式无效。', 400);
      const draft = validateDraft(payload.draft);
      const config = await readConfig();
      if (payload.profileId !== config.activeProfileId) throw new ApiError('当前档案已变更，请刷新页面后重新优化。', 409);
      const profile = config.profiles.find(item => item.id === config.activeProfileId);
      if (desktopToken && !environment[profile.credential?.envVar]?.trim() && profile.type !== 'codex') throw new ApiError('请在「设置 → 模型与 API」输入密钥并保存。', 400, 'MISSING_KEY');
      requireKey(profile, environment);
      if (optimizing) return send(res, 409, { error: '已有优化正在进行，请等待完成或先取消。' });
      optimizing = true;
      const controller = new AbortController();
      const disconnected = () => { if (!res.writableEnded) controller.abort(); };
      res.on('close', disconnected);
      req.on('aborted', disconnected);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      const emit = value => { if (!res.destroyed && !res.writableEnded) res.write(`${JSON.stringify(value)}\n`); };
      emit({ type: 'start', profileId: profile.id, profileName: profile.name, model: profile.model });
      try {
        const result = await runOptimization(profile, draft, { signal: controller.signal, environment, fetchImpl, onDelta: text => emit({ type: 'delta', text }) });
        emit({ type: 'done', ...result });
      } catch (error) { emit({ type: 'error', error: error instanceof ApiError ? error.message : '优化失败，请检查 API 配置。' }); }
      finally {
        optimizing = false;
        res.off('close', disconnected); req.off('aborted', disconnected);
        if (!res.destroyed) res.end();
      }
      return;
    }
    if (pathname === '/api/config') {
      if (req.method === 'GET') return send(res, 200, await readConfig());
      if (req.method === 'PUT') {
        if (!allowedWrite) return send(res, 403, { error: '配置写入必须来自本地应用' });
        const payload = await body(req);
        const config = normalizeConfig(payload.config);
        return send(res, 200, await saveConfig(config, payload.previous));
      }
      return send(res, 405, { error: '不支持的操作' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: '不支持的操作' });
    if (pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    const asset = assets.get(pathname);
    if (!asset) return send(res, 404, { error: '文件不存在' });
    const contents = await fs.readFile(path.join(root, asset[0]));
    res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
    res.end(req.method === 'HEAD' ? undefined : contents);
  } catch (error) {
    // No request body, environment variables or secrets are logged.
    const status = error.status || (pathname === '/api/config' && req.method === 'PUT' ? 400 : 500);
    send(res, status, { error: status === 500 ? '无法读取项目配置，请检查 config/providers.json' : error.message });
  }
});
return server;
}
if (require.main === module) {
  const server = createAppServer();
  server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? '4173 端口已被占用，请关闭旧服务再启动。' : '本地 API 服务启动失败。'); process.exitCode = 1; });
  server.listen(4173, '127.0.0.1', () => console.log(`Prompt Optimizer: http://127.0.0.1:4173\nConfig: ${path.join(root, 'config', 'providers.json')}`));
}
module.exports = { createAppServer };
