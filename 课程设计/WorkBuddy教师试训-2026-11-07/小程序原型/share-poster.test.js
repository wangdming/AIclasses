const test = require('node:test');
const assert = require('node:assert/strict');
const poster = require('./share-poster');
const api = require('./native-api');

test('每日作业跨页全量获取，图片与文字从同一份字段生成', async () => {
  const original = api.request;
  const calls = [];
  api.request = async route => {
    calls.push(route);
    if (route.includes('collection-matrix')) {
      const page = Number(new URL('https://local.test' + route).searchParams.get('page'));
      return {homeworks: page === 1 ? [{id: '1', class_id: 'c', assigned_on: '2026-12-17T16:00:00.000Z', grade_name: '四年级', class_name: '4班'}]
        : [{id: '2', class_id: 'c', assigned_on: '2026-12-18'}], hasMore: page === 1};
    }
    if (route.includes('/homeworks/1/')) return {homework: {id: '1', class_id: 'c', assigned_on: '2026-12-17T16:00:00.000Z',
      subject_code: 'chinese', title: '第一项', instructions: '完成课文朗读', created_at: '2026-12-18T01:00:00Z'},
      students: [{display_name: '不应出现在分享中'}]};
    if (route.includes('/homeworks/2/')) return {homework: {id: '2', class_id: 'c', assigned_on: '2026-12-18',
      subject_code: 'math', title: '第二项', instructions: '完成第 2 页\n拍照提交', created_at: '2026-12-18T02:00:00Z'}};
    throw new Error('unexpected route ' + route);
  };
  global.Page = () => {};
  try {
    const {getDailyDetails} = require('./pages/daily-share/index');
    const result = await getDailyDetails('c', '2026-12-18');
    assert.equal(calls.filter(route => route.includes('collection-matrix')).length, 2);
    const content = poster.buildDailyShare({day: '2026-12-18', gradeName: result.gradeName,
      className: result.className, homeworks: result.homeworks});
    assert.deepEqual(content.items.map(item => item.titleLine), ['1. 第一项', '2. 第二项']);
    assert.match(content.text, /科目：语文\n1\. 第一项\n要求：完成课文朗读/);
    assert.match(content.text, /科目：数学\n2\. 第二项\n要求：完成第 2 页\n拍照提交/);
    assert.ok(!content.text.includes('不应出现在分享中'));
    const layout = poster.layoutPoster(content, (_, text) => Array.from(text).length * 30);
    assert.ok(layout.height > 0);
    const imageText = layout.commands.filter(command => command.kind === 'text').map(command => command.text).join('');
    for (const fragment of ['每日作业', '四年级', '第一项', '完成课文朗读', '第二项', '拍照提交'])
      assert.ok(imageText.includes(fragment));
    assert.equal(content.items.length, 2);
  } finally { api.request = original; }
});

test('某一页读取失败时拒绝生成不完整的每日作业', async () => {
  const original = api.request;
  api.request = async route => {
    if (route.includes('page=1')) return {homeworks: [{id: '1', class_id: 'c', assigned_on: '2026-12-18'}], hasMore: true};
    throw new Error('第二页不可用');
  };
  global.Page = () => {};
  try {
    const {getDailyDetails} = require('./pages/daily-share/index');
    await assert.rejects(getDailyDetails('c', '2026-12-18'), /第二页不可用/);
  } finally { api.request = original; }
});

test('较长作业要求逐行排版，文字不截断', () => {
  const requirements = '请完成课本第十二页。'.repeat(80);
  const content = poster.buildDailyShare({day: '2026-12-18', gradeName: '四年级', className: '4班',
    homeworks: [{id: 'x', subject_code: 'chinese', title: '朗读与练习', instructions: requirements}]});
  const layout = poster.layoutPoster(content, (_, text) => Array.from(text).length * 28);
  const imageText = layout.commands.filter(command => command.kind === 'text').map(command => command.text).join('');
  assert.ok(layout.height > 2000);
  assert.ok(imageText.includes('要求：'));
  assert.ok(imageText.includes(requirements));
  assert.ok(content.text.includes(requirements));
});
