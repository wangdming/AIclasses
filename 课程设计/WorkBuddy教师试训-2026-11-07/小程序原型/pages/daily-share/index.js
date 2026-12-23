const api = require('../../native-api');
const poster = require('../../share-poster');
const {homeworkDay} = require('../../homework-day');
const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
const same = (left, right) => String(left || '') === String(right || '');

async function getDailyDetails(classId, day) {
  const list = [];
  for (let page = 1; page <= 1000; page++) {
    const result = await api.request('/parent/manage/collection-matrix?classId=' +
      encodeURIComponent(classId) + '&from=' + day + '&to=' + day + '&page=' + page);
    if (!Array.isArray(result.homeworks)) throw new Error('作业清单格式错误');
    for (const item of result.homeworks) {
      if (!same(item.class_id, classId) || homeworkDay(item.assigned_on) !== day)
        throw new Error('作业清单与所选班级或日期不符');
      list.push(item);
    }
    if (!result.hasMore) break;
    if (page === 1000) throw new Error('作业清单页数过多，无法确认已读取完整');
  }
  const details = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({length: Math.min(4, list.length)}, async () => {
    while (next < list.length) {
      const index = next++;
      const result = await api.request('/parent/manage/homeworks/' +
        encodeURIComponent(list[index].id) + '/submissions');
      const homework = result.homework;
      if (!homework || !same(homework.id, list[index].id) || !same(homework.class_id, classId) ||
          homeworkDay(homework.assigned_on) !== day)
        throw new Error('作业详情与清单不一致');
      details[index] = homework;
    }
  }));
  details.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')) ||
    String(a.id).localeCompare(String(b.id)));
  return {homeworks: details, gradeName: list[0]?.grade_name || details[0]?.grade_name || '',
    className: list[0]?.class_name || details[0]?.class_name || ''};
}

Page({
  data: {classId: '', day: '', loading: true, error: '', imageError: '', imagePath: '',
    shareText: '', canvasHeight: 1, count: 0},
  onLoad(query) {
    const classId = String(query.classId || '');
    const day = String(query.day || '');
    this.setData({classId, day});
    if (!classId || !validDay(day)) return this.setData({loading: false, error: '缺少班级或日期'});
    wx.showShareMenu({menus: ['shareAppMessage']});
    this.load();
  },
  onReady() { this.ready = true; if (this.readyResolve) this.readyResolve(); },
  waitForReady() { return this.ready ? Promise.resolve() : new Promise(resolve => { this.readyResolve = resolve; }); },
  async load() {
    const {classId, day} = this.data;
    this.setData({loading: true, error: '', imageError: '', imagePath: '', shareText: ''});
    try {
      const result = await getDailyDetails(classId, day);
      const content = poster.buildDailyShare({day, gradeName: result.gradeName,
        className: result.className, homeworks: result.homeworks});
      this.setData({shareText: content.text, count: content.items.length});
      await this.waitForReady();
      await this.render(content);
      this.setData({loading: false});
    } catch (error) {
      this.setData({loading: false, error: '生成每日作业图文失败：' + error.message});
    }
  },
  async render(content) {
    const canvas = await new Promise((resolve, reject) => {
      wx.createSelectorQuery().in(this).select('#posterCanvas').fields({node: true, size: true})
        .exec(result => result?.[0]?.node ? resolve(result[0].node) : reject(new Error('画布初始化失败')));
    });
    const context = canvas.getContext('2d');
    const layout = poster.layoutPoster(content, (font, text) => {
      context.font = font;
      return context.measureText(text).width;
    });
    await new Promise(resolve => this.setData({canvasHeight: layout.height}, resolve));
    canvas.width = layout.width;
    canvas.height = layout.height;
    poster.drawPoster(context, layout);
    const imagePath = await new Promise((resolve, reject) => wx.canvasToTempFilePath({
      canvas, fileType: 'png',
      success: result => resolve(result.tempFilePath),
      fail: error => reject(new Error(error.errMsg || '图片导出失败'))
    }));
    this.setData({imagePath});
  },
  shareImage() {
    if (!this.data.imagePath) return;
    if (!wx.showShareImageMenu) return this.setData({imageError: '当前微信版本不支持直接分享图片，请先保存到相册。'});
    wx.showShareImageMenu({path: this.data.imagePath,
      fail: error => { if (!String(error.errMsg || '').includes('cancel'))
        this.setData({imageError: '图片分享失败：' + error.errMsg}); }});
  },
  saveImage() {
    if (!this.data.imagePath) return;
    wx.saveImageToPhotosAlbum({filePath: this.data.imagePath,
      success: () => wx.showToast({title: '已保存到相册'}),
      fail: error => this.setData({imageError: '保存图片失败：' + error.errMsg})});
  },
  copyText() {
    wx.setClipboardData({data: this.data.shareText,
      success: () => wx.showToast({title: '文字已复制'}),
      fail: error => this.setData({imageError: '复制文字失败：' + error.errMsg})});
  },
  onShareAppMessage() {
    return {title: `${this.data.day} · 每日作业`,
      path: '/pages/index/index?day=' + encodeURIComponent(this.data.day), imageUrl: '/assets/share.png'};
  }
});

module.exports.getDailyDetails = getDailyDetails;
