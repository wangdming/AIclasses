const {request, token} = require('../../parent-api');
const {homeworkDay} = require('../../homework-day');
const labels = {pending: '待交', missing: '逾期未交', draft: '照片未提交', paper_received: '教师已收纸本', submitted: '已提交', late: '迟交已收', conflict: '提交待核对', exempt: '免交'};
const pendingStatuses = new Set(['pending', 'missing', 'draft', 'conflict']);

Page({
  data: {student: null, homeworks: [], displayed: [], filterMode: 'all', sharedDay: '', page: 1, hasMore: false,
    loading: true, error: ''},
  onShow() {
    if (!token()) return wx.reLaunch({url: '/pages/parent-bind/index'});
    const pending = wx.getStorageSync('pendingHomeworkId');
    if (pending) {
      wx.removeStorageSync('pendingHomeworkId');
      return wx.navigateTo({url: '/pages/parent-homework/index?id=' + encodeURIComponent(pending)});
    }
    const sharedDay = wx.getStorageSync('pendingDay');
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(sharedDay || ''))) {
      wx.removeStorageSync('pendingDay');
      this.setData({sharedDay});
    }
    this.load(1);
  },
  async load(page = 1) {
    page = Number.isInteger(page) ? page : 1;
    const requestId = (this.loadRequestId || 0) + 1;
    this.loadRequestId = requestId;
    this.setData({loading: true, error: ''});
    try {
      const [session, list] = await Promise.all([request('/session'), request('/homeworks?page=' + page +
        '&status=' + this.data.filterMode + (this.data.sharedDay ? '&day=' + encodeURIComponent(this.data.sharedDay) : ''))]);
      if (requestId !== this.loadRequestId) return;
      const homeworks = (list.homeworks || []).filter(item => item.mode === 'photo').map(item => ({...item,
        assignedDay: homeworkDay(item.assigned_on),
        statusLabel: labels[item.collection_status] || '待交'}));
      this.setData({student: session.student, homeworks, page, hasMore: !!list.hasMore, loading: false});
      this.filter();
    } catch (error) {
      if (requestId !== this.loadRequestId) return;
      if (error.statusCode === 401) return wx.reLaunch({url: '/pages/parent-bind/index'});
      this.setData({loading: false, error: error.message});
    }
  },
  changeFilter(e) { this.setData({filterMode: e.currentTarget.dataset.mode}); this.load(1); },
  clearSharedDay() { this.setData({sharedDay: ''}); this.load(1); },
  filter() {
    this.setData({displayed: this.data.filterMode === 'pending'
      ? this.data.homeworks.filter(item => pendingStatuses.has(item.collection_status)) : this.data.homeworks});
  },
  pageChanged(e) {
    const next = this.data.page + Number(e.currentTarget.dataset.step);
    if (next < 1 || next > this.data.page && !this.data.hasMore) return;
    this.load(next);
  },
  open(e) { wx.navigateTo({url: '/pages/parent-homework/index?id=' + encodeURIComponent(e.currentTarget.dataset.id)}); },
});
