// Native features are provided by the Python bridge, never by browser storage.
if (new URLSearchParams(location.search).get('desktop') === '1') {
  document.body.classList.add('desktop');
  const bridgeReady = macDesktopBridge ? null : new Promise(resolve => {
    if (window.pywebview?.api) resolve(window.pywebview.api);
    else window.addEventListener('pywebviewready', () => resolve(window.pywebview.api), { once: true });
  });
  let preferencesReady = false;
  let keyStatusRequest = 0;
  let appearanceWrite = Promise.resolve();
  let backgroundWrite = Promise.resolve();
  async function bridgeCall(method, ...args) {
    if (macDesktopBridge) return macDesktopBridge.postMessage({ method, args });
    const api = await bridgeReady;
    return api[method](...args);
  }
  window.Desktop = {
    copyText: value => bridgeCall('copy_text', value),
    readClipboard: () => bridgeCall('read_clipboard'),
    setPinned: value => bridgeCall('set_pinned', value),
    saveAppearance: value => {
      if (!preferencesReady) return;
      appearanceWrite = appearanceWrite.catch(() => {}).then(() => bridgeCall('save_appearance', value));
      appearanceWrite.catch(() => toast('外观未能保存到本地'));
    },
    saveBackground: image => {
      backgroundWrite = backgroundWrite.catch(() => {}).then(() => bridgeCall('save_background', image));
      return backgroundWrite.catch(() => false);
    },
    savePendingKey: async profileId => {
      const key = $('#desktopKey').value.trim();
      if (!key) return true;
      try {
        const response = await bridgeCall('save_key', profileId, key);
        if (!response.ok) throw new Error(response.error);
        $('#desktopKey').value = '';
        return true;
      } catch (error) { profileMessage(error.message || '密钥保存失败，请重试。', true); return false; }
    },
  };
  document.querySelectorAll('.desktop-only').forEach(element => { element.hidden = false; });
  $('#pinBtn').title = '窗口置顶';
  $('#pinBtn').setAttribute('aria-label', '窗口置顶');
  if (macDesktopBridge) {
    $('#minimizeBtn').hidden = true;
    $('#closeWindowBtn').hidden = true;
    $('.key-hint kbd').textContent = shortcutModifier;
    $('.key-note-row .field-note').textContent = '保存到 macOS 钥匙串 · 留空保留原密钥';
  } else {
    $('#minimizeBtn').addEventListener('click', () => bridgeCall('minimize'));
    $('#closeWindowBtn').addEventListener('click', () => { cancelOptimization(false); bridgeCall('close'); });
  }
  $('#desktopConnectionBtn').addEventListener('click', () => setView('api'));
  $('.advanced-body').append($('.environment-field'));
  $('label[for="keyEnv"]').textContent = '密钥标识';
  $('.environment-field .field-note').textContent = '相同标识共享密钥；不同账号可填写不同标识。';
  $('#apiStatus').textContent = '正在连接桌面服务…';
  async function refreshKeyField(clearInput = false) {
    const request = ++keyStatusRequest;
    const id = profileState.editing;
    $('#desktopKeyPanel').hidden = $('#profileType').value === 'codex';
    if (clearInput) $('#desktopKey').value = '';
    if (!id) return;
    $('#desktopKeyStatus').textContent = '正在检查…';
    const status = await bridgeCall('key_status', id).catch(() => ({ configured: false }));
    if (request !== keyStatusRequest || id !== profileState.editing) return;
    $('#desktopKeyStatus').textContent = status.configured ? '已配置 · 可更换' : '尚未设置';
    $('#removeKeyBtn').hidden = !status.configured;
  }
  document.addEventListener('profile-rendered', () => refreshKeyField(true));
  $('#profileType').addEventListener('change', () => { $('#desktopKeyPanel').hidden = $('#profileType').value === 'codex'; });
  $('#removeKeyBtn').addEventListener('click', async () => {
    if (state.busy || profileState.dirty) { toast('请先完成优化或保存配置修改'); return; }
    const button = $('#removeKeyBtn');
    button.disabled = true;
    try {
      const result = await bridgeCall('save_key', profileState.editing, '');
      if (!result.ok) throw new Error(result.error);
      toast('密钥已移除'); await refreshKeyField(); await refreshApiStatus();
    } catch (error) { profileMessage(error.message || '无法移除密钥', true); }
    finally { button.disabled = false; }
  });
  (async () => {
    try {
      const saved = await bridgeCall('load_appearance');
      if (['light', 'dark'].includes(saved.theme)) appearance.theme = saved.theme;
      if (Number.isFinite(saved.opacity)) appearance.opacity = Math.max(55, Math.min(100, saved.opacity));
      if (['mist', 'dusk', 'plain'].includes(saved.background)) appearance.background = saved.background;
      if (saved.background === 'custom' && typeof saved.image === 'string') {
        const image = new Image(); image.src = saved.image; await image.decode();
        customBackgroundUrl = saved.image;
        appearance.background = 'custom';
        $('.custom .bg-swatch').style.backgroundImage = `url("${saved.image}")`;
        $('.custom .bg-swatch .icon').hidden = true;
        $('#customLabel').textContent = '更换图片';
        $('#fileNote').textContent = '已恢复本地背景 · 不会上传';
      }
    } catch { toast('外观设置无法恢复，可重新选择'); }
    preferencesReady = true;
    applyAppearance(); render(); refreshKeyField(); refreshApiStatus();
  })();
  render();
}
