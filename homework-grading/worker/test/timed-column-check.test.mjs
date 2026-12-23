import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import Ajv from 'ajv';
import {columnTargets,contextRect,columnContract,checkColumns,protectColumnScores} from '../timed-column-check.mjs';
import {restoreTimedPhotoAnchor} from '../timed-page-orientation.mjs';
import {normalizeTimedScores} from '../../server/src/timed-score.js';
import {reconcileTimedScoresWithRubric} from '../../server/src/timed-rubric.js';
import {manualQueue} from '../../server/src/timed-manual-review.js';

const first={number:'三-1',prompt:'换一种说法，增强语气',studentAnswer:'这难道不',uncertainty:'行尾可能截断'};
const next={number:'三2',prompt:'仿照句式介绍一处名胜',studentAnswer:'未填写',uncertainty:''};
const edit={number:'三-3',prompt:'用修改符号修改下面一段话',uncertainty:'栏边截断'};
const page=()=>({sequenceNo:1,questions:[{...first},{...next},{...edit}]});
const alignment=rotation=>({sequenceNo:1,method:'verified_orb',orientationDegrees:rotation,answerZones:{
  三1:[restoreTimedPhotoAnchor({x:.39,y:.65,w:.23,h:.02,panel:1},rotation)],
  三2:[restoreTimedPhotoAnchor({x:.65,y:.32,w:.21,h:.04,panel:2},rotation)]}});
const observation=(extra={})=>({number:'三-1',questionIndex:0,state:'complete',text:'这难道不是吗？',
  ending:'visible',topic:'na',pattern:'na',location:'栏外折行',...extra});
const score=(extra={})=>({sequenceNo:1,questionIndex:0,questionNumber:first.number,studentAnswer:first.studentAnswer,
  maxScore:3,awardedScore:2,basis:'字迹可辨',needsReview:false,...extra});
const validate=new Ajv().compile(columnContract);

