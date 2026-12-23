import test from 'node:test';
import assert from 'node:assert/strict';
import {deduplicateTimedEssayRecognition,alignTimedEssayRecognition} from '../src/timed-rubric.js';

const rubric={documents:[{questions:[{number:'五',isComposition:true,maxScore:30}]}]};
const essay='今天我第一次自己完成一件家务，先整理桌面，再把餐具逐一放好。'+
  '我发现每一步都要认真观察，遇到困难时想办法调整，最后也理解了家人的辛苦。';
const long=essay.repeat(4);

test('同页高度重合的作文续页别名只保留标准题号的一篇',()=>{
  const report={pages:[{sequenceNo:5,questions:[
    {number:'续前页 作文',prompt:'作文正文',studentAnswer:long+'终于完成了。'},
    {number:'五',prompt:'作文',studentAnswer:long}]}]};
  const removed=deduplicateTimedEssayRecognition(report,rubric);
  assert.equal(removed.length,1);
  assert.equal(removed[0].removedNumber,'续前页 作文');
  assert.deepEqual(report.pages[0].questions.map(question=>question.number),['五']);
  assert.equal(alignTimedEssayRecognition(report,rubric)?.questionNumber,'五');
});

test('不同正文或跨页续写不被当作重复作文删除',()=>{
  const report={pages:[{sequenceNo:5,questions:[
    {number:'续前页 作文',prompt:'作文正文',studentAnswer:long},
    {number:'五',prompt:'作文',studentAnswer:'科技改变生活，未来的教室里有许多新工具。'.repeat(12)}]},
  {sequenceNo:6,questions:[{number:'作文续页',prompt:'作文正文',studentAnswer:long}]}]};
  assert.deepEqual(deduplicateTimedEssayRecognition(report,rubric),[]);
  assert.deepEqual(report.pages.map(page=>page.questions.length),[2,1]);
});

test('末页只有标题栏的长篇作文续页按唯一作文标准归为第五题',()=>{
  const report={pages:[{sequenceNo:1,questions:[]},
    {sequenceNo:7,questions:[{number:'续前页',prompt:'标题：____',studentAnswer:long}]}]};
  assert.deepEqual(alignTimedEssayRecognition(report,rubric),
    {sequenceNo:7,questionIndex:0,questionNumber:'五'});
  assert.equal(report.pages[1].questions[0].number,'五');
  const short={pages:[{sequenceNo:7,questions:[{number:'续前页',prompt:'标题：____',
    studentAnswer:'阅读材料续页'}]}]};
  assert.equal(alignTimedEssayRecognition(short,rubric),null);
});
