import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTimedScores,timedCorrectness,diagnoseTimedMarginalNotes,
  timedScoreAnswerMismatch,timedNoVisibleAnswer} from '../src/timed-score.js';

const pages=[{sequenceNo:1,questions:[{number:'1',studentAnswer:'A'},{number:'2',studentAnswer:'开头描写春天，结尾呼应主题。'}]}];
const proposed=[{sequenceNo:1,questionIndex:0,studentAnswer:'A',maxScore:2,awardedScore:2,isComposition:false,needsReview:false},
  {sequenceNo:1,questionIndex:1,studentAnswer:'开头描写春天，结尾呼应主题。',maxScore:20,awardedScore:10,isComposition:true,needsReview:false,
    marginalNotes:[{excerpt:'开头',comment:'开头有趣'}, {excerpt:'结尾',comment:'结尾呼应主题'}]}];

test('无上传标准时，非作文归一为70分、作文归一为30分',()=>{
  const result=normalizeTimedScores(pages,proposed);
  assert.deepEqual(result.items.map(x=>[x.maxScore,x.awardedScore]),[[70,70],[30,15]]);
  assert.equal(result.summary.fullScore,100);
  assert.equal(result.summary.awardedScore,85);
  assert.equal(result.items[1].marginalNotes.length,2);
});

