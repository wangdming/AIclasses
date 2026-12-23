import test from 'node:test';
import assert from 'node:assert/strict';
import {settleTimedVisibleUncertainty} from '../timed-visible-uncertainty.mjs';

const pages=[{sequenceNo:2,questions:[{number:'二-3'},{number:'二-6(2)'},{number:'二-6(3)'}]}];
const standards=[{number:'二-3',maxScore:2,answer:'C'},
  {number:'二-6(2)',maxScore:2,answer:'三个没有句式'},
  {number:'二-6(3)',maxScore:2,answer:'使用指定词语'}];

test('单选多处笔迹保留待核，已明确给分的裁切文字按可见内容结案',()=>{
  const scores=[
    {sequenceNo:2,questionIndex:0,maxScore:2,awardedScore:null,needsReview:true,
      studentAnswer:'A、B、C旁均有手写标记',basis:'B、C均有勾选标记，无法明确最终所选选项。'},
    {sequenceNo:2,questionIndex:1,maxScore:2,awardedScore:2,needsReview:true,
      studentAnswer:'没有放大镜，没有观察箱，没有图鉴',basis:'右侧末尾被裁切，三个句式正确，给2分。'},
    {sequenceNo:2,questionIndex:2,maxScore:2,awardedScore:1,needsReview:true,
      studentAnswer:'转眼进洞，一会儿出来',basis:'部分补注辨认误差，酌情给1分。'}];
  const result=settleTimedVisibleUncertainty(scores,pages,standards);
  assert.deepEqual(result.settled.map(item=>item.reason),
    ['visible_score','visible_score']);
  assert.deepEqual(result.scores.map(item=>[item.awardedScore,item.needsReview]),
    [[null,true],[2,false],[1,false]]);
  assert.equal(scores[0].awardedScore,null);
});

test('无多个选择、无明确给分或满分冲突仍保持待核',()=>{
  const scores=[
    {sequenceNo:2,questionIndex:0,maxScore:2,awardedScore:null,needsReview:true,
      studentAnswer:'C',basis:'字迹模糊，无法判断最终选择。'},
    {sequenceNo:2,questionIndex:1,maxScore:2,awardedScore:1,needsReview:true,
      studentAnswer:'没有放大镜',basis:'右侧裁切，可能得1分，仍需核对。'},
    {sequenceNo:2,questionIndex:2,maxScore:3,awardedScore:1,needsReview:true,
      studentAnswer:'转眼进洞',basis:'字迹模糊，给1分。'}];
  const result=settleTimedVisibleUncertainty(scores,pages,standards);
  assert.equal(result.settled.length,0);
  assert.deepEqual(result.scores,scores);
});

test('无法辨认的整题按零分，已明确辨认的分项保留，不将标准分误认为学生得分',()=>{
  const page=[{sequenceNo:1,questions:[{number:'一-1'},{number:'一-3'},
    {number:'三-1'},{number:'三-2'}]}];
  const rubric=[{number:'一-1',maxScore:2,answer:'bó；shà'},
    {number:'一-3',maxScore:4,answer:'部首、笔画、义项'},
    {number:'三-1',maxScore:2,answer:'偷；想要'},
    {number:'三-2',maxScore:4,answer:'起因、经过、结果'}];
  const scores=[
    {sequenceNo:1,questionIndex:0,maxScore:2,awardedScore:null,needsReview:true,
      studentAnswer:'薄：bó、báo；霎：sà、shà（无法确认对勾位置）',
      basis:'照片中无法确认学生实际画勾的位置，不能可靠给分。'},
    {sequenceNo:1,questionIndex:1,maxScore:4,awardedScore:1,needsReview:true,
      studentAnswer:'舍；4；无法辨认；③',
      basis:'学生前两项错误，③正确，得1分；另一项手写笔迹无法辨认。'},
    {sequenceNo:1,questionIndex:2,maxScore:2,awardedScore:null,needsReview:true,
      studentAnswer:'无法辨认；无法辨认',
      basis:'标准规定每项1分。学生两处字迹潦草，无法判断正误，暂不给分。'},
    {sequenceNo:1,questionIndex:3,maxScore:4,awardedScore:null,needsReview:true,
      studentAnswer:'起因：无法辨认；经过：无法辨认；结果未填写',
      basis:'标准满分4分。关键内容不能可靠核实，结果只见印刷文字。'}];
  const result=settleTimedVisibleUncertainty(scores,page,rubric);
  assert.deepEqual(result.scores.map(item=>[item.awardedScore,item.needsReview]),
    [[0,false],[1,false],[0,false],[0,false]]);
  assert.deepEqual(result.settled.map(item=>item.reason),
    ['unreadable_zero','visible_score','unreadable_zero','unreadable_zero']);
});

