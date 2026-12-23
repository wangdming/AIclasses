const test = require('node:test');
const assert = require('node:assert/strict');

const values = new Map();
let nextResponse;
let nextError;
let sent;
global.wx = {
  getStorageSync(key) { return values.get(key) || ''; },
  setStorageSync(key, value) { values.set(key, value); },
  removeStorageSync(key) { values.delete(key); },
  request(options) {
    sent = options;
    queueMicrotask(() => nextError ? options.fail(nextError) : options.success(nextResponse));
  }
};
const api = require('./native-api');
const baseToken = 'a'.repeat(64);
const roleToken = 'b'.repeat(64);

test('小程序登录请求带 clientType，角色令牌与主令牌分开保存', async () => {
  values.clear();
  nextResponse = {statusCode: 200, data: {token: baseToken, roles: [{membership_id: 'teacher-1', role: 'teacher'}]}};
  await api.login('13800000000', 'Example1!');
  assert.equal(sent.data.clientType, 'mini');
  assert.equal(sent.header.Authorization, undefined);
  assert.equal(api.token('base'), baseToken);
  assert.equal(api.token(), '');
  nextResponse = {statusCode: 200, data: {roleToken}};
  await api.selectRole({membership_id: 'teacher-1', role: 'teacher'});
  assert.equal(sent.header.Authorization, 'Bearer ' + baseToken);
  assert.equal(api.token(), roleToken);
  nextResponse = {statusCode: 200, data: {user: {role: 'teacher'}}};
  await api.request('/identity/session');
  assert.equal(sent.header.Authorization, 'Bearer ' + roleToken);
});

test('403 保留登录，401 清除登录，不会用主令牌代替角色令牌', async () => {
  values.clear();
  values.set('wswyMiniAccountToken', baseToken);
  await assert.rejects(api.request('/identity/dashboard'), /请先登录/);
  values.set('wswyMiniRoleToken', roleToken);
  nextResponse = {statusCode: 403, data: {error: '没有此操作权限'}};
  await assert.rejects(api.request('/identity/dashboard'), /没有此操作权限/);
  assert.equal(api.token(), roleToken);
  nextResponse = {statusCode: 401, data: {error: '请先登录组织账号'}};
  await assert.rejects(api.request('/identity/dashboard'), /请先登录组织账号/);
  assert.equal(api.token(), '');
  assert.equal(api.token('base'), '');
});

test('首次改密后清理旧会话', async () => {
  values.clear();
  values.set('wswyMiniAccountToken', baseToken);
  values.set('wswyMiniRoleToken', roleToken);
  nextResponse = {statusCode: 200, data: {ok: true, reloginRequired: true}};
  await api.changePassword('Old1!', 'NewPass2!');
  assert.equal(sent.header.Authorization, 'Bearer ' + baseToken);
  assert.equal(api.token('base'), '');
  assert.equal(api.token(), '');
});

test('真机请求失败保留微信错误类别，但不显示完整请求地址', async () => {
  nextError = {errMsg: 'request:fail url not in domain list https://school.example.org/grading-api/api/v1/identity/login', errno: 600001};
  try {
    await assert.rejects(api.login('13800000000', 'Example1!'), error =>
      /url not in domain list/.test(error.message) && /错误码 600001/.test(error.message) &&
      !error.message.includes('https://school.example.org'));
  } finally { nextError = null; }
});