test('有标准时将五大题作文识别为作文',()=>{
  const page=[{sequenceNo:7,questions:[{number:'五',studentAnswer:'我带孙悟空游览家乡。'}]}];
  const score=[{sequenceNo:7,questionIndex:0,studentAnswer:'我带孙悟空游览家乡。',
    maxScore:30,awardedScore:25,isComposition:false,needsReview:false,marginalNotes:[]}];
  const result=normalizeTimedScores(page,score,{hasReference:true});
  assert.equal(result.items[0].isComposition,true);
  assert.equal(result.items[0].needsReview,false);
});
test('末页唯一作文明确无作答时计零分，其他页或续页可能性保留待核',()=>{
  const empty={sequenceNo:6,questionIndex:0,studentAnswer:'本页仅显示习作题目，无学生习作作答内容。',
    maxScore:30,awardedScore:null,isComposition:true,needsReview:true};
  const page={sequenceNo:6,questions:[{number:'五',prompt:'写一篇作文'}]};
  const result=normalizeTimedScores([page],[empty],{hasReference:true});
  assert.deepEqual(result.items.map(item=>[item.studentAnswer,item.awardedScore,item.needsReview]),
    [['未填写',0,false]]);
  const noWriting=normalizeTimedScores([page],[{...empty,studentAnswer:'本页未显示学生习作内容'}],
    {hasReference:true});
  assert.equal(noWriting.items[0].awardedScore,0);
  const nextPage=normalizeTimedScores([page,{sequenceNo:7,questions:[]}],[empty],{hasReference:true});
  assert.equal(nextPage.items[0].awardedScore,null);
  assert.equal(nextPage.items[0].needsReview,true);
  const ambiguous=normalizeTimedScores([page],[{...empty,studentAnswer:'本页未见本题独立作答'}],
    {hasReference:true});
  assert.equal(ambiguous.items[0].awardedScore,null);
  const priorEssay=normalizeTimedScores([{sequenceNo:5,questions:[{number:'作文正文',prompt:'作文'}]},page],
    [{sequenceNo:5,questionIndex:0,studentAnswer:'已有正文',maxScore:30,awardedScore:20,
      isComposition:true,needsReview:false},empty],{hasReference:true});
  assert.equal(priorEssay.items[1].awardedScore,null);
});
test('原页说明本题无作答时，不把其他题笔迹与零分判为答题错位',()=>{
  const blank={studentAnswer:'未填写',awardedScore:0};
  for(const source of [
    '页面顶部另有不属于本题的手写句子；本题题干区域内无学生作答',
    '该题答题区域无可见的修改符号作答，页首另有其他题笔迹',
    '无可见正文作答。'])
    assert.equal(timedScoreAnswerMismatch({studentAnswer:source},blank),false);
  assert.equal(timedScoreAnswerMismatch({studentAnswer:'题目旁有学生画线作答'},blank),true);
});
test('作文原文旁批少于两处时，仍能用逐题右侧反馈形成待教师审核的分数',()=>{
  const result=normalizeTimedScores(pages,proposed.map(item=>item.isComposition?{...item,marginalNotes:[{excerpt:'开头',comment:'有趣'}]}:item));
  assert.equal(result.items[1].needsReview,false);
  assert.equal(result.summary.awardedScore,85);
  assert.equal(result.summary.provisionalScore,85);
});
test('限时作业作文旁批最多保存五条有效原文反馈',()=>{
  const notes=Array.from({length:7},(_,index)=>({excerpt:'开头',comment:`反馈${index}`}));
  const result=normalizeTimedScores(pages,proposed.map(item=>item.isComposition?{...item,marginalNotes:notes}:item));
  assert.equal(result.items[1].marginalNotes.length,5);
  assert.equal(result.items[1].needsReview,false);
});
test('模型旁批不能定位到识别原文时不自动保存为有效旁批',()=>{
  const result=normalizeTimedScores(pages,proposed.map(item=>item.isComposition?{...item,
    marginalNotes:[{excerpt:'凭空出现的内容',comment:'待核'}, {excerpt:'结尾',comment:'呼应主题'}]}:item));
  assert.equal(result.items[1].marginalNotes.length,1);
  assert.equal(result.items[1].needsReview,false);
});
test('作文旁批诊断只记录拒绝原因和数量，不包含学生原文',()=>{
  const result=diagnoseTimedMarginalNotes([{excerpt:'开头',comment:'具体反馈'},
    {excerpt:'不存在的原文',comment:'错误引用'},{excerpt:'结尾',comment:''}],
  '开头描写春天');
  assert.deepEqual(result,{candidateCount:3,acceptedCount:1,
    rejected:{excerpt_not_in_recognized_answer:1,empty_comment:1}});
  assert.ok(!JSON.stringify(result).includes('开头'));
});
test('零分作文题干不分配作文分值，也不要求旁批',()=>{
  const result=normalizeTimedScores([{sequenceNo:1,questions:[{number:'作文题干',prompt:'作文要求',studentAnswer:'无'},
    {number:'作文',prompt:'作文',studentAnswer:'春天来了'}]},
    {sequenceNo:2,questions:[{number:'1',studentAnswer:'A'}]}],[
    {sequenceNo:1,questionIndex:0,maxScore:0,awardedScore:0,isComposition:true,needsReview:false,marginalNotes:[]},
    {sequenceNo:1,questionIndex:1,maxScore:30,awardedScore:25,isComposition:true,needsReview:false,
      marginalNotes:[{excerpt:'春天',comment:'开头清楚'},{excerpt:'来了',comment:'结尾自然'}]},
    {sequenceNo:2,questionIndex:0,maxScore:70,awardedScore:70,isComposition:false,needsReview:false}
  ]);
  assert.deepEqual(result.items.map(x=>x.maxScore),[0,30,70]);
  assert.equal(result.items[0].needsReview,false);
});
test('上传标准时保留原始分值，缺题不生成虚假的总分',()=>{
  const result=normalizeTimedScores(pages,proposed.slice(0,1),{hasReference:true});
  assert.equal(result.items[0].maxScore,2);
  assert.equal(result.items[1].maxScore,null);
  assert.equal(result.summary.awardedScore,null);
  assert.equal(result.summary.needsReview,true);
});
test('无评分标准但 Agent 未给逐题分数时，总分必须保持未知',()=>{
  const result=normalizeTimedScores(pages,[],{hasReference:false});
  assert.equal(result.summary.provisionalScore,null);
  assert.equal(result.summary.awardedScore,null);
  assert.equal(result.items.every(item=>item.awardedScore===null),true);
});
test('无评分标准时逐题满分和得分都是整数，且作文与其他题满分仍合计 30／70',()=>{
  const pages=[{sequenceNo:1,questions:[{number:'1'},{number:'1-1'},{number:'1-2'},{number:'2'},{number:'作文',prompt:'写一篇作文',studentAnswer:'春天来了'}]}];
  const scores=[6,2,8,3,30].map((maxScore,questionIndex)=>({sequenceNo:1,questionIndex,maxScore,
    awardedScore:questionIndex===1?1:maxScore,isComposition:questionIndex===4,needsReview:false,
    marginalNotes:questionIndex===4?[{excerpt:'春天',comment:'开头清楚'},{excerpt:'来了',comment:'收束自然'}]:[]}));
  const result=normalizeTimedScores(pages,scores);
  assert.equal(result.items.filter(item=>!item.isComposition).reduce((sum,item)=>sum+item.maxScore,0),70);
  assert.equal(result.items.filter(item=>item.isComposition).reduce((sum,item)=>sum+item.maxScore,0),30);
  assert.equal(result.items.every(item=>Number.isInteger(item.maxScore)&&Number.isInteger(item.awardedScore)&&item.awardedScore<=item.maxScore),true);
  assert.equal(Number.isInteger(result.summary.awardedScore),true);
});
test('有上传评分标准时保留文件中的小数分值',()=>{
  const result=normalizeTimedScores([{sequenceNo:1,questions:[{number:'1'}]}],[{sequenceNo:1,questionIndex:0,maxScore:2.5,awardedScore:1.5,needsReview:false}],{hasReference:true});
  assert.deepEqual(result.items.map(item=>[item.maxScore,item.awardedScore]),[[2.5,1.5]]);
});
test('整数分值不足覆盖所有题目时明确待核，不生成正式总分',()=>{
  const questions=Array.from({length:71},(_,index)=>({number:String(index+1)}));
  const scores=questions.map((_,questionIndex)=>({sequenceNo:1,questionIndex,maxScore:1,awardedScore:1,needsReview:false}));
  const result=normalizeTimedScores([{sequenceNo:1,questions}],scores);
  assert.equal(result.items.reduce((sum,item)=>sum+item.maxScore,0),70);
  assert.equal(result.items.some(item=>item.maxScore===0&&item.needsReview),true);
  assert.equal(result.summary.awardedScore,null);
});
test('部分得分舍入成零分或满分时保留待核状态',()=>{
  const questions=[{number:'1'},{number:'2'},{number:'作文',prompt:'作文',studentAnswer:'春天来了'}];
  const scores=[{sequenceNo:1,questionIndex:0,maxScore:1,awardedScore:0.1,needsReview:false},
    {sequenceNo:1,questionIndex:1,maxScore:69,awardedScore:69,needsReview:false},
    {sequenceNo:1,questionIndex:2,maxScore:30,awardedScore:30,isComposition:true,needsReview:false,
      marginalNotes:[{excerpt:'春天',comment:'开头清楚'},{excerpt:'来了',comment:'收束自然'}]}];
  const result=normalizeTimedScores([{sequenceNo:1,questions}],scores);
  assert.equal(result.items[0].awardedScore,0);
  assert.equal(result.items[0].needsReview,true);
  assert.equal(result.summary.awardedScore,null);
});
test('明确标记未填写或无法辨认时计零分并完成可评分的总分',()=>{
  const pages=[{sequenceNo:1,questions:[{number:'1',studentAnswer:'未填写'},{number:'2',studentAnswer:'无法辨认'},
    {number:'作文',prompt:'写一篇作文',studentAnswer:'春天来了'}]}];
  const scores=[{sequenceNo:1,questionIndex:0,maxScore:2,awardedScore:null,needsReview:true},
    {sequenceNo:1,questionIndex:1,maxScore:4,awardedScore:null,needsReview:true},
    {sequenceNo:1,questionIndex:2,maxScore:30,awardedScore:20,isComposition:true,needsReview:false,
      marginalNotes:[{excerpt:'春天',comment:'开头清楚'},{excerpt:'来了',comment:'结尾自然'}]}];
  const result=normalizeTimedScores(pages,scores);
  assert.deepEqual(result.items.slice(0,2).map(item=>[item.awardedScore,item.needsReview,timedCorrectness(item)]),
    [[0,false,'错误'],[0,false,'错误']]);
  assert.equal(result.summary.awardedScore,20);
  assert.equal(result.summary.needsReview,false);
});
test('上传评分规则时明确未作答仍记零分，空白结构题不被误判',()=>{
  const pages=[{sequenceNo:1,questions:[{number:'一',studentAnswer:''},
    {number:'一-1',studentAnswer:'无法辨认'}]}];
  const scores=[{sequenceNo:1,questionIndex:0,maxScore:0,awardedScore:0,needsReview:false},
    {sequenceNo:1,questionIndex:1,maxScore:2.5,awardedScore:2.5,needsReview:true}];
  const result=normalizeTimedScores(pages,scores,{hasReference:true});
  assert.equal(timedCorrectness(result.items[0]),'不计分');
  assert.equal(result.items[1].awardedScore,0);
  assert.equal(result.items[1].maxScore,2.5);
  assert.equal(result.items[1].needsReview,false);
  assert.equal(timedCorrectness(result.items[1]),'错误');
  assert.equal(result.summary.awardedScore,0);
});
test('缺少题目分值时不凭未填写标记猜测上传规则的满分',()=>{
  const result=normalizeTimedScores([{sequenceNo:1,questions:[{number:'1',studentAnswer:'未填写'}]}],[],{hasReference:true});
  assert.equal(result.items[0].maxScore,null);
  assert.equal(result.items[0].awardedScore,null);
  assert.equal(result.summary.awardedScore,null);
});
test('跑题作文将可信的不符合题意旁批排第一；缺原文旁批时保留待审分数',()=>{
  const pages=[{sequenceNo:1,questions:[{number:'五',prompt:'作文',studentAnswer:'我写了另一件事'}]}];
  const base={sequenceNo:1,questionIndex:0,maxScore:30,awardedScore:9,isComposition:true,
    offTopic:true,needsReview:false,marginalNotes:[{excerpt:'另一件事',comment:'叙述具体'},
      {excerpt:'我写了',comment:'不符合题意：请扣住所选栏目'}]};
  const result=normalizeTimedScores(pages,[base],{hasReference:true});
  assert.equal(result.items[0].marginalNotes[0].comment.startsWith('不符合题意'),true);
  assert.equal(result.items[0].needsReview,false);
  const missing=normalizeTimedScores(pages,[{...base,marginalNotes:[base.marginalNotes[0],
    {excerpt:'我写了',comment:'开头清楚'}]}],{hasReference:true});
  assert.equal(missing.items[0].needsReview,false);
});

