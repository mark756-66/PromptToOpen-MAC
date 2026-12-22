// UI talks to the local API gateway; keys stay on the server.
const $ = (selector) => document.querySelector(selector);
const macDesktopBridge = window.webkit?.messageHandlers?.promptOptimizer;
const shortcutModifier = macDesktopBridge ? '⌘' : 'Ctrl';
const sampleDraft = '帮我做一个 Python 学习计划，我是零基础，每天大概能学一小时，希望一个月后能写点实用的小工具。';
const sampleResult = '请为零基础学习者制定一份 4 周的 Python 学习计划。\n\n学习条件\n每天约 1 小时，目标是在一个月后独立编写实用的小工具。\n\n输出要求\n1. 按周安排学习主题、每日任务与练习。\n2. 从基础语法开始，逐步学习文件处理和常用库。\n3. 安排一个贴近日常需求的小工具项目。\n4. 每周给出可检查的学习成果。\n\n保持计划简洁、循序渐进，避免安排超出每天 1 小时的任务。';
const state = { draft: '', original: '', result: '', tab: 'draft', busy: false, controller: null, requestId: 0, message: '', resultHint: '', view: 'workspace', pinned: false };
const appearance = { theme: 'light', opacity: 82, background: 'mist' };
const editor = $('#editorText');
const app = $('.app');
let customBackgroundUrl = null;
let imageRequest = 0;

const backgrounds = {
  light: {
    mist: 'radial-gradient(ellipse at 110% 5%, #b5c6e2, transparent 68%), radial-gradient(ellipse at 10% 90%, #bad6d5, transparent 65%), linear-gradient(135deg, #dde7f7, #c9d2e6)',
    dusk: 'radial-gradient(ellipse at 95% 95%, #c7aac3, transparent 65%), radial-gradient(ellipse at 0% 20%, #e5cfbc, transparent 60%), linear-gradient(135deg, #d9d2ec, #b6b6d4)',
    plain: 'linear-gradient(#dfe5ee, #dfe5ee)',
  },
  dark: {
    mist: 'radial-gradient(ellipse at 110% 5%, #344665, transparent 68%), radial-gradient(ellipse at 10% 90%, #365957, transparent 65%), linear-gradient(135deg, #252d44, #263453)',
    dusk: 'radial-gradient(ellipse at 95% 95%, #594358, transparent 65%), radial-gradient(ellipse at 0% 20%, #55484b, transparent 60%), linear-gradient(135deg, #353146, #30364e)',
    plain: 'linear-gradient(#283244, #283244)',
  },
};

function restorePreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem('prompt-optimizer-appearance-v1') || 'null');
    if (!saved || typeof saved !== 'object') return;
    if (['light', 'dark'].includes(saved.theme)) appearance.theme = saved.theme;
    if (Number.isFinite(saved.opacity)) appearance.opacity = Math.max(55, Math.min(100, saved.opacity));
    if (['mist', 'dusk', 'plain'].includes(saved.background)) appearance.background = saved.background;
  } catch { /* Preferences are optional; file:// storage may be unavailable. */ }
}

function applyAppearance() {
  app.dataset.theme = appearance.theme;
  app.style.setProperty('--panel-opacity', appearance.opacity / 100);
  app.style.setProperty('--wallpaper', appearance.background === 'custom' && customBackgroundUrl ? `url("${customBackgroundUrl}")` : backgrounds[appearance.theme][appearance.background] || backgrounds[appearance.theme].mist);
  document.querySelectorAll('button[data-theme]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.theme === appearance.theme)));
  document.querySelectorAll('[data-background]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.background === appearance.background)));
  $('#uploadBtn').setAttribute('aria-pressed', String(appearance.background === 'custom'));
  $('#opacity').value = appearance.opacity;
  $('#opacityValue').textContent = `${appearance.opacity}%`;
  // Only appearance preferences persist. Text and local image contents never do.
  try { localStorage.setItem('prompt-optimizer-appearance-v1', JSON.stringify({ ...appearance, background: appearance.background === 'custom' ? 'mist' : appearance.background })); }
  catch { /* Continue with current-page settings if storage is unavailable. */ }
  window.Desktop?.saveAppearance({ ...appearance });
}

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('#toast').classList.remove('show'), 2600);
}

