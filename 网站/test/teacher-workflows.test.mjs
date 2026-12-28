import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {collectionStatus,collectionSummary} from '../../homework-grading/server/src/collection-status.js';
import {buildCollectionMatrix} from '../src/grading/collection-matrix.js';
import {teacherTasks, product, productPath, productTitle, productDescription, metadata, features} from '../scripts/public-pages.mjs';

test('四人班在截止后补交，纸本单列、免交不入分母、迟交已含在照片内',()=>{
  const due_at='2026-12-28T18:00:00+08:00';
  const roster=['甲','乙','丙','丁'].map((id,i)=>({id,student_number:String(i+1),display_name:id}));
  const initial=[{effective_source:'photo',effective_submitted_at:due_at},
    {paper_received_at:due_at},{draft_count:2},{exempt_at:due_at}];
  for (const late of [false,true]) {
    const now=new Date(late?'2026-12-28T18:30:00+08:00':'2026-12-28T18:10:00+08:00');
    const students=initial.map((r,i)=>({...r,due_at,student_id:roster[i].id}));
    if(late) Object.assign(students[2],{effective_source:'photo',effective_submitted_at:now.toISOString()});
    const s=collectionSummary(students,now);
    assert.deepEqual([s.target,s.submitted,s.late,s.paper_received,s.missing,s.exempt],
      late?[3,2,1,1,0,1]:[3,1,0,1,1,1]);
    const rows=buildCollectionMatrix(roster,[{id:'a'}],[{students:students.map(r=>({...r,status:collectionStatus(r,now)}))}]);
    assert.deepEqual(rows.filter(r=>r.missing).map(r=>r.id),late?[]:['丙']);
    assert.equal(rows.filter(r=>r.received).length,late?3:2);
    assert.equal(rows.find(r=>r.id==='丁').total,0);
  }
});

test('产品说明与教师工作台关键入口一致',()=>{
  const read=file=>readFileSync(new URL('../src/grading/'+file,import.meta.url),'utf8');
  for(const [file,labels] of [
    ['teacher-shell.js',['收作业','限时作业批改']],
    ['assignments.js',['查看收取情况','迟交照片已收']],
    ['timed-homework.js',['查看原图','保存逐题核对','确认教师审定']]]) {
    for(const label of labels) assert.ok(read(file).includes(label)&&teacherTasks.includes(label),label);
  }
  assert.equal(product.split('id="teacher-tasks"').length,2);
  const html=metadata(productPath,productTitle,productDescription,x=>x);
  const app=JSON.parse(html.match(/<script[^>]+>(.*?)<\/script>/)[1])['@graph'].at(-1).mainEntity;
  assert.deepEqual(app.featureList,features);
  assert.equal(app['@id'],'https://www.wswy.top/keyeshixiu.html#software');
});
