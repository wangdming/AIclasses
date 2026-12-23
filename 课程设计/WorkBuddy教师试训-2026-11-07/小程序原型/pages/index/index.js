const entryRole = require('../../entry-role');

function parentPage() {
  const id = wx.getStorageSync('pendingHomeworkId');
  return wx.getStorageSync('parentToken') && id
    ? '/pages/parent-homework/index?id=' + encodeURIComponent(id)
    : wx.getStorageSync('parentToken') ? '/pages/parent-home/index' : '/pages/parent-bind/index';
}

Page({
  data: {loading: true},
  onLoad(query) {
    const id = String(query?.homeworkId || '');
    if (/^[0-9a-f-]{36}$/i.test(id)) {
      wx.setStorageSync('pendingHomeworkId', id);
    }
    const day = String(query?.day || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      wx.setStorageSync('pendingDay', day);
    }
  },
  onShow() {
    const role = entryRole.current();
    if (role) wx.redirectTo({url: role === 'teacher' ? '/pages/account/index' : parentPage()});
  },
  onReady() { this.setData({loading: false}); },
  account() { entryRole.choose('teacher'); wx.redirectTo({url: '/pages/account/index'}); },
  parent() { entryRole.choose('parent'); wx.redirectTo({url: parentPage()}); }
});