for(const rotation of [0,90,180,270])test('旋转 '+rotation+'° 同张保留栏外笔迹和右上续写，独立观察不带原判',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'columns-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const file=path.join(tmp,'photo.png');
  const square=background=>sharp({create:{width:14,height:14,channels:3,background}}).png().toBuffer();
  const upright=await sharp({create:{width:1000,height:700,channels:3,background:'white'}})
    .composite([{input:await square('red'),left:670,top:495},{input:await square('blue'),left:720,top:178}])
    .png().toBuffer();
  await sharp(upright).rotate((360-rotation)%360).png().toFile(file);
  const report={pages:[page()],templateAlignment:{pages:[alignment(rotation)]}};
  let calls=0,verified=false;
  const checks=await checkColumns({report,tmp,originals:[file],photos:[{sequenceNo:1}],runTask:async req=>{
    calls++;
    assert.equal(req.maxAttempts,1);
    assert.equal(req.taskKey,'timed_homework_page');
    assert.doesNotMatch(req.suffix,/这难道不|三-3/);
    const {data,info}=await sharp(req.images[0]).raw().toBuffer({resolveWithObject:true});
    let red=0,blue=0;
    for(let i=0;i<data.length;i+=3){
      if(i<data.length/2&&data[i]>200&&data[i+2]<50)red++;
      if(i>data.length/2&&data[i+2]>200&&data[i]<50)blue++;
    }
    assert.equal(info.channels,3);assert.ok(red>90&&blue>90);
    const response={observations:[observation(),observation({number:'三2',questionIndex:1,text:'新作答'})]};
    assert.ok(validate(response));verified=true;return response;
  }});
  assert.ok(verified);assert.equal(calls,1);
  assert.deepEqual(await fs.readdir(tmp),['photo.png']);
  assert.equal(checks.length,2);assert.equal(checks[0].mode,'strips');
  assert.equal(checks[0].originalAnswer,first.studentAnswer);
  assert.equal(report.pages[0].questions[0].studentAnswer,'这难道不是吗？');
  assert.equal(report.pages[0].questions[1].studentAnswer,'未填写');
  const scores=[score(),score({questionIndex:1,questionNumber:'三2',studentAnswer:'未填写',awardedScore:0})];
  protectColumnScores(scores,report.pages,checks);
  assert.ok(scores.every(s=>s.answerNeedsReview));assert.match(scores[1].basis,/新作答/);
});
test('纯留白偏移不漏检，其他题型和无风险题不附加补读',()=>{
  const p=page();p.questions[0].uncertainty='';p.questions[1].studentAnswer='仿写';
  p.questions.push(...['本题作文','单选题','判断正误','看拼音写字词'].map(prompt=>({...first,prompt})));
  assert.deepEqual(columnTargets(p,alignment(0)).map(c=>c.number),['三-1','三2']);
  assert.deepEqual(columnTargets(p,null),[]);
  assert.equal(contextRect({x:-.001,y:0,w:.3,h:.2},100,100),null);
  const r=contextRect({x:.75,y:0,w:.25,h:.1},1000,500);
  assert.equal(r.top,0);assert.equal(r.left+r.width,1000);
});
test('未知模板看完整原图，重复索引、错题号、截断、接口失败均不能篡改初读',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'columns-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const file=path.join(tmp,'source.jpg');
  await sharp({create:{width:80,height:40,channels:3,background:'white'}}).jpeg().toFile(file);
  for(const observations of [[observation(),observation()],[observation({number:'一-1'})],
    [observation({ending:'unclear'})],[observation({state:'cancelled'})],null]){
    const report={pages:[page()]};let width;
    const checks=await checkColumns({report,originals:[file],photos:[{sequenceNo:1}],tmp,runTask:async req=>{
      width=(await sharp(req.images[0]).metadata()).width;
      if(!observations)throw Object.assign(new Error('test'),{code:'timeout'});
      return {observations};
    }});
    assert.equal(width,80);assert.equal(checks[0].observation,null);assert.deepEqual(report.pages[0],page());
    const s=score();protectColumnScores([s],report.pages,checks);
    assert.equal(s.needsReview,true);assert.equal(s.awardedScore,2);
    assert.deepEqual(await fs.readdir(tmp),['source.jpg']);
  }
});
function review(q,o,changes){
  const row=score({questionNumber:q.number,studentAnswer:q.studentAnswer,...changes});
  const checks=[{sequenceNo:1,questionIndex:0,number:q.number,observation:o}];
  protectColumnScores([row],[{sequenceNo:1,questions:[q]}],checks);
  return row;
}
test('空白、划销、改写及句式与对象分开判断，不硬编码得分',()=>{
  const q={...next,studentAnswer:'有的像云'};
  const obs=observation({number:q.number,text:q.studentAnswer,topic:'matches',pattern:'present'});
  assert.equal(review(q,obs,{awardedScore:3}).needsReview,false);
  for(const awardedScore of [0,1,3]){
    const s=review(q,{...obs,topic:'different'},{awardedScore});
    assert.equal(s.needsReview,true);assert.equal(s.awardedScore,awardedScore);
  }
  assert.equal(review(q,{...obs,state:'cancelled',text:'',ending:'none'}).needsReview,true);
  assert.equal(review(next,{...obs,state:'blank',text:'',ending:'none'},{awardedScore:0}).needsReview,false);
  assert.equal(review({...q,uncertainty:'旧字划掉，另写新答案'},obs,{awardedScore:3}).needsReview,false);
  assert.equal(review(q,obs,{crossPageNeedsReview:true,needsReview:true}).answerNeedsReview,undefined);
  assert.equal(review(edit,obs,{basis:'末尾被截断'}).answerNeedsReview,undefined);
  assert.equal(review({...q,prompt:'结合文章说服同伴'},obs,{basis:'缺少称呼和劝说语气'}).needsReview,true);
});
test('句末看不清与没有问号分开处理，不因空白归零或字迹结案丢失人工审核',()=>{
  for(const text of ['未填写','无法辨认','难道没有']){
    const q={...first,studentAnswer:text};
    const row=review(q,observation({state:'uncertain',text:'',ending:'unclear'}),{awardedScore:null});
    const {items}=normalizeTimedScores([{sequenceNo:1,questions:[q]}],[row],{hasReference:true});
    reconcileTimedScoresWithRubric(items,{documents:[{questions:[{number:q.number,maxScore:3,answer:'参考'}]}]});
    assert.equal(items[0].needsReview,true);assert.equal(items[0].awardedScore,null);
    assert.match(items[0].basis,/栏边/);
    assert.equal(manualQueue([{id:'test',group_no:2,analysis:{questionScores:items}}]).pending.length,1);
  }
  const q={...first,studentAnswer:'难道不是吗',uncertainty:''};
  assert.equal(review(q,observation({text:q.studentAnswer}),{basis:'句末没有问号'}).needsReview,false);
  const {items}=normalizeTimedScores([{sequenceNo:1,questions:[next]}],
    [score({questionNumber:'三2',studentAnswer:'未填写',awardedScore:null})],{hasReference:true});
  assert.equal(items[0].awardedScore,0);assert.equal(items[0].needsReview,false);
});
