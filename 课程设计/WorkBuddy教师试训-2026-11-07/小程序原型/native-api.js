const root = 'https://school.example.org/grading-api/api/v1';
const baseKey = 'wswyMiniAccountToken';
const roleKey = 'wswyMiniRoleToken';

function token(kind = 'role') {
  return wx.getStorageSync(kind === 'base' ? baseKey : roleKey) || '';
}

function clearSession() {
  wx.removeStorageSync(baseKey);
  wx.removeStorageSync(roleKey);
}

function networkFailure(error, fallback) {
  const detail = String(error && error.errMsg || '').replace(/https?:\/\/[^\s)]+/g, '服务地址').slice(0, 120);
  const code = Number.isInteger(error && error.errno) ? '，错误码 ' + error.errno : '';
  return new Error(detail ? fallback + '（微信提示：' + detail + code + '）' : fallback);
}

function request(path, {method = 'GET', data, auth = 'role'} = {}) {
  const credential = auth === 'none' ? '' : token(auth);
  if (auth !== 'none' && !credential) return Promise.reject(new Error('请先登录组织账号'));
  return new Promise((resolve, reject) => {
    wx.request({
      url: root + path,
      method,
      data,
      timeout: 30000,
      header: {'Content-Type': 'application/json', ...(credential ? {Authorization: 'Bearer ' + credential} : {})},
      success(response) {
        if (response.statusCode >= 200 && response.statusCode < 300) return resolve(response.data);
        const error = new Error(response.data && response.data.error || '请求失败');
        error.statusCode = response.statusCode;
        if (response.statusCode === 401 && auth !== 'none') clearSession();
        reject(error);
      },
      fail(error) { reject(networkFailure(error, '网络连接失败，请检查网络后重试')); }
    });
  });
}

async function login(phone, password) {
  const result = await request('/identity/login', {method: 'POST', data: {phone, password, clientType: 'mini'}, auth: 'none'});
  if (!/^[a-f0-9]{64}$/i.test(result.token || '')) throw new Error('登录响应缺少小程序令牌');
  clearSession();
  wx.setStorageSync(baseKey, result.token);
  return result;
}

async function selectRole(item) {
  const result = await request('/identity/select-role', {
    method: 'POST', auth: 'base',
    data: item.membership_id ? {membershipId: item.membership_id, previousToken: token()} : {role: 'platform_admin', previousToken: token()}
  });
  if (!/^[a-f0-9]{64}$/i.test(result.roleToken || '')) throw new Error('身份响应缺少角色令牌');
  wx.setStorageSync(roleKey, result.roleToken);
  return result;
}

async function changePassword(currentPassword, newPassword) {
  const result = await request('/identity/change-password', {method: 'POST', auth: 'base', data: {currentPassword, newPassword}});
  clearSession();
  return result;
}

async function logout() {
  try { await request('/identity/logout', {method: 'POST', auth: 'base'}); }
  finally { clearSession(); }
}

function download(path) {
  const credential = token();
  if (!credential) return Promise.reject(new Error('请先登录组织账号'));
  return new Promise((resolve, reject) => wx.downloadFile({
    url: root + path, header: {Authorization: 'Bearer ' + credential}, timeout: 60000,
    success(response) {
      if (response.statusCode === 200) return resolve(response.tempFilePath);
      if (response.statusCode === 401) clearSession();
      reject(new Error('受保护文件读取失败'));
    },
    fail(error) { reject(networkFailure(error, '文件下载失败，请检查网络后重试')); }
  }));
}

module.exports = {token, clearSession, request, login, selectRole, changePassword, logout, download};