test('同页不同题号旁字母可能被合并，给零分或满分都不能靠字母计数结案',()=>{
  const page=[{sequenceNo:2,questions:[{number:'二-3'}]}];
  const rubric=[{number:'二-3',maxScore:2,answer:'C'}];
  const score={sequenceNo:2,questionIndex:0,maxScore:2,awardedScore:2,needsReview:true,
    studentAnswer:'C、A',basis:'照片中主要标记为C，但另有A笔迹，最终作答存在歧义。'};
  const result=settleTimedVisibleUncertainty([score],page,rubric);
  assert.equal(result.scores[0].awardedScore,2);
  assert.equal(result.scores[0].needsReview,true);
  assert.equal(score.awardedScore,2);
  const zero=settleTimedVisibleUncertainty([{...score,awardedScore:0}],page,rubric);
  assert.equal(zero.scores[0].awardedScore,0);
  assert.equal(zero.scores[0].needsReview,true);
});

test('笔迹不够清晰但已依据轮廓判出两个分项时保留明示得分',()=>{
  const result=settleTimedVisibleUncertainty([{
    sequenceNo:5,questionIndex:0,maxScore:2,awardedScore:2,needsReview:true,
    studentAnswer:'第一空C；第二空B',
    basis:'学生第一空C正确，第二空笔迹不够清晰，依据轮廓辨认为B，按正确计2分。'
  }],[{sequenceNo:5,questions:[{number:'四-4(1)'}]}],
  [{number:'四-4(1)',maxScore:2,answer:'C；B'}]);
  assert.equal(result.scores[0].awardedScore,2);
  assert.equal(result.scores[0].needsReview,false);
});

test('客观数字答案与标准一致且评分依据明确给满分时不留空分',()=>{
  const page=[{sequenceNo:4,questions:[{number:'四（一）-3'}]}];
  const rubric=[{number:'四（一）-3',maxScore:3,answer:'200元'}];
  const base={sequenceNo:4,questionIndex:0,maxScore:3,awardedScore:null,
    needsReview:true,studentAnswer:'200',
    basis:'学生写的数字可辨为200，与参考答案一致，故给3分；字迹潦草，保留人工复核。'};
  const result=settleTimedVisibleUncertainty([base],page,rubric);
  assert.deepEqual(result.settled.map(item=>item.reason),
    ['visible_numeric_answer_matches_reference']);
  assert.equal(result.scores[0].awardedScore,3);
  assert.equal(result.scores[0].needsReview,false);
  assert.equal(base.awardedScore,null);
  assert.equal(settleTimedVisibleUncertainty([{...base,studentAnswer:'20'}],page,rubric)
    .settled.length,0);
  assert.equal(settleTimedVisibleUncertainty([{...base,basis:'可能是200，故给3分'}],page,rubric)
    .settled.length,0);
});

test('跨页候选不得被同页可见证据规则自动结案',()=>{
  const page=[{sequenceNo:2,questions:[{number:'三-2'}]}];
  const rubric=[{number:'三-2',maxScore:3,answer:'200元'}];
  const score={sequenceNo:2,questionIndex:0,maxScore:3,awardedScore:3,
    needsReview:true,crossPageNeedsReview:true,studentAnswer:'200',
    basis:'第3页页首的续答与参考答案一致，故给3分。'};
  const result=settleTimedVisibleUncertainty([score],page,rubric);
  assert.equal(result.scores[0].needsReview,true);
  assert.deepEqual(result.settled,[]);
});
