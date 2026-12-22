// The desktop launcher owns this gateway and supplies its private bridge token.
const { createAppServer } = require('./server.cjs');
const path = require('node:path');
const token = process.env.PROMPT_OPTIMIZER_DESKTOP_TOKEN;
if (!token) throw new Error('Desktop launcher required');
// macOS supplies a separate map so profile identifiers never affect Node's
// own startup environment. The Windows launcher still uses inherited keys.
const desktopKeys = process.env.PROMPT_OPTIMIZER_DESKTOP_KEYS;
delete process.env.PROMPT_OPTIMIZER_DESKTOP_KEYS;
const server = createAppServer({
  configPath: path.join(process.env.PROMPT_OPTIMIZER_PROJECT_ROOT || __dirname, 'config', 'providers.json'),
  desktopToken: token,
  environment: Object.assign(Object.create(null), desktopKeys === undefined ? process.env : JSON.parse(desktopKeys)),
});
server.on('error', () => { console.error('Desktop gateway failed to start'); process.exit(1); });
server.listen(0, '127.0.0.1', () => process.stdout.write(`${JSON.stringify({ port: server.address().port })}\n`));
process.stdin.resume();
// Close when the parent exits, including abrupt Python termination.
process.stdin.on('end', () => { server.close(); server.closeAllConnections(); });
