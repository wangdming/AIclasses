const api = require('../../native-api');
const {homeworkDay} = require('../../homework-day');
const labels = {pending: '待交', missing: '逾期未交', draft: '照片未提交', paper_received: '已收纸本', submitted: '已提交照片', late: '迟交照片已收', conflict: '提交待核对', exempt: '免交'};
const submitted = new Set(['submitted', 'late', 'paper_received']);
const priority = status => submitted.has(status) ? 2 : status === 'exempt' ? 1 : 0;

Page({
  data: {id: '', loading: true, error: '', homework: null, students: [], summary: null},
  onLoad(query) { this.setData({id: query.id || ''}); },
  onShow() { this.load(); },
  async load() {
    if (!this.data.id) return this.setData({loading: false, error: '缺少作业编号'});
    this.setData({loading: true, error: ''});
    try {
      const result = await api.request('/parent/manage/homeworks/' + encodeURIComponent(this.data.id) + '/submissions');
      this.setData({loading: false, homework: {...result.homework, assignedDay: homeworkDay(result.homework.assigned_on)}, summary: result.summary,
        students: (result.students || []).map((item, index) => ({...item, originalIndex: index,
          photos: item.photos || [], statusLabel: labels[item.status] || item.status,
          checkTone: item.status === 'missing' ? 'overdue' : submitted.has(item.status) ? 'received' : 'pending',
          checkSymbol: item.status === 'missing' ? '×' : submitted.has(item.status) ? '✓' : ''}))
          .sort((left, right) => priority(left.status) - priority(right.status) || left.originalIndex - right.originalIndex)});
    } catch (error) { this.setData({loading: false, error: error.message}); }
  },
  async preview(e) {
    const student = this.data.students.find(item => item.student_id === e.currentTarget.dataset.id);
    if (!student || !(student.photos || []).length) return;
    try {
      wx.showLoading({title: '读取照片'});
      const paths = [];
      for (const photo of student.photos) {
        const route = photo.source === 'teacher' ? '/parent/manage/teacher-photos/' : '/parent/manage/photos/';
        paths.push(await api.download(route + encodeURIComponent(photo.id)));
      }
      wx.hideLoading();
      wx.previewImage({current: paths[0], urls: paths});
    } catch (error) { wx.hideLoading(); this.setData({error: '照片读取失败：' + error.message}); }
  }
});