test('评分答案与原题错位或合并相邻小题时拒绝该分数',()=>{
  const questions=[{number:'四-1(1)',studentAnswer:'逐渐成形'},
    {number:'四-1(2)',studentAnswer:'一直不停的出来'},
    {number:'四-2',studentAnswer:'②织辐条；③绕圈；④修补网'}];
  assert.equal(timedScoreAnswerMismatch(questions[0],{studentAnswer:'逐渐成形；一直不停的出来'},questions.slice(1)),true);
  assert.equal(timedScoreAnswerMismatch(questions[1],{studentAnswer:'②织辐条；③绕圈；④修补网'},questions),true);
  const result=normalizeTimedScores([{sequenceNo:5,questions}],[
    {sequenceNo:5,questionIndex:0,maxScore:2,awardedScore:1.5,studentAnswer:'逐渐成形；一直不停的出来',needsReview:false},
    {sequenceNo:5,questionIndex:1,maxScore:3,awardedScore:3,studentAnswer:'②织辐条；③绕圈；④修补网',needsReview:false},
    {sequenceNo:5,questionIndex:2,maxScore:3,awardedScore:0,studentAnswer:'未填写',needsReview:false}],{hasReference:true});
  assert.ok(result.items.every(item=>item.awardedScore===null&&item.needsReview));
  assert.equal(result.issues.length,3);
});

