const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
function page(rel, wxMock) {
  let config;
  global.Page = value => { config = value; };
  global.wx = wxMock;
  delete require.cache[require.resolve(rel)];
  require(rel);
  return Object.assign({data: {...config.data}, setData(change) { Object.assign(this.data, change); }}, config);
}

test('只打包教师家长作业及个人信息页面，所有页面提供骨架屏', () => {
  const listed = require('./app.json').pages;
  assert.deepEqual(listed, ['pages/index/index', 'pages/account/index', 'pages/assignments/index',
    'pages/assignment-compose/index', 'pages/assignment-detail/index', 'pages/daily-share/index', 'pages/parent-bind/index',
    'pages/parent-home/index', 'pages/parent-homework/index', 'pages/me/index', 'pages/profile/index']);
  const folders = fs.readdirSync(path.join(root, 'pages'), {withFileTypes: true})
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  assert.deepEqual(folders, listed.map(item => item.split('/')[1]).sort());
  for (const rel of listed) assert.ok(fs.existsSync(path.join(root, rel + '.wxml')));
  for (const rel of listed) {
    assert.equal(require(path.join(root, rel + '.json')).usingComponents['loading-skeleton'], '/components/skeleton/index');
    assert.match(fs.readFileSync(path.join(root, rel + '.wxml'), 'utf8'), /<loading-skeleton/);
  }
});