function render() {
  const isResult = state.tab === 'result';
  editor.value = isResult ? state.result : state.draft;
  editor.disabled = state.busy;
  editor.setAttribute('aria-label', isResult ? '优化结果' : '原始提示词');
  $('#count').textContent = `${Array.from(editor.value).length} 字`;
  $('#draftTab').classList.toggle('active', !isResult);
  $('#resultTab').classList.toggle('active', isResult);
  $('#draftTab').setAttribute('aria-selected', String(!isResult));
  $('#resultTab').setAttribute('aria-selected', String(isResult));
  $('#draftTab').tabIndex = isResult ? -1 : 0;
  $('#resultTab').tabIndex = isResult ? 0 : -1;
  $('#draftTab').disabled = state.busy;
  $('#resultTab').disabled = !state.result || state.busy;
  $('#editorPanel').setAttribute('aria-labelledby', isResult ? 'resultTab' : 'draftTab');
  $('#editorPanel').setAttribute('aria-busy', String(state.busy));
  $('#clearBtn').hidden = isResult;
  $('#clearBtn').disabled = !state.draft || state.busy;
  $('#restoreBtn').hidden = !isResult || state.busy;
  $('#exampleBtn').hidden = Boolean(state.draft) || isResult || state.busy;
  $('#readBtn').disabled = state.busy;
  $('#readLabel').textContent = window.Desktop ? (isResult ? '复制结果' : '粘贴剪贴板') : (isResult ? '替换原输入框' : '读取输入框');
  $('#readBtn use').setAttribute('href', isResult ? '#arrow' : '#read');
  $('#primaryBtn').disabled = !state.busy && !(isResult ? state.result.trim() : state.draft.trim());
  $('#primaryLabel').textContent = state.busy ? '取消' : isResult ? '复制结果' : '优化';
  $('#primaryIcon').hidden = state.busy;
  $('#primaryIcon use').setAttribute('href', isResult ? '#copy' : '#spark');
  $('.feedback').classList.toggle('busy', state.busy);
  $('#feedbackText').textContent = state.busy ? state.message || '正在连接模型…' : state.message || (isResult ? state.resultHint || '优化完成 · 原文已保留，可随时恢复。' : '保留原意，让表达更清晰。');
  $('#pinBtn').setAttribute('aria-pressed', String(state.pinned));
}

function setView(view) {
  state.view = view;
  $('#workspace').hidden = view !== 'workspace';
  $('#settings').hidden = view !== 'settings';
  $('#apiSettings').hidden = view !== 'api';
  $('#profileMenu').hidden = true;
  $('#modelBtn').setAttribute('aria-expanded', 'false');
  $('#viewLabel').textContent = view === 'settings' ? '设置' : view === 'api' ? 'API 配置' : '工作区';
  $('#homeBtn').classList.toggle('active', view === 'workspace');
  $('#settingsBtn').classList.toggle('active', view === 'settings');
  $('#homeBtn').setAttribute('aria-pressed', String(view === 'workspace'));
  $('#settingsBtn').setAttribute('aria-pressed', String(view === 'settings'));
  $('#apiBtn').classList.toggle('active', view === 'api');
  $('#apiBtn').setAttribute('aria-pressed', String(view === 'api'));
}

function clearPreviewSelection() {
  document.querySelectorAll('[data-preview]').forEach(button => button.setAttribute('aria-pressed', 'false'));
}

