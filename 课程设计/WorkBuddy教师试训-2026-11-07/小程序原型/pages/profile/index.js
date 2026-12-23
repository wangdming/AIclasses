const entryRole = require('../../entry-role');
const staff = require('../../native-api');
const parent = require('../../parent-api');
const relation = require('../../parent-relation');

Page({
  data: {role: '', loading: true, saving: false, error: '', name: '', school: '', classLabel: '',
    guardianRelation: '', relationIndex: -1, relations: relation.options},
  onShow() { this.load(); },
  async load() {
    const role = entryRole.current();
    if (!role) return wx.reLaunch({url: '/pages/index/index'});
    this.setData({role, loading: true, error: ''});
    try {
      if (role === 'teacher') {
        const response = await staff.request('/identity/session');
        if (response.user?.role !== 'teacher') throw new Error('当前身份不是教师');
        this.setData({name: response.user.displayName || '教师', school: response.user.organizationName || ''});
      } else {
        const response = await parent.request('/session');
        const student = response.student || {};
        const guardianRelation = response.guardianRelation || '';
        this.setData({name: student.name || '学生', school: student.schoolName || '',
          classLabel: [student.gradeName, student.className].filter(Boolean).join(' · '),
          guardianRelation, relationIndex: relation.options.indexOf(guardianRelation)});
      }
    } catch (error) {
      if (error.statusCode === 401) return wx.reLaunch({url: role === 'teacher' ? '/pages/account/index' : '/pages/parent-bind/index'});
      this.setData({error: error.message});
    } finally { this.setData({loading: false}); }
  },
  async pickRelation(event) {
    if (this.data.role !== 'parent' || this.data.saving) return;
    const index = Number(event.detail.value), guardianRelation = relation.options[index];
    if (!guardianRelation || guardianRelation === this.data.guardianRelation) return;
    this.setData({saving: true, error: ''});
    try {
      const response = await parent.request('/session/relation', 'PATCH', {guardianRelation});
      this.setData({guardianRelation: response.guardianRelation, relationIndex: index});
    } catch (error) { this.setData({error: error.message}); }
    finally { this.setData({saving: false}); }
  },
  rebind() {
    if (this.data.saving || this.data.role !== 'parent') return;
    wx.showModal({title: '重新选择学生', content: '解除当前设备的学生关联后，需要重新填写资料并绑定。',
      success: async result => {
        if (!result.confirm) return;
        this.setData({saving: true});
        await parent.request('/logout', 'POST').catch(() => {});
        wx.removeStorageSync('parentToken');
        wx.reLaunch({url: '/pages/parent-bind/index'});
      }});
  },
  logout() {
    if (this.data.saving) return;
    wx.showModal({title: '退出登录', content: '退出后需要重新选择身份并登录。',
      success: async result => {
        if (!result.confirm) return;
        this.setData({saving: true});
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
