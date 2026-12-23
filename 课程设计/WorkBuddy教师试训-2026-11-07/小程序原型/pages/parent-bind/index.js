const {request} = require('../../parent-api');
const required = require('../../required-fields');
const entryRole = require('../../entry-role');
const relation = require('../../parent-relation');
const fields = ['schoolName', 'gradeName', 'className', 'studentName', 'studentNumber', 'homeroomTeacherName'];
const filterSchools = (schools, query) => {
  const needle = String(query || '').trim().toLocaleLowerCase();
  return schools.filter(name => name.toLocaleLowerCase().includes(needle));
};

Page({
  data: {initializing: true, schoolName: '', schoolQuery: '', schools: [], filteredSchools: [],
    schoolOpen: false, schoolsLoading: false, schoolsError: '', gradeName: '', className: '', classes: [], classIndex: -1,
    studentName: '', studentNumber: '', homeroomTeacherName: '', relations: relation.options, relationIndex: -1,
    candidate: null, candidateSelected: false,
    guardianConsent: false, loading: false, error: '', invalid: {}, invalidFlash: false},
  onReady() { this.setData({initializing: false}); this.loadSchools(); },
  onUnload() { required.dispose(this); },
  async loadSchools() {
    this.setData({schoolsLoading: true, schoolsError: ''});
    try {
      const result = await request('/catalog/schools');
      if (!Array.isArray(result.schools)) throw new Error('学校目录格式错误');
      const schools = [...new Set(result.schools.filter(name => typeof name === 'string' && name.trim()))];
      this.setData({schools, filteredSchools: filterSchools(schools, this.data.schoolQuery), schoolsLoading: false});
    } catch (error) { this.setData({schoolsLoading: false, schoolsError: error.message}); }
  },
  openSchools() { this.setData({schoolOpen: true, filteredSchools: filterSchools(this.data.schools, this.data.schoolQuery)}); },
  closeSchools() { this.setData({schoolOpen: false}); wx.hideKeyboard?.(); },
  toggleSchools() { if (this.data.schoolOpen) this.closeSchools(); else this.openSchools(); },
  schoolInput(e) {
    const schoolQuery = e.detail.value;
    this.setData({schoolQuery, schoolName: '', schoolOpen: true,
      filteredSchools: filterSchools(this.data.schools, schoolQuery), classes: [], classIndex: -1,
      gradeName: '', className: '', candidate: null, candidateSelected: false, error: ''});
    required.clear(this, 'schoolName');
    required.clear(this, 'classIndex');
  },
  selectSchool(e) {
    const schoolName = String(e.currentTarget.dataset.name || '');
    if (!this.data.schools.includes(schoolName)) return;
    this.setData({schoolName, schoolQuery: schoolName, schoolOpen: false,
      classes: [], classIndex: -1, gradeName: '', className: '', candidate: null, candidateSelected: false, error: ''});
    required.clear(this, 'schoolName');
    required.clear(this, 'classIndex');
    wx.hideKeyboard?.();
    return this.findClasses();
  },
  input(e) {
    const field = e.currentTarget.dataset.field;
    const change = {[field]: e.detail.value, candidate: null, candidateSelected: false, error: ''};
    this.setData(change);
    required.clear(this, field);
  },
  consentChange(e) {
    this.setData({guardianConsent: !!e.detail.value.length});
    required.clear(this, 'guardianConsent');
  },
  async findClasses() {
    const schoolName = this.data.schoolName;
    if (!schoolName) return required.flash(this, ['schoolName']);
    this.setData({loading: true, error: '', classes: [], classIndex: -1, gradeName: '', className: '', candidate: null});
    try {
      const result = await request('/catalog/classes?schoolName=' + encodeURIComponent(schoolName));
      if (schoolName !== this.data.schoolName.trim()) return;
      const classes = (result.classes || []).map(item => ({...item, label: item.grade_name + ' · ' + item.name}));
      this.setData({classes, error: classes.length ? '' : '这所学校暂无可绑定班级，请联系学校确认家长拍照渠道和班级设置。'});
    } catch (error) { this.setData({error: error.message}); }
    finally { this.setData({loading: false}); }
  },
  pickClass(e) {
    const classIndex = Number(e.detail.value), selected = this.data.classes[classIndex];
    if (!selected) return;
    this.setData({classIndex, gradeName: selected.grade_name, className: selected.name,
      candidate: null, candidateSelected: false, error: ''});
    required.clear(this, 'classIndex');
  },
  pickRelation(e) {
    this.setData({relationIndex: Number(e.detail.value)});
    required.clear(this, 'relationIndex');
  },
  details() { return Object.fromEntries(fields.map(key => [key, String(this.data[key] || '').trim()])); },
  async findStudent() {
    const data = this.details();
    const missing = [];
    if (!data.schoolName) missing.push('schoolName');
    if (this.data.classIndex < 0) missing.push('classIndex');
    for (const field of ['studentName', 'studentNumber', 'homeroomTeacherName'])
      if (!data[field] && this.data.classIndex >= 0) missing.push(field);
    if (missing.length) return required.flash(this, missing);
    if (!/^[0-9]{1,40}$/.test(data.studentNumber)) return this.setData({error: '本班学号只能填写数字'});
    this.setData({loading: true, error: '', candidate: null, candidateSelected: false});
    try {
      const result = await request('/catalog/match-student', 'POST', data);
      if (fields.some(key => String(this.data[key] || '').trim() !== data[key])) return;
      this.setData({candidate: result.student});
    } catch (error) { this.setData({error: error.message}); }
    finally { this.setData({loading: false}); }
  },
  selectStudent() {
    if (!this.data.candidate) return;
    this.setData({candidateSelected: true, error: ''});
    required.clear(this, 'candidateSelected');
  },
  async bind() {
    if (this.data.loading) return;
    if (!this.data.candidate) return this.findStudent();
    const missing = [];
    if (!this.data.candidateSelected) missing.push('candidateSelected');
    if (this.data.relationIndex < 0 || !relation.options[this.data.relationIndex]) missing.push('relationIndex');
    if (!this.data.guardianConsent) missing.push('guardianConsent');
    if (missing.length) return required.flash(this, missing);
    const data = this.details();
    this.setData({loading: true, error: ''});
    try {
      const result = await request('/bind', 'POST', {...data, guardianRelation: relation.options[this.data.relationIndex], guardianConsent: true});
      if (result.student.name !== this.data.candidate.name || String(result.student.number) !== String(this.data.candidate.number))
        throw new Error('学生资料已变化，请重新查找');
      wx.setStorageSync('parentToken', result.token);
      wx.reLaunch({url: '/pages/parent-home/index'});
    } catch (error) { this.setData({candidate: null, candidateSelected: false, error: error.message}); }
    finally { this.setData({loading: false}); }
  },
  switchIdentity() {
    entryRole.clear();
    wx.reLaunch({url: '/pages/index/index'});
  }
});
