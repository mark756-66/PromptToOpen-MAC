// Profile editor talks only to the project's local configuration service.
const profileState = { config: null, editing: null, dirty: false, saving: false };

function profileMessage(message, error = false) {
  $('#profileFeedback').textContent = message;
  $('#profileFeedback').classList.toggle('error', error);
}
function setProfileControls() {
  const blocked = !profileState.config || profileState.saving;
  $('#profileForm').querySelectorAll('button, input, select').forEach(control => { control.disabled = blocked; });
  ['#profilePicker', '#newProfileBtn', '#duplicateProfileBtn'].forEach(selector => { $(selector).disabled = blocked; });
  if (!blocked) {
    $('#reasoningEffort').disabled = $('#thinkingMode').value === 'disabled';
    const active = profileState.config.activeProfileId === profileState.editing;
    $('#activateProfileBtn').textContent = active ? '当前使用' : '设为当前';
    $('#activateProfileBtn').disabled = active && !profileState.dirty;
    $('#revertProfileBtn').disabled = !profileState.dirty;
  }
}
function renderProfileList() {
  const config = profileState.config;
  if (!config) return;
  const picker = $('#profilePicker');
  picker.replaceChildren();
  config.profiles.forEach(profile => {
    const option = document.createElement('option');
    option.value = profile.id;
    option.textContent = profile.name + (profile.id === config.activeProfileId ? ' · 当前' : '');
    picker.append(option);
  });
  picker.value = profileState.editing;
  const active = config.profiles.find(profile => profile.id === config.activeProfileId);
  $('#modelName').textContent = `${active.name}${active.model ? ` / ${active.model}` : ''}`;
  const quickProfiles = $('#quickProfiles');
  quickProfiles.replaceChildren();
  config.profiles.forEach(profile => {
    const button = document.createElement('button');
    button.className = 'quick-profile';
    button.type = 'button';
    button.setAttribute('aria-pressed', String(profile.id === config.activeProfileId));
    const name = document.createElement('strong'); name.textContent = profile.name;
    const model = document.createElement('span'); model.textContent = profile.model || '独立 Codex · 尚未接入';
    button.append(name, model);
    button.disabled = profileState.saving;
    button.addEventListener('click', () => activateQuickProfile(profile.id));
    quickProfiles.append(button);
  });
}
function renderProfileFields(profile) {
  profileState.editing = profile.id;
  profileState.dirty = false;
  $('#profileName').value = profile.name;
  $('#profileType').value = profile.type;
  $('#baseUrl').value = profile.baseUrl || '';
  $('#apiProtocol').value = profile.protocol === 'codex_cli' ? 'responses' : profile.protocol;
  $('#modelId').value = profile.model;
  $('#keyEnv').value = profile.credential?.envVar || '';
  const options = { ...ProfileModel.defaults, ...profile.options };
  $('#thinkingMode').value = options.thinking;
  $('#reasoningEffort').value = options.reasoningEffort;
  $('#timeoutSeconds').value = options.timeoutSeconds;
  $('#maxOutputTokens').value = options.maxOutputTokens;
  $('#streamOutput').checked = options.stream;
  updateConnectionFields();
  renderProfileList();
  setProfileControls();
  document.dispatchEvent(new Event('profile-rendered'));
}
function updateConnectionFields() {
  const codex = $('#profileType').value === 'codex';
  $('#apiFields').hidden = codex;
  $('#codexFields').hidden = !codex;
  ['#baseUrl', '#modelId', '#keyEnv', '#timeoutSeconds', '#maxOutputTokens'].forEach(selector => { $(selector).required = !codex; });
}
function readProfileForm() {
  const type = $('#profileType').value;
  const result = {
    id: profileState.editing, name: $('#profileName').value.trim(), type,
    model: type === 'codex' ? '' : $('#modelId').value.trim(), protocol: type === 'codex' ? 'codex_cli' : $('#apiProtocol').value,
    options: { thinking: $('#thinkingMode').value, reasoningEffort: $('#reasoningEffort').value, timeoutSeconds: Number($('#timeoutSeconds').value), maxOutputTokens: Number($('#maxOutputTokens').value), stream: $('#streamOutput').checked },
  };
  if (type === 'codex') result.isolatedHome = 'config/codex-home';
  else { result.baseUrl = $('#baseUrl').value.trim(); result.credential = { method: 'environment', envVar: $('#keyEnv').value.trim() }; }
  return ProfileModel.normalizeProfile(result);
}
async function writeConfig(next) {
  profileState.saving = true;
  setProfileControls();
  renderProfileList();
  try {
    const response = await fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: next, previous: profileState.config }) });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || '保存失败');
    profileState.config = ProfileModel.normalizeConfig(value);
    profileState.dirty = false;
    return true;
  } catch (error) { profileMessage(error.message || '无法连接配置服务，请重新启动本地应用', true); return false; }
  finally { profileState.saving = false; renderProfileList(); setProfileControls(); }
}
async function saveProfile(activate = false) {
  if (!profileState.config || profileState.saving) return;
  let profile;
  try { profile = readProfileForm(); } catch (error) { profileMessage(error.message, true); return; }
  const next = structuredClone(profileState.config);
  const index = next.profiles.findIndex(item => item.id === profile.id);
  if (index < 0) next.profiles.push(profile);
  else next.profiles[index] = profile;
  if (activate) next.activeProfileId = profile.id;
  if (await writeConfig(next)) {
    if (window.Desktop && !await window.Desktop.savePendingKey(profile.id)) return;
    renderProfileFields(profile);
    profileMessage(activate ? '已保存并设为当前配置。' : '已保存到 config/providers.json。');
    refreshApiStatus();
    toast(activate ? '当前配置已切换' : '配置已保存');
  }
}
async function activateQuickProfile(id) {
  if (!profileState.config || profileState.saving) return;
  if (profileState.dirty) { toast('配置有未保存的修改，请先保存再切换'); return; }
  if (profileState.config.activeProfileId !== id) {
    const next = structuredClone(profileState.config);
    next.activeProfileId = id;
    if (!await writeConfig(next)) { toast('切换失败，请到 API 配置页查看详情'); return; }
    toast('当前配置已切换');
    refreshApiStatus();
  }
  $('#profileMenu').hidden = true;
  $('#modelBtn').setAttribute('aria-expanded', 'false');
}
function allowReplaceDraft() {
  if (!profileState.dirty) return true;
  toast('请先保存当前修改，再切换编辑档案');
  return false;
}
function beginNewProfile(copy = false) {
  if (!profileState.config || profileState.saving || !allowReplaceDraft()) return;
  if (profileState.config.profiles.length >= 30) { toast('最多支持 30 个档案'); return; }
  let profile = ProfileModel.newProfile();
  if (copy) {
    const original = readProfileForm();
    profile = { ...structuredClone(original), id: profile.id, name: `${original.name.slice(0, 43)} · 副本` };
  }
  renderProfileFields(profile);
  const option = document.createElement('option'); option.value = profile.id; option.textContent = `${profile.name} · 未保存`;
  $('#profilePicker').append(option); $('#profilePicker').value = profile.id;
  profileState.dirty = true;
  setProfileControls();
  profileMessage('新档案尚未保存，填好后点击保存配置。');
  $('#profileName').focus(); $('#profileName').select();
}
$('#profileForm').addEventListener('submit', event => { event.preventDefault(); saveProfile(); });
$('#profileForm').addEventListener('input', () => { profileState.dirty = true; profileMessage('有未保存的修改。'); setProfileControls(); });
$('#profileForm').addEventListener('change', () => { profileState.dirty = true; updateConnectionFields(); setProfileControls(); });
$('#profileType').addEventListener('change', () => {
  const type = $('#profileType').value;
  if (type === 'deepseek') { $('#baseUrl').value = 'https://api.deepseek.com'; $('#modelId').value = 'deepseek-flash'; $('#keyEnv').value = 'DEEPSEEK_API_KEY'; $('#apiProtocol').value = 'responses'; }
  if (type === 'compatible' && !$('#keyEnv').value) $('#keyEnv').value = 'PROMPT_OPTIMIZER_API_KEY';
});
$('#profilePicker').addEventListener('change', event => {
  const id = event.target.value;
  if (!allowReplaceDraft()) { event.target.value = profileState.editing; return; }
  const profile = profileState.config.profiles.find(item => item.id === id);
  if (profile) { renderProfileFields(profile); profileMessage('已载入档案。保存后写入项目配置文件。'); }
});
$('#newProfileBtn').addEventListener('click', () => beginNewProfile());
$('#duplicateProfileBtn').addEventListener('click', () => beginNewProfile(true));
$('#activateProfileBtn').addEventListener('click', () => saveProfile(true));
$('#revertProfileBtn').addEventListener('click', () => {
  const profile = profileState.config.profiles.find(item => item.id === profileState.editing) || profileState.config.profiles.find(item => item.id === profileState.config.activeProfileId);
  renderProfileFields(profile);
  profileMessage('已撤销未保存的修改。');
});
$('#validateProfileBtn').addEventListener('click', () => {
  try { readProfileForm(); profileMessage('格式正确；未发送 API 请求，不代表连接已通过验证。'); }
  catch (error) { profileMessage(error.message, true); }
});
$('#apiBtn').addEventListener('click', () => setView(state.view === 'api' ? 'workspace' : 'api'));
$('#manageApiBtn').addEventListener('click', () => setView('api'));
$('#openApiFromMenu').addEventListener('click', () => setView('api'));
$('#modelBtn').addEventListener('click', () => { const opening = $('#profileMenu').hidden; $('#profileMenu').hidden = !opening; $('#modelBtn').setAttribute('aria-expanded', String(opening)); });
document.addEventListener('click', event => { if (!event.target.closest('.model-switcher')) { $('#profileMenu').hidden = true; $('#modelBtn').setAttribute('aria-expanded', 'false'); } });
document.addEventListener('keydown', event => { if (event.key === 'Escape') { $('#profileMenu').hidden = true; $('#modelBtn').setAttribute('aria-expanded', 'false'); } });
setProfileControls();
(async () => {
  try {
    const response = await fetch('/api/config', { cache: 'no-store' });
    if (!response.ok || !(response.headers.get('content-type') || '').includes('application/json')) throw new Error('配置服务不可用');
    profileState.config = ProfileModel.normalizeConfig(await response.json());
    $('#storageBadge').textContent = '项目内独立保存';
    renderProfileFields(profileState.config.profiles.find(profile => profile.id === profileState.config.activeProfileId));
    profileMessage('config/providers.json · 配置就绪。点击优化将调用当前 API。');
    refreshApiStatus();
  } catch {
    $('#storageBadge').textContent = '需要配置服务';
    $('#modelName').textContent = '打开 API 配置';
    profileMessage('请使用启动脚本或 node server.cjs；静态预览不能保存项目配置。', true);
    setProfileControls();
  }
})();

async function refreshApiStatus() {
  try {
    const response = await fetch('/api/status', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unavailable');
    const status = await response.json();
    if (status.profileId !== profileState.config?.activeProfileId) return;
    $('#apiStatus').textContent = !status.supported ? 'Codex 模式尚未接入，请选择 API 档案' : status.keyConfigured ? '已检测到密钥 · 点击优化按配置计费' : window.Desktop ? '请在设置中输入 API 密钥并保存' : '未检测到密钥 · 设置环境变量后重新启动服务';
    if (window.Desktop) {
      $('#desktopConnectionBtn').textContent = !status.supported ? '待接入' : status.keyConfigured ? '已配置密钥' : '设置密钥';
      $('#desktopConnectionBtn').title = $('#apiStatus').textContent;
    }
  } catch { $('#apiStatus').textContent = '请重新启动服务以使用真实 API'; }
}
