import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {essayPolicy,applyEssayPolicy,unreadableState,confirmUnreadable,locationGaps,pendingLocations} from '../src/timed-chinese-policy.js';
import {visibleBasis,coverTotal} from '../src/answer-ink.js';
import {manualQueue} from '../src/timed-manual-review.js';
import {renderTimedMarkedImage} from '../src/timed-marked-image.js';
import {normalizeTimedRubric} from '../src/timed-rubric.js';

test('来源只在显示层清理，保留实际评分解释、学生内容和普通题号',()=>{
  for(const key of ['四(二)-2','四（二）-2','三-3题评分细则','三-1']){
    assert.equal(visibleBasis('依据评分标准图片合集 a03018540d4ccccada4f中'+key+'，缺少问号。'),'缺少问号。');
  }
  assert.equal(visibleBasis('评分标准图片合集第六单元测试卷二-2答案及评分细则：B符合题意。'),'B符合题意。');
  assert.equal(visibleBasis('来源文件：评分标准图片合集 a03018540d4ccccada4f中四(二)-2，满分3分。'),'满分3分。');
  assert.equal(visibleBasis('四（二）-2 学生改选 B。'),'四（二）-2 学生改选 B。');
});
test('首页只画已确定的总分，包括真实的零分和小数分',async()=>{
  assert.equal(coverTotal(null,800,1200),null);
  assert.equal(coverTotal('',800,1200),null);
  assert.equal(coverTotal('0.00',800,1200).text,'总分 0');
  const input=await sharp({create:{width:600,height:800,channels:3,background:'#fff'}}).png().toBuffer();
  for(const score of [null,0,52.5]){
    const result=await renderTimedMarkedImage(input,[],{totalScore:score});
    const {data,info}=await sharp(result).removeAlpha().raw().toBuffer({resolveWithObject:true});
    let red=0;
    for(let i=0;i<data.length;i+=3)if(data[i]>150&&data[i+1]<100){
      red++;assert.ok(i/3%info.width>info.width/2&&i/3/info.width<80);
    }
    assert.equal(red>0,score!==null);
  }
});
test('作文标准先看明确跑题分，再看良好档上限，最后取默认9分。没有标准不可冒用其他年级',()=>{
  const policy=text=>essayPolicy({text},'四年级');
  assert.equal(policy('作文满分40分，良好：30～32分。跑题计8分。').offTopicScore,6);
  assert.equal(policy('作文满分40分，良好：30～32分。').offTopicScore,24);
  assert.equal(policy('作文总分30分，跑题给0分。').offTopicScore,0);
  assert.equal(policy('作文总分40分，内容16分，语言12分。').offTopicScore,9);
  assert.ok(policy('作文满分40分，跑题酌情处理。').review);
  assert.ok(essayPolicy(null,'三年级').review);
  const rows=['正文','未填写','正文'].map((studentAnswer,i)=>({studentAnswer,isComposition:true,offTopic:i!==2,
    awardedScore:i===1?0:5,maxScore:30}));
  applyEssayPolicy(rows,essayPolicy(null,'四年级'));
  assert.deepEqual(rows.map(r=>r.awardedScore),[9,0,5]);
});
const row={sequenceNo:1,questionIndex:0,questionNumber:'二-2',studentAnswer:'无法辨认',awardedScore:0,maxScore:3};
const page={sequenceNo:1,questions:[{number:'二-2',studentAnswer:'无法辨认'}]};
test('只在完整复读确认后给零分，识别冲突、缺页、划销、图像质量差不直接放行',()=>{
  assert.equal(unreadableState(row,{pages:[page]}),'reread');
  for(const edit of [{basis:'边缘截断'},{choiceNeedsReview:true},{crossPageNeedsReview:true},{awardedScore:1},{basis:'涂改两次'}])
    assert.equal(unreadableState({...row,...edit},{pages:[page]}),'review');
  for(const changed of [{...page,missing:true},{...page,unreadable:true},
    {...page,questions:[{number:'二-2',studentAnswer:'B'}]}])
    assert.equal(unreadableState(row,{pages:[changed]}),'review');
  const second={...row,basis:'已核全区，无任何得分依据。',needsReview:false};
  assert.equal(confirmUnreadable(row,second),true);
  for(const edit of [{questionIndex:1},{studentAnswer:'B'},{awardedScore:2},{needsReview:true},{basis:'看不清'}])
    assert.equal(confirmUnreadable(row,{...second,...edit}),false);
});
test('底稿可靠区域可用，缺位置单列，补位置不改分、不覆盖待核题',()=>{
  const r={pages:[page],questionScores:[row]},anchor={x:.1,y:.2,w:.1,h:.1};
  const group={id:'g',group_no:1,analysis:r,status:'ready'};
  assert.equal(locationGaps([{...row,answerRegion:anchor}],r,[],1).length,0);
  assert.equal(locationGaps([row],{...r,templateAlignment:{pages:[{answerZones:{二2:[anchor]}}]}},[{pageMode:'whole-v1',groupNo:1,sequenceNo:1}],1).length,0);
  r.locationGaps=locationGaps([row],r,[],1);
  assert.equal(manualQueue([group]).pending[0].locationOnly,true);
  r.viewerPlacements={'1-0':{questionNumber:'二-2',anchor,target:1}};
  assert.equal(pendingLocations(group).length,0);
  assert.equal(manualQueue([group]).pending.length,0);
  assert.equal(row.awardedScore,0);
});
test('明确的无作文70分卷保持70，不因少了作文页就擅自加分',()=>{
  const normalize=totalScore=>normalizeTimedRubric({version:1,documents:[{sourceFile:'标准',totalScore,
    questions:[{number:'一',category:'阅读类',maxScore:70,answer:'甲',criteria:'分项评分'}]}]},
    [{fileName:'标准',text:'本卷为阅读专项，总分70分。'}]).documents[0];
  assert.equal(normalize(70).normalization.fullScore,70);
  assert.notEqual(normalize(100).normalization?.method,'explicit_70');
});