test('画线题初识别为无法辨认时仅接受同页已记载的原文画线',()=>{
  const quote='如果没有看过它的工作过程，谁都以为它是按顺序织出的这些辐条。因为完工后的网非常规则。';
  const question={number:'四-3',prompt:'从文中找两处证据并画线',studentAnswer:'无法辨认',
    uncertainty:`本页可见阅读文章中“${quote}”一句被下划线标注。`};
  const candidate={sequenceNo:5,questionIndex:0,questionNumber:'四-3',studentAnswer:quote,
    maxScore:2,awardedScore:1,needsReview:false,basis:'原图可见一处画线，按评分标准给1分。'};
  assert.equal(timedScoreAnswerMismatch(question,candidate),false);
  const accepted=normalizeTimedScores([{sequenceNo:5,questions:[question]}],[candidate],{hasReference:true});
  assert.equal(accepted.items[0].awardedScore,1);
  assert.equal(accepted.items[0].needsReview,false);
  assert.equal(accepted.issues.length,0);
  assert.equal(timedScoreAnswerMismatch({...question,uncertainty:'本页未见任何画线'},candidate),true);
  assert.equal(timedScoreAnswerMismatch({...question,uncertainty:'有一处画线但内容无法辨认'},candidate),true);
  assert.equal(timedScoreAnswerMismatch(question,{...candidate,studentAnswer:'另一句完全不同的文字内容'}),true);
});

