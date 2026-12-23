const entryRole = require('../../entry-role');
const staff = require('../../native-api');
const parent = require('../../parent-api');

Page({
  data: {role: '', loading: true, busy: false, error: '', name: '', school: '', classLabel: '', relation: ''},
  onShow() { this.load(); },
  async load() {
    const role = entryRole.current();
    if (!role) return wx.reLaunch({url: '/pages/index/index'});
    if (role === 'teacher' && !staff.token()) return wx.reLaunch({url: '/pages/account/index'});
    if (role === 'parent' && !parent.token()) return wx.reLaunch({url: '/pages/parent-bind/index'});
    this.setData({role, loading: true, error: ''});
    try {
      if (role === 'teacher') {
        const response = await staff.request('/identity/session');
        if (response.user?.role !== 'teacher') throw new Error('当前身份不是教师');
        this.setData({name: response.user.displayName || '教师', school: response.user.organizationName || '', classLabel: ''});
      } else {
        const response = await parent.request('/session');
        const student = response.student || {};
        this.setData({name: student.name || '学生', school: student.schoolName || '', relation: response.guardianRelation || '',
          classLabel: [student.gradeName, student.className].filter(Boolean).join(' · ')});
      }
    } catch (error) {
      if (error.statusCode === 401) return wx.reLaunch({url: role === 'teacher' ? '/pages/account/index' : '/pages/parent-bind/index'});
      this.setData({error: error.message});
    } finally { this.setData({loading: false}); }
  },
  openProfile() { wx.navigateTo({url: '/pages/profile/index'}); },
  rebind() {
    if (this.data.busy || this.data.role !== 'parent') return;
    wx.showModal({title: '重新选择学生', content: '解除当前设备的学生关联后，需要重新填写资料并绑定。',
      success: async result => {
        if (!result.confirm) return;
        this.setData({busy: true});
        await parent.request('/logout', 'POST').catch(() => {});
        wx.removeStorageSync('parentToken');
        wx.reLaunch({url: '/pages/parent-bind/index'});
      }});
  },
  logout() {
    if (this.data.busy) return;
    wx.showModal({title: '退出登录', content: '退出后需要重新选择身份并登录。',
      success: async result => {
        if (!result.confirm) return;
        this.setData({busy: true});
        try {
          if (this.data.role === 'teacher') await staff.logout();
          else await parent.request('/logout', 'POST');
        } catch (_) {
          if (this.data.role === 'teacher') staff.clearSession();
          else wx.removeStorageSync('parentToken');
        }
        if (this.data.role === 'parent') wx.removeStorageSync('parentToken');
        entryRole.clear();
        wx.reLaunch({url: '/pages/index/index'});
      }});
  }
});
