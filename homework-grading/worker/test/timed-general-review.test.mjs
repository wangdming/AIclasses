import test from 'node:test';
import assert from 'node:assert/strict';
import {writtenResponse,equivalentAnswer,resolveAnswers} from '../timed-answer-evidence.mjs';
test('材料已有画线时分析句子是书面作答，实际标画不走纯文字',()=>{
  const test=(stem,kind='written')=>writtenResponse({printed:{stem,kind}});
  assert.equal(test('分析文中画线句的作用。'),true);
  assert.equal(test('划线处这样写的好处是什么？'),true);
  assert.equal(test('请画线标出文中的修辞。'),false);
  assert.equal(test('分析原因并画出关键句。'),false);
  assert.equal(test('体会画线句的含义','graphic'),false);
});
test('布局和标注可统一，不能消除语义差异或重复字',()=>{
  assert.ok(equivalentAnswer('学生手写：甲\n乙？','甲乙?'));
  for(const [a,b] of [['怎么','怎么？'],['不含','含'],['4','40'],['②','2'],['看看','看'],['×','√'],['手写：300','手写：30']])
    assert.ok(!equivalentAnswer(a,b));
});
test('不能把被划掉的原句截取作为已确认作答',()=>{
  const q={number:'甲1',printed:{kind:'written',stem:'简答'},studentAnswer:'手写已经划掉了整个句子'};
  resolveAnswers({pages:[{sequenceNo:1,questions:[q]}]},[{number:q.number,sequenceNo:1,questionIndex:0,observation:{state:'complete',ending:'visible',text:'已经划掉了整个句子'}}]);
  assert.equal(q.answerEvidence.confirmed,false);
});
import {classifyContinuation,timedCrossPageTargets} from '../timed-cross-page.mjs';
import {revisedChoice} from '../timed-choice-revision.mjs';
test('续答事实与复评分离，否定句不覆盖原分，分歧须复核',()=>{
  const row={sequenceNo:1,questionIndex:0,questionNumber:'九-1',maxScore:2,awardedScore:1,studentAnswer:'甲乙',basis:'第2页未见本题续答'};
  const focused={questions:[row],continuation:'absent',fragment:''};
  assert.equal(classifyContinuation(focused,row,row),'absent');
  assert.equal(classifyContinuation(focused,row,{...row,awardedScore:2}),'disagreement');
  focused.continuation='present';focused.fragment='乙';
  assert.equal(classifyContinuation(focused,row,row),'uncertain');
  row.basis='第2页有续答';
  assert.equal(classifyContinuation(focused,row,row),'present');
  focused.fragment='丙';assert.equal(classifyContinuation(focused,row,row),'uncertain');
  const report={pages:[{sequenceNo:1,printedPage:1,questions:[{number:'九-1',printed:{kind:'revision'}}]},{sequenceNo:2,printedPage:2}]};
  assert.deepEqual(timedCrossPageTargets(report,{pages:[{questionNumbers:['九-1']},{questionNumbers:['十-1']}]},
    {questions:[{...row,needsReview:true,basis:'未见跨页续答'}]},{whole:true}),[]);
});
test('单选括号内明确、外部无改写且初读一致才接受，冲突和低可信保留人工',()=>{
  const q={number:'七、1',prompt:'选择 A.甲 B.乙 C.丙',studentAnswer:'B'};
  const r={questionNumber:q.number,inside:'intact',insideLetter:'B',unique:true,confidence:.99,options:'ABC',outside:'none',location:'other'};
  assert.equal(revisedChoice(q,r),'B');
  for(const change of [{outside:'C'},{insideLetter:'C'},{confidence:.6},{unique:false}])assert.equal(revisedChoice(q,{...r,...change}),null);
});

import {protectColumnScores} from '../timed-column-check.mjs';
test('复核同一片段两次仍不能消除末尾另有字迹的疑点，保留建议分',()=>{
  const studentAnswer='能更直观地说明';
  const question={number:'八-7',printed:{kind:'written'},prompt:'写出作用',studentAnswer};
  for(const [originalAnswer,review] of [[studentAnswer+'，末尾另有字迹无法辨认',true],
    ['横线上方手写：'+studentAnswer,false],[studentAnswer,false]]){
    const item={sequenceNo:1,questionIndex:0,questionNumber:question.number,studentAnswer,awardedScore:1,maxScore:4,needsReview:false};
    protectColumnScores([item],[{sequenceNo:1,questions:[question]}],[{...item,number:question.number,
      resolved:true,originalAnswer,agreed:true,observation:{state:'complete',ending:'visible',text:studentAnswer,location:'横线上'}}]);
    assert.equal(item.awardedScore,1);assert.equal(item.needsReview,review);
  }
});