test('按钮文字保持单行，动态学校与学生信息在按钮外展示', () => {
  assert.match(fs.readFileSync(path.join(root, 'app.wxss'), 'utf8'), /button\s*\{\s*white-space:nowrap/);
  assert.match(fs.readFileSync(path.join(root, 'pages/me/index.wxss'), 'utf8'), /\.me-action>text:nth-child\(2\)\{[^}]*white-space:nowrap/);
  assert.match(fs.readFileSync(path.join(root, 'pages/account/index.wxml'), 'utf8'), /class="native-role-org">\{\{item\.organization\}\}/);
  assert.match(fs.readFileSync(path.join(root, 'pages/parent-bind/index.wxml'), 'utf8'), /class="candidate-info">\{\{candidate\.name\}\}/);
  assert.match(fs.readFileSync(path.join(root, 'work-list.wxss'), 'utf8'), /@media \(max-width:350px\)\{\.work-actions\{flex-direction:column\}/);
});

test('首页首次只选身份，重进直达所选入口，主动退出后再选择', async () => {
  const markup = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
  assert.equal((markup.match(/class="entry(?: primary)?"/g) || []).length, 2);
  const storage = {};
  let destination = '';
  const wxMock = {getStorageSync(key) { return storage[key] || ''; },
    setStorageSync(key, value) { storage[key] = value; }, removeStorageSync(key) { delete storage[key]; },
    redirectTo({url}) { destination = url; }, reLaunch({url}) { destination = url; }};
  const entryRole = require('./entry-role');
  const first = page('./pages/index/index.js', wxMock);
  first.onShow();
  assert.equal(destination, '');
  first.account();
  assert.equal(entryRole.current(), 'teacher');
  assert.equal(destination, '/pages/account/index');
  destination = '';
  page('./pages/index/index.js', wxMock).onShow();
  assert.equal(destination, '/pages/account/index');

  const api = require('./native-api');
  const originalLogout = api.logout;
  api.logout = async () => {};
  try {
    const teacher = page('./pages/me/index.js', {...wxMock, showModal({success}) { success({confirm: true}); }});
    teacher.setData({role: 'teacher'});
    teacher.logout();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(entryRole.current(), '');
    assert.equal(destination, '/pages/index/index');
  } finally { api.logout = originalLogout; }

  destination = '';
  const second = page('./pages/index/index.js', wxMock);
  second.parent();
  assert.equal(entryRole.current(), 'parent');
  assert.equal(destination, '/pages/parent-bind/index');
  storage.parentToken = 'parent-token';
  destination = '';
  page('./pages/index/index.js', wxMock).onShow();
  assert.equal(destination, '/pages/parent-home/index');
  const home = page('./pages/me/index.js', {...wxMock,
    showModal({success}) { success({confirm: true}); },
    request({success}) { success({statusCode: 200, data: {ok: true}}); }});
  home.setData({role: 'parent'});
  home.logout();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(entryRole.current(), '');
  assert.equal(storage.parentToken, undefined);
  assert.equal(destination, '/pages/index/index');
});

test('首次打开分享入口仍先选身份，家长选定后保留待看的作业', () => {
  const storage = {};
  let destination = '';
  const wxMock = {getStorageSync(key) { return storage[key] || ''; },
    setStorageSync(key, value) { storage[key] = value; },
    redirectTo({url}) { destination = url; }};
  const home = page('./pages/index/index.js', wxMock);
  home.onLoad({homeworkId: '11111111-1111-4111-8111-111111111111'});
  home.onShow();
  assert.equal(destination, '');
  storage.parentToken = 'parent-token';
  home.parent();
  assert.match(destination, /parent-homework\/index\?id=11111111/);
});

test('教师发布只开启家长拍照并关闭自动批改，作业页分享当天作业', async () => {
  const api = require('./native-api');
  const original = api.request, originalToken = api.token;
  api.token = () => 'teacher-token';
  const sent = [];
  api.request = async (route, options) => {
    sent.push({route, options});
    if (route === '/identity/session') return {user: {role: 'teacher'}, permissions: ['homework.assign.use']};
    if (route === '/identity/dashboard') return {classes: [{id: 'class-1', grade_name: '四年级', name: '4班'}]};
    if (route.startsWith('/parent/manage/collection-matrix')) return {homeworks: [], hasMore: false};
    if (route === '/parent/manage/homeworks') return {homework: {id: 'homework-1'}};
    throw new Error('unexpected route ' + route);
  };
  let nextUrl = '';
  const wxMock = {showModal({success}) { success({confirm: true}); }, navigateTo({url}) { nextUrl = url; },
    redirectTo({url}) { nextUrl = url; },
    showShareMenu() {}};
  try {
    const teacher = page('./pages/assignments/index.js', wxMock);
    await teacher.load();
    teacher.openComposer();
    assert.equal(nextUrl, '/pages/assignment-compose/index?classId=class-1');
    const composer = page('./pages/assignment-compose/index.js', wxMock);
    composer.onLoad({classId: 'class-1'});
    await composer.load();
    composer.setData({title: '测试作业', instructions: '完成第 3 页'});
    composer.publish();
    await new Promise(resolve => setImmediate(resolve));
    const post = sent.find(item => item.route === '/parent/manage/homeworks');
    assert.ok(post);
    assert.equal(post.options.data.parentUploadEnabled, true);
    assert.equal(post.options.data.autoGradeEnabled, false);
    assert.equal(post.options.data.taskType, 'written_school');
    assert.equal(post.options.data.targetStudentIds, undefined);
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'pages/assignment-compose/index.wxml'), 'utf8'), /作业类型/);
    assert.match(nextUrl, /assignment-detail/);

    teacher.shareDay();
    assert.match(nextUrl, /^\/pages\/daily-share\/index\?classId=class-1&day=\d{4}-\d{2}-\d{2}$/);
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'pages/assignment-detail/index.wxml'), 'utf8'), /生成当日全部作业图文/);
  } finally { api.request = original; api.token = originalToken; }
});

test('漏填作业标题只标记字段，不显示通用错误，也不发请求', () => {
  const teacher = page('./pages/assignment-compose/index.js', {showModal() { throw new Error('不能弹出发布确认'); }});
  teacher.setData({classes: [{id: 'class-1'}], classIndex: 0, title: ''});
  teacher.publish();
  assert.equal(teacher.data.error, '');
  assert.equal(teacher.data.invalid.title, true);
  assert.equal(teacher.data.invalid.classIndex, undefined);
  teacher.input({currentTarget: {dataset: {field: 'title'}}, detail: {value: '朗读课文'}});
  assert.equal(teacher.data.invalid.title, false);
  teacher.onUnload();
});

