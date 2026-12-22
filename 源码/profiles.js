// Shared profile model and validation. No API calls or credential contents.
(function (root) {
  'use strict';
  const defaults = { thinking: 'disabled', reasoningEffort: 'low', stream: true, timeoutSeconds: 60, maxOutputTokens: 2048 };
  function checkKeys(value, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('配置格式无效');
    if (Object.keys(value).some(key => !keys.includes(key))) throw new Error('配置包含不支持的字段；不能保存 API Key 明文');
  }
  function text(value, label, limit, empty = false) {
    if (typeof value !== 'string' || value.length > limit || /[\x00-\x1f]/.test(value) || (!empty && !value.trim())) throw new Error(`${label}无效`);
    return value.trim();
  }
  function normalizeProfile(value) {
    checkKeys(value, ['id', 'name', 'type', 'baseUrl', 'protocol', 'model', 'credential', 'options', 'isolatedHome']);
    const id = text(value.id, '档案标识', 80);
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('档案标识只允许字母、数字、短横线与下划线');
    const name = text(value.name, '档案名称', 48);
    if (!['deepseek', 'compatible', 'codex'].includes(value.type)) throw new Error('不支持的连接方式');
    const options = { ...defaults, ...value.options };
    checkKeys(options, Object.keys(defaults));
    if (!['disabled', 'enabled'].includes(options.thinking) || !['low', 'high', 'max'].includes(options.reasoningEffort)) throw new Error('思考模式或推理强度无效');
    if (typeof options.stream !== 'boolean') throw new Error('流式输出设置无效');
    if (!Number.isInteger(options.timeoutSeconds) || options.timeoutSeconds < 10 || options.timeoutSeconds > 300) throw new Error('超时时间应为 10–300 秒的整数');
    if (!Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens < 256 || options.maxOutputTokens > 16384) throw new Error('输出上限应为 256–16384 的整数');
    if (value.type === 'codex') {
      if (value.isolatedHome && value.isolatedHome !== 'config/codex-home') throw new Error('Codex 目录必须位于项目的 config/codex-home');
      if (value.protocol !== 'codex_cli') throw new Error('Codex 档案协议无效');
      if (value.credential || value.baseUrl) throw new Error('独立 Codex 档案不使用 API 凭据');
      return { id, name, type: 'codex', isolatedHome: 'config/codex-home', model: '', protocol: 'codex_cli', options };
    }
    const rawUrl = text(value.baseUrl, 'API 地址', 512);
    let url;
    try { url = new URL(rawUrl); } catch { throw new Error('请输入有效的 API 基础地址'); }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('API 地址需使用 HTTPS；本地接口可使用 HTTP');
    if (url.username || url.password || url.search || url.hash) throw new Error('API 地址不能包含凭据、查询参数或锚点');
    if (/\/(responses|chat\/completions)\/?$/i.test(url.pathname)) throw new Error('请填写基础地址，不要包含具体接口路径');
    const baseUrl = url.href.replace(/\/+$/, '');
    if (!['responses', 'chat_completions'].includes(value.protocol)) throw new Error('不支持的 API 协议');
    const model = text(value.model, '模型名称', 100);
    if (/\s/.test(model)) throw new Error('模型名称不能包含空格');
    checkKeys(value.credential, ['method', 'envVar']);
    if (value.credential.method !== 'environment') throw new Error('当前支持通过环境变量引用密钥');
    const envVar = text(value.credential.envVar, '密钥环境变量名称', 100);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envVar)) throw new Error('请填写环境变量名称，例如 DEEPSEEK_API_KEY，不能填写密钥');
    return { id, name, type: value.type, baseUrl, protocol: value.protocol, model, credential: { method: 'environment', envVar }, options };
  }
  function normalizeConfig(value) {
    checkKeys(value, ['schemaVersion', 'activeProfileId', 'profiles']);
    if (value.schemaVersion !== 1 || !Array.isArray(value.profiles) || value.profiles.length < 1 || value.profiles.length > 30) throw new Error('配置版本或档案数量无效（最多 30 个）');
    const profiles = value.profiles.map(normalizeProfile);
    if (new Set(profiles.map(profile => profile.id)).size !== profiles.length) throw new Error('档案标识不能重复');
    if (!profiles.some(profile => profile.id === value.activeProfileId)) throw new Error('当前配置档案不存在');
    return { schemaVersion: 1, activeProfileId: value.activeProfileId, profiles };
  }
  function newProfile(type = 'deepseek') {
    const id = `profile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    if (type === 'codex') return { id, name: 'Codex · 独立配置', type, isolatedHome: 'config/codex-home', model: '', protocol: 'codex_cli', options: { ...defaults } };
    return { id, name: type === 'deepseek' ? 'DeepSeek · 新配置' : '自定义 API', type, baseUrl: type === 'deepseek' ? 'https://api.deepseek.com' : '', protocol: 'responses', model: type === 'deepseek' ? 'deepseek-flash' : '', credential: { method: 'environment', envVar: type === 'deepseek' ? 'DEEPSEEK_API_KEY' : 'PROMPT_OPTIMIZER_API_KEY' }, options: { ...defaults } };
  }
  const api = { normalizeConfig, normalizeProfile, newProfile, defaults };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ProfileModel = api;
})(typeof window !== 'undefined' ? window : undefined);