test('同为未作答或无法辨认的表达不制造作答错位，作文题面说明归为未填写',()=>{
  assert.equal(timedScoreAnswerMismatch({studentAnswer:'无法辨认'},
    {studentAnswer:'未填写',awardedScore:0}),false);
  assert.equal(timedScoreAnswerMismatch({studentAnswer:'无'},
    {studentAnswer:'未填写',isComposition:true,awardedScore:0}),false);
  assert.equal(timedScoreAnswerMismatch({studentAnswer:'无'},
    {studentAnswer:'未填写',isComposition:false,awardedScore:0}),true);
  assert.equal(timedScoreAnswerMismatch({prompt:'选择有误的一项',studentAnswer:'无'},
    {studentAnswer:'未填写',isComposition:false,awardedScore:0}),false);
  assert.equal(timedScoreAnswerMismatch({prompt:'说一说还有什么',studentAnswer:'无'},
    {studentAnswer:'未填写',isComposition:false,awardedScore:0}),true);
  const result=normalizeTimedScores([{sequenceNo:6,questions:[{number:'五',prompt:'作文',
    studentAnswer:'本页仅显示作文题目，无可见学生作答内容'}]}],[{sequenceNo:6,questionIndex:0,
    maxScore:30,awardedScore:0,isComposition:true,needsReview:true,
    studentAnswer:'本页仅显示作文题目，无可见学生作答内容'}],{hasReference:true});
  assert.equal(result.items[0].studentAnswer,'未填写');
  assert.equal(result.items[0].awardedScore,0);
  assert.equal(result.items[0].needsReview,false);
});

test('明确未见学生作答的等价表述不制造评分错位，含糊的部分作答仍待核',()=>{
  for(const source of ['无可见作答','（无可见作答）','本页仅显示印刷例句，无可见完整学生作答',
    '本页仅展示该句子的印刷内容，无可见学生作答',
    '本处为页面顶部露出的前页续写语句，无对应作答区域，未见学生作答。',
    '横线处本页未见有效作答']){
    assert.equal(timedNoVisibleAnswer(source),true);
    assert.equal(timedScoreAnswerMismatch({studentAnswer:source},
      {studentAnswer:'未填写',awardedScore:0,maxScore:3}),false);
  }
  assert.equal(timedNoVisibleAnswer('学生只写了半句，后半句无法辨认'),false);
  assert.equal(timedScoreAnswerMismatch({studentAnswer:'学生只写了半句，后半句无法辨认'},
    {studentAnswer:'未填写',awardedScore:0,maxScore:3}),true);
  const result=normalizeTimedScores([{sequenceNo:6,questions:[
    {number:'四（二）-5',studentAnswer:'（无可见作答）'},
    {number:'五',prompt:'作文',studentAnswer:'（无可见作答）'}]}],[
    {sequenceNo:6,questionIndex:0,maxScore:5,awardedScore:0,studentAnswer:'未填写',needsReview:false},
    {sequenceNo:6,questionIndex:1,maxScore:30,awardedScore:0,isComposition:true,
      studentAnswer:'未填写',needsReview:false}],{hasReference:true});
  assert.deepEqual(result.issues,[]);
  assert.equal(result.summary.provisionalScore,0);
});

