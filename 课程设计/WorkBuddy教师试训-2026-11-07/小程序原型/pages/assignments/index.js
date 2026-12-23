const api = require('../../native-api');
const {homeworkDay} = require('../../homework-day');
const chinaDay = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);

Page({
  data: {loading: true, querying: false, error: '', classes: [], classIndex: 0,
    homeworks: [], displayed: [], filterMode: 'all', displayName: '', page: 1, hasMore: false},
  onShow() { this.load(); },
  pick(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({[field]: Number(e.detail.value)});
    if (field === 'classIndex') this.queryPage(1);
  },
  changeFilter(e) { this.setData({filterMode: e.currentTarget.dataset.mode}); this.queryPage(1); },
  filter() {
    const homeworks = this.data.homeworks;
    this.setData({displayed: this.data.filterMode === 'pending'
      ? homeworks.filter(item => Number(item.submitted_count || 0) + Number(item.paper_received_count || 0) < Number(item.target_count || 0))
      : homeworks});
  },
  async load() {
    if (!api.token()) return wx.redirectTo({url: '/pages/account/index'});
    this.setData({loading: true, error: ''});
    try {
      const [session, dashboard] = await Promise.all([api.request('/identity/session'), api.request('/identity/dashboard')]);
      if (session.user.role !== 'teacher' || !(session.permissions || []).includes('homework.assign.use'))
        throw new Error('此账号没有教师作业权限');
      const classes = dashboard.classes || [];
      this.setData({classes, displayName: session.user.displayName || '教师',
        classIndex: Math.min(this.data.classIndex, Math.max(0, classes.length - 1)), loading: false});
      await this.queryPage(1);
    } catch (error) { this.setData({loading: false, error: error.message}); }
  },
  async queryPage(page) {
    const selected = this.data.classes[this.data.classIndex];
    const requestId = (this.queryRequestId || 0) + 1;
    this.queryRequestId = requestId;
    if (!selected) return this.setData({homeworks: [], displayed: [], page: 1, hasMore: false});
    this.setData({querying: true, error: ''});
    try {
      const result = await api.request('/parent/manage/collection-matrix' +
        `?classId=${encodeURIComponent(selected.id)}&page=${page}&status=${this.data.filterMode}`);
      if (requestId !== this.queryRequestId) return;
      this.setData({homeworks: (result.homeworks || []).map(item => ({...item,
        assignedDay: homeworkDay(item.assigned_on)})), page, hasMore: !!result.hasMore, querying: false});
      this.filter();
    } catch (error) {
      if (requestId === this.queryRequestId) this.setData({querying: false, error: '作业查询失败：' + error.message});
    }
  },
  pageChanged(e) {
    const next = this.data.page + Number(e.currentTarget.dataset.step);
    if (next < 1 || (next > this.data.page && !this.data.hasMore)) return;
    this.queryPage(next);
  },
  open(e) { wx.navigateTo({url: '/pages/assignment-detail/index?id=' + encodeURIComponent(e.currentTarget.dataset.id)}); },
  openComposer() {
    const selected = this.data.classes[this.data.classIndex];
    if (!selected) return;
    wx.navigateTo({url: '/pages/assignment-compose/index?classId=' + encodeURIComponent(selected.id)});
  },
  shareDay() {
    const selected = this.data.classes[this.data.classIndex];
    if (!selected) return;
    wx.navigateTo({url: '/pages/daily-share/index?classId=' + encodeURIComponent(selected.id) +
      '&day=' + chinaDay()});
  },
});