test('家长和教师登录漏填必填项时只标记对应输入框', async () => {
  const bind = page('./pages/parent-bind/index.js', {});
  await bind.findClasses();
  assert.equal(bind.data.error, '');
  assert.equal(bind.data.invalid.schoolName, true);
  bind.input({currentTarget: {dataset: {field: 'schoolName'}}, detail: {value: '学校登记全称'}});
  assert.equal(bind.data.invalid.schoolName, false);
  bind.onUnload();

  const account = page('./pages/account/index.js', {});
  await account.login();
  assert.equal(account.data.error, '');
  assert.equal(account.data.invalid.phone, true);
  assert.equal(account.data.invalid.password, true);
  account.onUnload();
});

test('家长列表按服务端页展示，草稿仍显示未提交', () => {
  const {homeworkDay} = require('./homework-day');
  assert.equal(homeworkDay('2026-12-18T00:00:00.000Z'), '2026-12-18');
  assert.equal(homeworkDay('2026-12-17T16:00:00.000Z'), '2026-12-18');
  const home = page('./pages/parent-home/index.js', {});
  home.setData({homeworks: [
    {id: 'one', assignedDay: homeworkDay('2026-12-17T16:00:00.000Z'), statusLabel: '照片未提交'},
    {id: 'two', assignedDay: '2026-12-17', statusLabel: '已提交'}]});
  home.filter();
  assert.deepEqual(home.data.displayed.map(item => item.id), ['one', 'two']);
  assert.equal(home.data.displayed[0].statusLabel, '照片未提交');
});

test('家长按页查询历史作业，UTC 时间戳显示上海日期', async () => {
  const requested = [];
  const wxMock = {getStorageSync() { return 'test-token'; }, request(options) {
    requested.push(options.url);
    options.success({statusCode: 200, data: options.url.endsWith('/session')
      ? {student: {name: '示例学生'}}
      : {homeworks: [{id: 'today', mode: 'photo', assigned_on: '2026-12-18T16:00:00.000Z', collection_status: 'pending'}]}});
  }};
  const home = page('./pages/parent-home/index.js', wxMock);
  await home.load();
  assert.ok(requested.some(url => url.endsWith('/homeworks?page=1&status=all')));
  assert.deepEqual(home.data.displayed.map(item => item.id), ['today']);
  assert.equal(home.data.displayed[0].assignedDay, '2026-12-19');
});

test('家长从每日作业入口进入后保留分享日期，仍可返回完整历史', () => {
  const storage = {pendingDay: '2026-12-18', parentToken: 'parent-token'};
  let removed = '';
  const wxMock = {getStorageSync(key) { return storage[key] || ''; },
    removeStorageSync(key) { removed = key; delete storage[key]; }};
  const home = page('./pages/parent-home/index.js', wxMock);
  home.load = () => {};
  home.onShow();
  assert.equal(home.data.sharedDay, '2026-12-18');
  assert.equal(removed, 'pendingDay');
  home.clearSharedDay();
  assert.equal(home.data.sharedDay, '');
});