function loadPreview(mode) {
  cancelOptimization(false);
  Object.assign(state, { busy: false, draft: mode === 'empty' ? '' : sampleDraft, original: mode === 'result' ? sampleDraft : '', result: mode === 'result' ? sampleResult : '', tab: mode === 'result' ? 'result' : 'draft', message: '', resultHint: mode === 'result' ? '界面示例 · 未发送 API 请求。' : '' });
  setView('workspace');
  render();
  document.querySelectorAll('[data-preview]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.preview === mode)));
}

function cancelOptimization(showMessage = true) {
  state.requestId++;
  state.controller?.abort();
  state.controller = null;
  state.busy = false;
  if (showMessage) {
    state.message = state.tab === 'result' ? '已取消 · 当前为未完成结果，原文保持不变。' : '已取消，原文保持不变。';
    state.resultHint = state.message;
    render();
  }
}
async function optimize() {
  if (state.busy || !state.draft.trim()) return;
  if (!profileState.config) { toast('API 配置尚未加载，请启动本地服务。'); return; }
  if (profileState.dirty || profileState.saving) { toast('请先保存 API 配置或撤销修改，再开始优化。'); return; }
  const profile = profileState.config.profiles.find(item => item.id === profileState.config.activeProfileId);
  if (profile.type === 'codex') { toast('Codex 模式尚未接入，请切换到 DeepSeek API。'); return; }
  state.original = state.draft;
  state.result = '';
  state.resultHint = '';
  state.message = `正在连接 ${profile.name}…`;
  state.busy = true;
  const requestId = ++state.requestId;
  const controller = new AbortController();
  state.controller = controller;
  clearPreviewSelection();
  render();
  let completed = false;
  try {
    const response = await fetch('/api/optimize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft: state.original, profileId: profile.id }), signal: controller.signal });
    if (!response.ok) {
      const value = await response.json().catch(() => ({}));
      throw new Error(value.error || '无法开始优化，请检查本地服务。');
    }
    if (!response.headers.get('content-type')?.includes('application/x-ndjson')) throw new Error('服务版本不匹配，请重新启动 node server.cjs。');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const handle = value => {
      if (requestId !== state.requestId) return;
      if (value.type === 'start') { state.message = `正在使用 ${value.model} 优化…`; render(); }
      if (value.type === 'delta') {
        state.result += value.text; state.tab = 'result';
        state.message = `正在生成 · ${profile.model}`; render();
      }
      if (value.type === 'done') {
        completed = true; state.result = value.text; state.tab = 'result'; state.message = '';
        state.resultHint = `优化完成 · ${value.model} · 原文已保留。`;
      }
      if (value.type === 'error') throw new Error(value.error || '优化失败，请重试。');
    };
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline;
        while ((newline = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          if (line.trim()) handle(JSON.parse(line));
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) handle(JSON.parse(buffer));
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    if (!completed) throw new Error('连接中断，结果未完成，请重试。');
  } catch (error) {
    if (requestId !== state.requestId || controller.signal.aborted) return;
    state.message = `${error.message || '无法连接本地服务，请检查服务是否启动。'}${state.result ? ' 当前为未完成结果。' : ''}`;
    state.resultHint = state.message;
  } finally {
    if (requestId === state.requestId) { state.busy = false; state.controller = null; render(); }
  }
}

editor.addEventListener('input', () => {
  state[state.tab] = editor.value;
  $('#count').textContent = `${Array.from(editor.value).length} 字`;
  $('#clearBtn').disabled = !state.draft;
  $('#primaryBtn').disabled = !editor.value.trim();
  $('#exampleBtn').hidden = Boolean(editor.value) || state.tab === 'result';
  clearPreviewSelection();
});

$('#primaryBtn').addEventListener('click', async () => {
  if (state.busy) {
    cancelOptimization();
  } else if (state.tab === 'result') {
    try { if (window.Desktop) await window.Desktop.copyText(state.result); else await navigator.clipboard.writeText(state.result); toast('结果已复制'); }
    catch { editor.focus(); editor.select(); toast(`已选中结果，请按 ${shortcutModifier} + C 复制`); }
  } else optimize();
});
$('#clearBtn').addEventListener('click', () => { state.draft = ''; state.message = ''; clearPreviewSelection(); render(); editor.focus(); });
$('#restoreBtn').addEventListener('click', () => { state.draft = state.original; state.tab = 'draft'; state.message = '已恢复原文。'; clearPreviewSelection(); render(); editor.focus(); });
$('#exampleBtn').addEventListener('click', () => { loadPreview('draft'); editor.focus(); });
$('#readBtn').addEventListener('click', async () => {
  if (!window.Desktop) { toast(state.tab === 'result' ? 'UI 预览尚未接入外部窗口回填' : 'UI 预览尚未接入输入框读取，可先试试示例'); return; }
  try {
    if (state.tab === 'result') { await window.Desktop.copyText(state.result); toast('结果已复制'); return; }
    const value = await window.Desktop.readClipboard();
    if (!value.trim()) { toast('剪贴板中没有文本'); return; }
    state.draft = value; state.message = ''; clearPreviewSelection(); render(); editor.focus();
  } catch { toast(`无法读取剪贴板，请使用 ${shortcutModifier} + V 粘贴`); }
});

function switchTab(tab) {
  if (state.busy || (tab === 'result' && !state.result)) return;
  state.tab = tab;
  render();
}
$('#draftTab').addEventListener('click', () => switchTab('draft'));
$('#resultTab').addEventListener('click', () => switchTab('result'));
$('.tabs').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !state.result || state.busy) return;
  event.preventDefault();
  switchTab(event.key === 'Home' ? 'draft' : event.key === 'End' ? 'result' : state.tab === 'draft' ? 'result' : 'draft');
  $(state.tab === 'draft' ? '#draftTab' : '#resultTab').focus();
});
editor.addEventListener('keydown', event => {
  if ((macDesktopBridge ? event.metaKey : event.ctrlKey) && event.key === 'Enter' && state.tab === 'draft' && !event.isComposing) { event.preventDefault(); optimize(); }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('#extensionDialog').open) {
    if (state.view === 'settings' || state.view === 'api') { setView('workspace'); $('#settingsBtn').focus(); }
    else if (state.busy) $('#primaryBtn').click();
  }
});

