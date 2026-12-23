#!/usr/bin/env node
/* 把模拟数据与汇总结果导出为 CSV（便于用 Excel/WPS 打开、打印、贴到教研记录里）。
 * 用法：node export-tables.cjs
 * 输出：模拟数据/模拟作答记录.csv、模拟数据/汇总-三份练习.csv
 */
const fs = require('fs');
const path = require('path');
const D = require('./data.js');
const E = require('./engine.js');

const outDir = path.join(__dirname, '模拟数据');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

function csv(rows) {
  return '\ufeff' + rows.map(function (r) {
    return r.map(function (v) { return '"' + String(v === undefined || v === null ? '' : v).replace(/"/g, '""') + '"'; }).join(',');
  }).join('\r\n');
}
function labelName(code) {
  const l = D.LABELS.find(function (x) { return x.code === code; });
  return l ? l.name : code;
}
function qShort(exId, qId) {
  const ex = D.EXERCISES.find(function (e) { return e.id === exId; });
  const q = ex.questions.find(function (x) { return x.id === qId; });
  return q ? q.short : '';
}

/* 1. 记录表 */
const r1 = [['记录编号', '练习', '学生', '题号', '题目', '教师录入的转写', '转写置信', '教师标签', '标签含义', '性质', '教师备注']];
D.RECORDS.forEach(function (r) {
  r1.push([r.id, r.ex, r.student, r.q, qShort(r.ex, r.q), r.raw, r.conf, r.label, labelName(r.label),
    r.label === 'U0' ? '转写不确定（不计为错误）' : '答案/表现判定', r.note || '']);
});
fs.writeFileSync(path.join(outDir, '模拟作答记录.csv'), csv(r1), 'utf8');

/* 2. 汇总表 */
const sum = E.summarize(D.RECORDS, D.EXERCISES, {}, D.META.rules);
const r2 = [['练习', '练习名称', '有记录学生数', '标签', '标签含义', '涉及学生数', '占比', '学生', '判定']];
sum.byExercise.forEach(function (x) {
  x.labelRows.forEach(function (row) {
    r2.push([x.ex.id, x.ex.title, x.studentCount, row.code, labelName(row.code), row.count,
      (x.studentCount ? Math.round(row.count / x.studentCount * 100) : 0) + '%',
      row.students.join(' '), row.level]);
  });
});
fs.writeFileSync(path.join(outDir, '汇总-三份练习.csv'), csv(r2), 'utf8');

/* 3. 下一课方案（无教师处置的初始版本） */
const plan = E.buildNextLesson(sum);
const r3 = [['练习', '标签', '判定', '涉及学生', '提问', '例题', '练习', '课件修改', '同难度新题', '教师处置']];
plan.forEach(function (p) {
  r3.push([p.ex, p.code + ' ' + labelName(p.code), p.level, p.count + ' 人：' + p.students.join(' '),
    p.ask, p.example, p.practice, p.slide, p.probe, '（待教师填写）']);
});
fs.writeFileSync(path.join(outDir, '下一课调整-初始候选.csv'), csv(r3), 'utf8');

console.log('已导出：');
['模拟作答记录.csv', '汇总-三份练习.csv', '下一课调整-初始候选.csv'].forEach(function (f) {
  const p = path.join(outDir, f);
  console.log('  ' + p + '  ' + fs.statSync(p).size + ' bytes');
});
