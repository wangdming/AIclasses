const api = require('../../native-api');
const required = require('../../required-fields');
const chinaDay = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);

Page({
  data: {loading: true, busy: false, error: '', invalid: {}, invalidFlash: false,
    classes: [], classIndex: 0, requestedClassId: '',
    assignedOn: chinaDay(), title: '', instructions: ''},
  onLoad(query) { this.setData({requestedClassId: String(query.classId || '')}); },
  onShow() { this.load(); },
  onUnload() { required.dispose(this); },
  async load() {
    if (!api.token()) return wx.redirectTo({url: '/pages/account/index'});
    this.setData({loading: true, error: ''});
    try {
      const [session, dashboard] = await Promise.all([api.request('/identity/session'), api.request('/identity/dashboard')]);
      if (session.user.role !== 'teacher' || !(session.permissions || []).includes('homework.assign.use'))
        throw new Error('此账号没有教师作业权限');
      const classes = dashboard.classes || [];
      const requested = classes.findIndex(item => item.id === this.data.requestedClassId);
      this.setData({classes, classIndex: requested >= 0 ? requested : 0, loading: false});
    } catch (error) { this.setData({loading: false, error: error.message}); }
  },
  input(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({[field]: e.detail.value, error: ''});
    required.clear(this, field);
  },
  pick(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({[field]: Number(e.detail.value), error: ''});
    required.clear(this, field);
  },
  publish() {
    if (this.data.busy) return;
    const selected = this.data.classes[this.data.classIndex];
    const title = this.data.title.trim();
    const missing = [];
    if (!selected) missing.push('classIndex');
    if (!this.data.assignedOn) missing.push('assignedOn');
    if (!title) missing.push('title');
    if (missing.length) return required.flash(this, missing);
    wx.showModal({title: '确认发布作业', content: `将「${title}」布置给${selected.grade_name || ''}${selected.name || ''}全班，家长可以拍照提交。`,
      success: async result => {
        if (!result.confirm) return;
        this.setData({busy: true, error: ''});
        try {
          const created = await api.request('/parent/manage/homeworks', {method: 'POST', data: {
            classId: selected.id, subject: 'chinese', title, instructions: this.data.instructions.trim(),
            assignedOn: this.data.assignedOn, taskType: 'written_school',
            gradingContentType: 'other', estimatedMinutes: 0, parentUploadEnabled: true, autoGradeEnabled: false
          }});
          wx.redirectTo({url: '/pages/assignment-detail/index?id=' + encodeURIComponent(created.homework.id)});
        } catch (error) { this.setData({error: error.message === '学校当前已关闭家长自愿拍照渠道'
          ? '学校尚未开放家长拍照渠道，请学校管理员开放后再发布可拍照提交的作业。' : error.message}); }
        finally { this.setData({busy: false}); }
      }});
  }
});
