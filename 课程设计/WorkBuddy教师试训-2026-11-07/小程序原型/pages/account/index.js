const api = require('../../native-api');
const required = require('../../required-fields');
const entryRole = require('../../entry-role');

function validNewPassword(password) {
  return typeof password === 'string' && password.length >= 6 && password.length <= 16 &&
    /[0-9]/.test(password) && /[A-Z]/.test(password) && /[a-z]/.test(password) &&
    Array.from(password).some(character => {
      const code = character.codePointAt(0);
      return code >= 33 && code <= 47 || code >= 58 && code <= 64 || code >= 91 && code <= 96 || code >= 123 && code <= 126;
    });
}

Page({
  data: {stage: 'loading', phone: '', password: '', oldPassword: '', newPassword: '', roles: [], busy: false,
    error: '', invalid: {}, invalidFlash: false},
  onShow() { this.restore(); },
  onUnload() { required.dispose(this); },
  input(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({[field]: e.detail.value, error: ''});
    required.clear(this, field);
  },
  async restore() {
    if (!api.token('base')) return this.setData({stage: 'login', error: ''});
    this.setData({stage: 'loading', error: ''});
    try {
      const main = await api.request('/identity/session', {auth: 'base'});
      if (main.user.mustChangePassword) return this.setData({stage: 'password'});
      if (api.token()) {
        try {
          const selected = await api.request('/identity/session');
          if (selected.user.role === 'teacher') return wx.redirectTo({url: '/pages/assignments/index'});
        } catch (error) {
          if (error.statusCode === 401) return this.setData({stage: 'login', error: '登录已失效，请重新登录'});
          if (error.statusCode !== 403) throw error;
        }
      }
      const roles = this.displayRoles(main.roles);
      this.setData({stage: roles.length ? 'roles' : 'error', roles, error: roles.length ? '' : '此账号没有教师身份'});
    } catch (error) {
      this.setData({stage: error.statusCode === 401 ? 'login' : 'error', error: error.message});
    }
  },
  displayRoles(roles) {
    return (roles || []).filter(item => item.role === 'teacher')
      .map(item => ({...item, label: '教师', organization: item.organization_name || ''}));
  },
  async login() {
    if (this.data.busy) return;
    const missing = ['phone', 'password'].filter(field => !String(this.data[field] || '').trim());
    if (missing.length) return required.flash(this, missing);
    if (!/^1[3-9]\d{9}$/.test(this.data.phone.trim())) return this.setData({error: '请填写有效手机号'});
    this.setData({busy: true, error: ''});
    try {
      const result = await api.login(this.data.phone.trim(), this.data.password);
      const roles = this.displayRoles(result.roles);
      this.setData({password: '', roles, stage: result.mustChangePassword ? 'password' : roles.length ? 'roles' : 'error',
        error: !result.mustChangePassword && !roles.length ? '此账号没有教师身份' : ''});
    } catch (error) { this.setData({error: error.message}); }
    finally { this.setData({busy: false}); }
  },
  async chooseRole(e) {
    if (this.data.busy) return;
    const item = this.data.roles[e.currentTarget.dataset.index];
    if (!item) return;
    this.setData({busy: true, error: ''});
    try {
      await api.selectRole(item);
      wx.redirectTo({url: '/pages/assignments/index'});
    } catch (error) { this.setData({error: error.message}); }
    finally { this.setData({busy: false}); }
  },
  async changePassword() {
    if (this.data.busy) return;
    const missing = ['oldPassword', 'newPassword'].filter(field => !String(this.data[field] || '').trim());
    if (missing.length) return required.flash(this, missing);
    if (!validNewPassword(this.data.newPassword)) return this.setData({error: '新密码须为 6—16 位，含数字、大小写字母和特殊符号'});
    this.setData({busy: true, error: ''});
    try {
      await api.changePassword(this.data.oldPassword, this.data.newPassword);
      this.setData({stage: 'login', password: '', oldPassword: '', newPassword: '', error: '密码已更新，请重新登录'});
    } catch (error) { this.setData({error: error.message}); }
    finally { this.setData({busy: false}); }
  },
  async logout() {
    this.setData({busy: true});
    try { await api.logout(); } catch (_) {}
    entryRole.clear();
    wx.reLaunch({url: '/pages/index/index'});
  }
});
