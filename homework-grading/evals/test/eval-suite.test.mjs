import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {validateCase,gradeCheck,runSuite,coverage,manualAssessment,manifest} from '../eval-suite.mjs';

const item={id:'eval-timed-blank-001',schemaVersion:1,feature:'timed_homework',state:'gold',
  inputRef:{kind:'synthetic',locator:'fixture:blank-answer',sha256:'a'.repeat(64)},
  checks:[{criterion:'blank_or_unreadable_zero',path:'/questions/0/awardedScore',op:'equals',value:0},
    {criterion:'integer_default_points',path:'/questions/0/maxScore',op:'integer'}],
  teacherLabels:[]};
const checksHash=crypto.createHash('sha256').update(JSON.stringify(item.checks)).digest('hex');
item.teacherLabels=[{reviewer:'reviewer-'+'1'.repeat(12),approved:true,rubricVersion:'v1',checksHash}];

test('每个已登记功能都有负责人、类型、风险和独立判据',()=>{
  assert.ok(manifest.features.length>=19);
  assert.equal(new Set(manifest.features.map(feature=>feature.key)).size,manifest.features.length);
  for(const feature of manifest.features){assert.ok(feature.owner&&feature.kind&&feature.risk&&feature.criteria.length);}
});

test('高风险案例须有一位教师复核，草案不会算通过',()=>{
  assert.ok(validateCase(item));
  assert.throws(()=>validateCase({...item,teacherLabels:[]}),/人工真值/);
  const draft={...item,state:'draft',teacherLabels:[]};
  assert.deepEqual(runSuite([draft],[{caseId:item.id,output:{questions:[{awardedScore:0,maxScore:2}]}}]).total,
    {pass:0,fail:0,pending:0,unlabeled:1});
});

test('固定真值对空白作答得分、整数满分做精确回归',()=>{
  const good={questions:[{awardedScore:0,maxScore:2}]};
  const bad={questions:[{awardedScore:1,maxScore:2.5}]};
  assert.equal(runSuite([item],[{caseId:item.id,output:good}]).total.pass,1);
  assert.equal(runSuite([item],[{caseId:item.id,output:bad}]).total.fail,1);
  assert.equal(gradeCheck({path:'/notes',op:'manual'},{}),'pending');
});

test('修改期望后教师复核失效，空数据的功能覆盖不得误报通过',()=>{
  assert.throws(()=>validateCase({...item,checks:[{...item.checks[0],value:1}]}),/人工真值/);
  const report=coverage([]);
  assert.equal(report.totalGold,0);
  assert.equal(report.semanticFeatureCount,9);
  assert.equal(report.contractFeatureCount,17);
  assert.equal(report.missingGold.length,report.semanticFeatureCount);
});

test('开放式语义判据由同一位教师对每版候选结果判定',()=>{
  const manual={...item,id:'eval-timed-manual-001',checks:[{criterion:'answer_fidelity',path:'/answers',op:'manual'}],teacherLabels:[]};
  const manualHash=crypto.createHash('sha256').update(JSON.stringify(manual.checks)).digest('hex');
  manual.teacherLabels=item.teacherLabels.map(label=>({...label,checksHash:manualHash}));
  const output={answers:['示例答案']},outputHash=crypto.createHash('sha256').update(JSON.stringify(output)).digest('hex');
  const reviews=manual.teacherLabels.map(label=>({caseId:manual.id,criterion:'answer_fidelity',path:'/answers',
    reviewer:label.reviewer,checksHash:manualHash,outputHash,outcome:'pass'}));
  assert.equal(manualAssessment(manual,manual.checks[0],output,[]),'pending');
  assert.equal(runSuite([manual],[{caseId:manual.id,output}],reviews).total.pass,1);
  assert.equal(manualAssessment(manual,manual.checks[0],output,[{...reviews[0],reviewer:'reviewer-'+'3'.repeat(12)}]),'pending');
  assert.equal(manualAssessment(manual,manual.checks[0],{answers:['修改后']},reviews),'pending');
  assert.equal(manualAssessment(manual,manual.checks[0],output,[reviews[0],{...reviews[0],outcome:'fail'}]),'pending');
});
