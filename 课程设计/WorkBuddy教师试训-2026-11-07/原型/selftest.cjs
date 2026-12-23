#!/usr/bin/env node
/* 自检脚本：不联网、不调用模型。
 * 用法：node selftest.cjs
 * 作用：验证汇总规则在模拟数据上的输出是否符合预期，并打印可直接引用的结果。
 */
const D = require('./data.js');
const E = require('./engine.js');

let fail = 0;
function eq(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (ok ? '' : `  期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`));
  if (!ok) fail++;
}
function ok(name, cond, extra) {
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond ? '' : '  ' + (extra || '')));
  if (!cond) fail++;
}

console.log('\n=== 0. 数据完整性 ===');
eq('记录总数', D.RECORDS.length, 32);
eq('练习A记录数', D.RECORDS.filter(r => r.ex === 'A').length, 12);
eq('练习B记录数', D.RECORDS.filter(r => r.ex === 'B').length, 12);
eq('练习C记录数', D.RECORDS.filter(r => r.ex === 'C').length, 8);
ok('每条记录都有 ex/student/q/raw/conf/label',
  D.RECORDS.every(r => r.ex && r.student && r.q && r.raw !== undefined && r.conf && r.label));
ok('标签均在 LABELS 中定义', D.RECORDS.every(r => D.LABELS.some(l => l.code === r.label)));
ok('U0 记录一律为低置信度',
  D.RECORDS.filter(r => r.label === 'U0').every(r => r.conf === '低'));
ok('非 U0 记录中不存在“把低置信度直接判错”的样例（低置信且非 U0 的数量为 0）',
  D.RECORDS.filter(r => r.conf === '低' && r.label !== 'U0').length === 0);

console.log('\n=== 1. 无教师确认时的汇总 ===');
const s0 = E.summarize(D.RECORDS, D.EXERCISES, {}, D.META.rules);
s0.byExercise.forEach(x => {
  console.log(`\n[练习${x.ex.id}] 有记录学生 ${x.studentCount} 人，记录 ${x.recordCount} 条，低置信 ${x.lowConfidence} 条，转写不确定 ${x.uncertain} 条`);
  x.labelRows.forEach(r => {
    console.log(`   ${r.code}  学生 ${r.count} 人  记录 ${r.recordCount} 条  → ${r.level}  ${r.students.join(',')}`);
  });
});
eq('A 的共性/需关注条目', s0.byExercise[0].issues.map(i => i.code + ':' + i.level), ['E3:需关注', 'E5:需关注']);
eq('有记录学生数 A/B/C', s0.byExercise.map(x => x.studentCount), [12, 12, 8]);
eq('B 的共性/需关注条目', s0.byExercise[1].issues.map(i => i.code + ':' + i.level), ['E3:共性', 'E4:共性']);
eq('C 的共性/需关注条目', s0.byExercise[2].issues.map(i => i.code + ':' + i.level), ['P2:共性']);
eq('待追问条目数（U0 + 待追问）', s0.followups.length, 5);
ok('U0 记录全部进入待追问', D.RECORDS.filter(r => r.label === 'U0').every(r => s0.followups.some(f => f.id === r.id)));

console.log('\n=== 2. 教师确认后的变化 ===');
const confirms = {
  'A-S09-A2': { decision: '确认', note: '确实找错句' },
  'A-S11-A2': { decision: '否定', note: '她其实画了，我漏看了' },
  'B-S08-B2': { decision: '确认', note: '确认过宽' },
  'B-S01-B2': { decision: '待追问', note: '要问她是不会概括还是懒得写' }
};
const s1 = E.summarize(D.RECORDS, D.EXERCISES, confirms, D.META.rules);
const b = s1.byExercise[1].labelRows.find(r => r.code === 'E4');
ok('B/E4 已确认 1 条、待追问记为待确认、其余待确认', b.confirmed === 1 && b.pending === 3, JSON.stringify(b));
ok('被否定的记录进入待追问清单', s1.followups.some(f => f.id === 'A-S11-A2' && f.reasons.some(x => x.includes('否定'))));
ok('教师确认不改变“学生人数”口径（仍按学生去重）', b.count === 4, String(b.count));

console.log('\n=== 3. 下一课调整建议 ===');
const plan = E.buildNextLesson(s0);
plan.forEach((p, i) => {
  console.log(`\n${i + 1}. [练习${p.ex}] ${p.code}（${p.level}，${p.count} 人：${p.students.join(',')}）`);
  console.log(`   提问：${p.ask}`);
  console.log(`   例题：${p.example}`);
  console.log(`   练习：${p.practice}`);
  console.log(`   课件：${p.slide}`);
  console.log(`   新题：${p.probe}`);
});
eq('建议条数 = 各练习 issues 之和', plan.length, 5);
ok('每条建议都带“待处置”状态（教师未处置前不得直接上课）', plan.every(p => p.status === '待处置'));
ok('每条建议都附同难度新题', plan.every(p => !!p.probe));

console.log('\n=== 4. 新题表现与净耗时 ===');
const probes = {
  S09: { result: '独立正确' }, S11: { result: '提示后正确' },
  S01: { result: '仍错' }, S04: { result: '独立正确' }
};
const ps = E.probeStats(D.RECORDS, probes);
console.log('  新题表现：', JSON.stringify(ps, null, 0));
eq('新题统计总数', ps.total, 4);
const t = E.timing({ baseline: 40, collect: 12, upload: 6, recognize: 3, check: 15, revise: 5 });
console.log('  净耗时：AI 路径 ' + t.aiPath + ' 分钟；手工基线 ' + t.baseline + ' 分钟；差 ' + t.delta + ' 分钟');
ok('AI 路径比基线多 1 分钟（示例数据）', t.delta === 1);

console.log('\n=== 结果 ===');
console.log(fail === 0 ? '全部通过（' + (fail === 0 ? '0 失败' : '') + '）' : fail + ' 项失败');
process.exit(fail === 0 ? 0 : 1);