test('教师提交情况固定三列，未交优先且照片只在有权限时预览', async () => {
  const api = require('./native-api');
  const original = api.request;
  api.request = async () => ({homework: {id: 'test', assigned_on: '2026-12-19'}, summary: {}, students: [
    {student_id: 'done', display_name: '已交', status: 'submitted', photos: [{id: 'photo'}]},
    {student_id: 'late', display_name: '逾期', status: 'missing', photos: []},
    {student_id: 'waiting', display_name: '待交', status: 'pending', photos: []},
    {student_id: 'paper', display_name: '纸本', status: 'paper_received', photos: []}
  ]});
  try {
    const detail = page('./pages/assignment-detail/index.js', {});
    detail.setData({id: 'test'});
    await detail.load();
    assert.deepEqual(detail.data.students.map(item => item.student_id), ['late', 'waiting', 'done', 'paper']);
    assert.deepEqual(detail.data.students.map(item => item.checkTone), ['overdue', 'pending', 'received', 'received']);
    assert.deepEqual(detail.data.students.map(item => item.checkSymbol), ['×', '', '✓', '✓']);
    assert.match(fs.readFileSync(path.join(root, 'pages/assignment-detail/index.wxss'), 'utf8'), /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  } finally { api.request = original; }
});

test('家长先选择班级和精确匹配学生，资料变化会取消原选择', async () => {
  const api = require('./parent-api');
  const original = api.request;
  const calls = [];
  api.request = async (route, method, body) => {
    calls.push({route, method, body});
    if (route === '/catalog/schools') return {schools: ['合成学校', '另一学校']};
    if (route.startsWith('/catalog/classes?')) return {classes: [{id: 'class-1', grade_name: '四年级', name: '4班'}]};
    if (route === '/catalog/match-student') return {student: {name: '示例学生', number: '7'}};
    if (route === '/bind') return {token: 't'.repeat(64), student: {name: '示例学生', number: '7'}};
    throw new Error('unexpected route ' + route);
  };
  let saved = '', destination = '';
  const wxMock = {setStorageSync(key, value) { if (key === 'parentToken') saved = value; },
    reLaunch({url}) { destination = url; }};
  try {
    const bind = page('./pages/parent-bind/index.js', wxMock);
    await bind.loadSchools();
    assert.deepEqual(bind.data.filteredSchools, ['合成学校', '另一学校']);
    const beforeFilter = calls.length;
    bind.schoolInput({detail: {value: '合成'}});
    assert.deepEqual(bind.data.filteredSchools, ['合成学校']);
    assert.equal(calls.length, beforeFilter);
    await bind.selectSchool({currentTarget: {dataset: {name: '合成学校'}}});
    assert.equal(bind.data.schoolOpen, false);
    assert.equal(bind.data.classes.length, 1);
    bind.pickClass({detail: {value: '0'}});
    for (const [field, value] of Object.entries({studentName: '示例学生', studentNumber: '7', homeroomTeacherName: '张老师全名'}))
      bind.input({currentTarget: {dataset: {field}}, detail: {value}});
    await bind.findStudent();
    assert.equal(bind.data.candidate.name, '示例学生');
    assert.equal(bind.data.candidateSelected, false);
    bind.selectStudent();
    bind.input({currentTarget: {dataset: {field: 'studentNumber'}}, detail: {value: '8'}});
    assert.equal(bind.data.candidateSelected, false);
    bind.input({currentTarget: {dataset: {field: 'studentNumber'}}, detail: {value: '7'}});
    await bind.findStudent();
    bind.selectStudent();
    bind.pickRelation({detail: {value: '1'}});
    bind.consentChange({detail: {value: ['yes']}});
    await bind.bind();
    assert.equal(saved, 't'.repeat(64));
    assert.equal(destination, '/pages/parent-home/index');
    assert.equal(calls.find(call => call.route === '/bind').body.homeroomTeacherName, '张老师全名');
    assert.equal(calls.find(call => call.route === '/bind').body.guardianRelation, '妈妈');
  } finally { api.request = original; }
});

test('学校筛选仅在前端进行，编辑已选学校后清除班级和学生候选', () => {
  const bind = page('./pages/parent-bind/index.js', {hideKeyboard() {}});
  bind.setData({schools: ['合成学校', '另一学校'], schoolName: '合成学校', schoolQuery: '合成学校',
    classes: [{id: 'class-1'}], classIndex: 0, candidate: {name: '示例学生'}, candidateSelected: true});
  bind.schoolInput({detail: {value: '另一'}});
  assert.deepEqual(bind.data.filteredSchools, ['另一学校']);
  assert.equal(bind.data.schoolName, '');
  assert.equal(bind.data.classIndex, -1);
  assert.equal(bind.data.candidate, null);
  bind.closeSchools();
  assert.equal(bind.data.schoolOpen, false);
  bind.openSchools();
  assert.equal(bind.data.schoolOpen, true);
});

test('个人信息从服务端读取亲属关系，修改后只写当前绑定会话', async () => {
  const entryRole = require('./entry-role');
  const api = require('./parent-api');
  const oldCurrent = entryRole.current, oldRequest = api.request;
  const calls = [];
  entryRole.current = () => 'parent';
  api.request = async (route, method, body) => {
    calls.push({route, method, body});
    if (route === '/session') return {guardianRelation: '爸爸', student: {name: '示例学生', schoolName: '合成学校', gradeName: '四年级', className: '4班'}};
    if (route === '/session/relation') return {guardianRelation: body.guardianRelation};
    throw new Error('unexpected route');
  };
  try {
    const profile = page('./pages/profile/index.js', {reLaunch() {}});
    await profile.load();
    assert.equal(profile.data.guardianRelation, '爸爸');
    await profile.pickRelation({detail: {value: '1'}});
    assert.equal(profile.data.guardianRelation, '妈妈');
    assert.deepEqual(calls[1], {route: '/session/relation', method: 'PATCH', body: {guardianRelation: '妈妈'}});
  } finally { entryRole.current = oldCurrent; api.request = oldRequest; }
});

test('家长照片上传先保存为草稿，提交后双重确认删除才能再次提交', async () => {
  const api = require('./parent-api');
  const originals = {request: api.request, uploadPhoto: api.uploadPhoto, imageFile: api.imageFile};
  let photoCount = 0, submitted = false, uploadCount = 0, submitCount = 0, deleteCount = 0, modalCount = 0;
  api.request = async route => {
    if (route === '/homeworks/homework-1') return {homework: {id: 'homework-1', mode: 'photo', status: 'published', parent_upload_enabled: true},
      submission: {status: submitted ? 'submitted' : 'draft'},
      collectionStatus: submitted ? 'submitted' : 'draft',
      photos: photoCount ? [{id: 'photo-1'}] : []};
    if (route === '/homeworks/homework-1/submit') { submitCount++; submitted = true; return {ok: true}; }
    if (route === '/homeworks/homework-1/submission') { deleteCount++; submitted = false; photoCount = 0; return {ok: true}; }
    throw new Error('unexpected route ' + route);
  };
  api.uploadPhoto = async () => { uploadCount++; photoCount++; return {id: 'photo-1'}; };
  api.imageFile = async () => '/tmp/photo-1.jpg';
  const wxMock = {getStorageSync() { return ''; }, chooseMedia({success}) { success({tempFiles: [{tempFilePath: '/tmp/new.jpg'}]}); },
    showToast() {}, showModal({success}) { modalCount++; success?.({confirm: true}); }, previewImage() {}};
  try {
    const homework = page('./pages/parent-homework/index.js', wxMock);
    homework.onLoad({id: 'homework-1'});
    await new Promise(resolve => setImmediate(resolve));
    homework.choose();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(uploadCount, 1);
    assert.equal(submitCount, 0);
    assert.equal(homework.data.submission.status, 'draft');
    await homework.submit();
    assert.equal(submitCount, 1);
    assert.equal(homework.data.submission.status, 'submitted');
    homework.deleteSubmission();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(modalCount, 2);
    assert.equal(deleteCount, 1);
    assert.equal(homework.data.submission.status, 'draft');
    homework.choose();
    await new Promise(resolve => setImmediate(resolve));
    await homework.submit();
    assert.equal(submitCount, 2);
  } finally { Object.assign(api, originals); }
});