$('#settingsBtn').addEventListener('click', () => setView(state.view === 'settings' ? 'workspace' : 'settings'));
$('#homeBtn').addEventListener('click', () => setView('workspace'));
$('#backBtn').addEventListener('click', () => { setView('workspace'); $('#settingsBtn').focus(); });
$('#pinBtn').addEventListener('click', async () => {
  if (window.Desktop) {
    try { state.pinned = await window.Desktop.setPinned(!state.pinned); render(); toast(state.pinned ? '窗口已置顶' : '已取消置顶'); }
    catch { toast('暂时无法设置置顶'); }
  } else { state.pinned = !state.pinned; render(); toast('置顶为状态预览，桌面版将启用真实置顶'); }
});
$('#opacity').addEventListener('input', event => { appearance.opacity = Number(event.target.value); applyAppearance(); });
document.querySelectorAll('button[data-theme]').forEach(button => button.addEventListener('click', () => { appearance.theme = button.dataset.theme; applyAppearance(); }));
document.querySelectorAll('[data-background]').forEach(button => button.addEventListener('click', () => { appearance.background = button.dataset.background; applyAppearance(); }));
$('#resetBgBtn').addEventListener('click', () => {
  imageRequest++;
  if (customBackgroundUrl) URL.revokeObjectURL(customBackgroundUrl);
  customBackgroundUrl = null;
  $('.custom .bg-swatch').style.backgroundImage = '';
  $('.custom .bg-swatch .icon').hidden = false;
  $('#customLabel').textContent = '上传图片';
  $('#fileNote').textContent = '图片仅在本地预览，不会上传。';
  appearance.background = 'mist';
  window.Desktop?.saveBackground(null);
  applyAppearance();
});
$('#uploadBtn').addEventListener('click', () => $('#backgroundFile').click());
$('#backgroundFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) { toast('请选择 PNG、JPG、WebP 或 GIF 图片'); return; }
  if (file.size > 15 * 1024 * 1024) { toast('请选择小于 15 MB 的背景图片'); return; }
  const request = ++imageRequest;
  const candidate = URL.createObjectURL(file);
  const image = new Image();
  image.src = candidate;
  try {
    await image.decode();
    if (request !== imageRequest) { URL.revokeObjectURL(candidate); return; }
    if (customBackgroundUrl) URL.revokeObjectURL(customBackgroundUrl);
    customBackgroundUrl = candidate;
    appearance.background = 'custom';
    $('.custom .bg-swatch').style.backgroundImage = `url("${candidate}")`;
    $('.custom .bg-swatch .icon').hidden = true;
    $('#customLabel').textContent = '更换图片';
    $('#fileNote').textContent = `当前：${file.name} · ${window.Desktop ? '保存在本项目中' : '仅本次预览有效'}`;
    applyAppearance();
    if (window.Desktop) {
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
      if (request === imageRequest && !await window.Desktop.saveBackground(dataUrl)) toast('背景已更换，但未能保存到本地');
    }
    toast('背景已更换');
  } catch { URL.revokeObjectURL(candidate); if (request === imageRequest) toast('图片无法读取，请换一张试试'); }
});

$('#extensionsBtn').addEventListener('click', () => $('#extensionDialog').showModal());
$('#closeExtensions').addEventListener('click', () => $('#extensionDialog').close());
$('#doneExtensions').addEventListener('click', () => $('#extensionDialog').close());
document.querySelectorAll('[data-preview]').forEach(button => button.addEventListener('click', () => loadPreview(button.dataset.preview)));
restorePreferences();
applyAppearance();
render();