test('跨页候选即使模型按字迹给出分数，仍须教师核对',()=>{
  const result=normalizeTimedScores([{sequenceNo:2,questions:[
    {number:'三-2',prompt:'仿写句子',studentAnswer:'未填写'}]}],[{
    sequenceNo:2,questionIndex:0,questionNumber:'三-2',maxScore:3,awardedScore:2,
    studentAnswer:'有的……好像……',basis:'第3页续答字迹可辨',
    needsReview:true,crossPageNeedsReview:true}],{hasReference:true});
  assert.equal(result.items[0].awardedScore,2);
  assert.equal(result.items[0].needsReview,true);
  assert.equal(result.summary.awardedScore,null);
});

test('整张末题 0 分空白状态同义句不要求虚构两处旁批，真实写作和续页风险不能清除',()=>{
  const run=(text,overrides={},q={},completePaper=true)=>normalizeTimedScores(
    [{sequenceNo:2,questions:[{number:'五',prompt:'写一篇作文',studentAnswer:'',...q}]}],
    [{sequenceNo:2,questionIndex:0,questionNumber:'五',studentAnswer:text,maxScore:30,awardedScore:0,
      basis:'未写',needsReview:true,isComposition:true,...overrides}],{hasReference:true,completePaper}).items[0];
  for(const text of ['本页未填写习作正文。','本页未填写作文标题或正文','未填写（本页仅见作文题干，未见习作正文）',
    '未填写（本页未见学生习作正文）','未填写（本页只见习作题目与要求，无正文）']){
    const result=run(text);
    assert.equal(result.awardedScore,0);assert.equal(result.needsReview,false);
    assert.equal(result.studentAnswer,'未填写');
    assert.equal(run(text,{},{},false).needsReview,true);
    assert.equal(run(text,{}, {studentAnswer:'我写完了。'}).needsReview,true);
    assert.equal(run(text,{basis:'可能另页提交'}).needsReview,true);
    assert.equal(run(text,{awardedScore:5}).awardedScore,5);
    assert.equal(run(text,{marginalNotes:[{}]}).needsReview,true);
  }
  for(const text of ['本页未填写作文正文。不过下页写满了。','未填写（字迹无法辨认）','本页仅见作文开头'])
    assert.equal(run(text).needsReview,true);
});

import {reconcileTimedScoresWithRubric} from '../src/timed-rubric.js';
test('整句未辨认状态与空白零分一致；识别出实际文字时标准核对不能冲掉冲突',()=>{
  const candidate={sequenceNo:1,questionIndex:0,questionNumber:'三.3',studentAnswer:'未填写',awardedScore:0,maxScore:4,needsReview:false};
  const grade=studentAnswer=>{
    const normalized=normalizeTimedScores([{sequenceNo:1,questions:[{number:'三.3',studentAnswer}]}],[candidate],{hasReference:true});
    reconcileTimedScoresWithRubric(normalized.items,{documents:[{questions:[{number:'三-3',answer:'示例',maxScore:4}]}]});
    return normalized;
  };
  for(const observation of ['本页未可见作答','本页未见可辨认的手写修改作答','未见明确手工作答','未辨认出明确作答','未辨认出具体作答。','未能辨认出任何作答','未见明确手写作答','未识别出具体作答','未填写（未见清晰的修改笔迹）','未填写习作正文']){
    const {issues,items:[row]}=grade(observation);
    assert.deepEqual(issues,[]);assert.equal(row.awardedScore,0);assert.equal(row.needsReview,false);
  }
  for(const observation of ['第一处写了替换词，其余未辨认出具体作答','已在第二行补写了文字','本页未见可辨认的手写修改作答，但有另外一处真实内容']){
    const {issues,items:[row]}=grade(observation);
    assert.match(issues.join(' '),/不对应/);assert.equal(row.needsReview,true);assert.equal(row.awardedScore,null);
  }
});
