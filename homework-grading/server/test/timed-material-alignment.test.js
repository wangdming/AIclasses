import test from 'node:test';
import assert from 'node:assert/strict';
import {alignTimedRecognizedQuestions,alignTimedQuestionsToTemplateSections,
  removeTimedPrintedMaterialRows,
  removeTimedTemplateMaterialPageRows,reconcileTimedScoresWithRubric} from '../src/timed-rubric.js';

test('前页印刷材料及表格不映射成后页三道计分小题',()=>{
  const rubric={documents:[{questions:[1,2,3].map(number=>({number:'三-'+number,maxScore:2}))}]};
  const report={pages:[{sequenceNo:3,questions:[
    {number:'三-材料一',prompt:'古老神话的第一段正文记述人物、事件、起因和结果。'.repeat(3),
      studentAnswer:'学生在印刷文段旁划线。'},
    {number:'三-材料二',prompt:'现代探月工程的说明文字依次介绍几个阶段。'.repeat(3),
      studentAnswer:'学生在印刷文段旁划线。'},
    {number:'三-表格',prompt:'探月工程规划按名称、时间、主要任务和阶段列成表格。',
      studentAnswer:'学生在表格内圈画。'}]},
  {sequenceNo:4,questions:[1,2,3].map(number=>({number:'三-'+number,
    prompt:'请回答第 '+number+' 题。',studentAnswer:'实际作答'}))}]};
  alignTimedRecognizedQuestions(report,rubric);
  assert.deepEqual(report.pages[0].questions.map(question=>question.number),
    ['三-材料一','三-材料二','三-表格']);
  const removed=removeTimedPrintedMaterialRows(report,rubric);
  assert.equal(removed.length,3);
  assert.equal(report.pages[0].questions.length,0);
  assert.deepEqual(report.pages[1].questions.map(question=>question.number),
    ['三-1','三-2','三-3']);
});

test('零号语段摘要在同页有已识别小题时不再作为题目评分',()=>{
  const rubric={documents:[{questions:[1,2,3,4].map(number=>
    ({number:'一-'+number,maxScore:2,answer:'正确答案',criteria:'答对得2分'}))}]};
  const report={pages:[{sequenceNo:1,questions:[
    {number:'一-0',prompt:'阅读语段后完成下面四道小题。',studentAnswer:'四题的合并转录'},
    ...[1,2,3,4].map(number=>({number:'一-'+number,prompt:'第 '+number+' 小题',
      studentAnswer:'独立作答'}))]}]};
  const removed=removeTimedPrintedMaterialRows(report,rubric);
  assert.deepEqual(removed.map(item=>item.questionNumber),['一-0']);
  assert.equal(report.pages[0].questions.length,4);
  const lone={pages:[{sequenceNo:1,questions:[
    {number:'一-0',prompt:'未知内容',studentAnswer:'独立作答'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(lone,rubric),[]);
  const items=[{sequenceNo:1,questionIndex:0,questionNumber:'一-0',studentAnswer:'合并摘要',
    maxScore:0,awardedScore:0,needsReview:true,basis:''},
  ...[1,2,3,4].map((number,index)=>({sequenceNo:1,questionIndex:index+1,
    questionNumber:'一-'+number,studentAnswer:'独立作答',maxScore:2,awardedScore:2,
    needsReview:false,basis:'依据标准评分。'}))];
  const result=reconcileTimedScoresWithRubric(items,rubric,'');
  assert.equal(result.issues.length,0);
  assert.equal(result.items[0].needsReview,false);
});

test('两篇阅读各从 1 编号时按小节归属，纯阅读页不造计分题',()=>{
  const rubric={documents:[{questions:[{number:'三-3',maxScore:4},
    ...[1,2,3].map(number=>({number:`四（一）-${number}`,maxScore:3})),
    ...[1,2,3,4,5].map(number=>({number:`四（二）-${number}`,maxScore:4}))]}]};
  const report={pages:[
    {sequenceNo:3,questions:[
      {number:'续前页第三大题（仅露出句尾）',prompt:'此前题目续页',studentAnswer:'误转录印刷句尾'},
      {number:'三-3',prompt:'修改语病',studentAnswer:'学生作答'},
      {number:'四-（一）',prompt:'拙政园阅读原文。'.repeat(20),studentAnswer:''}]},
    {sequenceNo:4,questions:[
      ...[1,2,3].map(number=>({number:`四-1(${number})`,prompt:'判断',studentAnswer:'√'})),
      {number:'四-2',prompt:'选择',studentAnswer:'C'},
      {number:'四-3',prompt:'计算',studentAnswer:'200'}]},
    {sequenceNo:5,questions:[
      {number:'续前页-④',prompt:'说明文章第四自然段。'.repeat(15),studentAnswer:'原文圈画'},
      {number:'续前页-⑦',prompt:'说明文章第七自然段。'.repeat(4),studentAnswer:'原文圈画'}]},
    {sequenceNo:6,questions:[1,2,3,4,5].map(number=>({number:String(number),
      prompt:'第 '+number+' 小题',studentAnswer:'作答'}))}]};
  alignTimedRecognizedQuestions(report,rubric);
  assert.deepEqual(report.pages[1].questions.map(question=>question.number),
    ['四（一）-1(1)','四（一）-1(2)','四（一）-1(3)','四（一）-2','四（一）-3']);
  assert.deepEqual(report.pages[3].questions.map(question=>question.number),
    [1,2,3,4,5].map(number=>`四（二）-${number}`));
  const removed=removeTimedPrintedMaterialRows(report,rubric);
  assert.deepEqual(removed.map(item=>item.questionNumber).sort(),
    ['续前页第三大题（仅露出句尾）','四-（一）','续前页-④','续前页-⑦'].sort());
  assert.deepEqual(report.pages[0].questions.map(question=>question.number),['三-3']);
  assert.equal(report.pages[2].questions.length,0);
  assert.deepEqual(alignTimedRecognizedQuestions(report,rubric),[]);
  const splitRubric={documents:[{questions:[{number:'四（一）-1',maxScore:3,
    adjustedMaxScore:3,criteria:'三项判断，每项 1 分。',answer:'(1)√；(2)×；(3)×'}]}]};
  const parts=[1,2,3].map((number,index)=>({sequenceNo:4,questionIndex:index,
    questionNumber:`四（一）-1(${number})`,studentAnswer:'已作答',maxScore:1,
    awardedScore:1,needsReview:false,basis:'依据评分标准'}));
  const scored=reconcileTimedScoresWithRubric(parts,splitRubric,'');
  assert.deepEqual(scored.issues,[]);
  assert.equal(scored.items.reduce((sum,item)=>sum+item.awardedScore,0),3);
});

test('模型把印刷大题和小节标题误记为无法辨认时不产生待评分题',()=>{
  const rubric={documents:[{questions:[{number:'三-3',maxScore:4},
    ...[1,2,3].map(n=>({number:`四（一）-${n}`,maxScore:3}))]}]};
  const report={pages:[{sequenceNo:3,questions:[
    {number:'续前页（大题三）',prompt:'上一大题的印刷句尾',studentAnswer:'无法辨认'},
    {number:'三-3',prompt:'请回答第三题',studentAnswer:'实际作答'},
    {number:'四',prompt:'四、阅读短文',studentAnswer:'无法辨认'},
    {number:'四-（一）',prompt:'阅读材料正文。'.repeat(20),studentAnswer:'无法辨认'}]},
  {sequenceNo:4,questions:[1,2,3].map(n=>({number:`四（一）-${n}`,
    prompt:`请回答第${n}题`,studentAnswer:'实际作答'}))}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric)
    .map(item=>item.questionNumber).sort(),
    ['续前页（大题三）','四','四-（一）'].sort());
  assert.deepEqual(report.pages[0].questions.map(item=>item.number),['三-3']);
  for(const heading of ['续前页（第三大题）','续前页（大题三）',
    '续前页第三大题（仅露出句尾）']){
    const variant={pages:[{sequenceNo:3,questions:[
      {number:heading,prompt:'上一大题的印刷句尾',studentAnswer:''},
      {number:'三-3',prompt:'请回答第三题',studentAnswer:'实际作答'}]}]};
    assert.deepEqual(removeTimedPrintedMaterialRows(variant,rubric),[
      {sequenceNo:3,questionNumber:heading}]);
  }
});

test('续页标题和阅读小节的无可见作答表述不成为独立计分题',()=>{
  const rubric={documents:[{questions:[{number:'三-3',maxScore:4},
    ...[1,2,3].map(n=>({number:`四（一）-${n}`,maxScore:3}))]}]};
  const report={pages:[{sequenceNo:3,questions:[
    {number:'续前页-第三大题',prompt:'上一题的印刷句尾',
      studentAnswer:'本页仅展示该句子的印刷内容，无可见学生作答'},
    {number:'三-3',prompt:'请修改病句',studentAnswer:'已修改'},
    {number:'四-(一)',prompt:'阅读材料。'.repeat(60),studentAnswer:'无可见作答'}]},
  {sequenceNo:4,questions:[1,2,3].map(n=>({number:`四（一）-${n}`,
    prompt:'请回答',studentAnswer:'学生作答'}))}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric)
    .map(item=>item.questionNumber).sort(),['续前页-第三大题','四-(一)'].sort());
  assert.deepEqual(report.pages[0].questions.map(item=>item.number),['三-3']);
});

test('跨页选择题的印刷末选项和续页印刷句尾不增加题目',()=>{
  const rubric={documents:[{questions:[{number:'二-2',maxScore:3},
    {number:'二-3',maxScore:3},{number:'三-3',maxScore:4}]}]};
  const report={pages:[
    {sequenceNo:1,questions:[{number:'二-2',prompt:'下列有误的一项是（ ）',studentAnswer:'B'}]},
    {sequenceNo:2,questions:[
      {number:'D选项（承接前页选择题）',prompt:'D. 仅印刷的末选项',studentAnswer:'无作答'},
      {number:'二-3',prompt:'下列正确的一项是（ ）',studentAnswer:'C'}]},
    {sequenceNo:3,questions:[
      {number:'续前页第三大题（页面顶部续写内容）',prompt:'……前页印刷句尾。',
        studentAnswer:'本处为页面顶部露出的前页续写语句，无对应作答区域，未见学生作答。'},
      {number:'三-3',prompt:'修改下面这段话',studentAnswer:'已修改'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric)
    .map(item=>item.questionNumber).sort(),
    ['D选项（承接前页选择题）','续前页第三大题（页面顶部续写内容）'].sort());
  assert.deepEqual(report.pages.map(page=>page.questions.length),[1,1,1]);
  const realUnlisted={pages:[{sequenceNo:3,questions:[
    {number:'续前页-其他小题',prompt:'请写出理由。',studentAnswer:'学生实际写了理由'},
    {number:'三-3',prompt:'修改下面这段话',studentAnswer:'已修改'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(realUnlisted,rubric),[]);
  const numberedMissingFromRubric={pages:[{sequenceNo:3,questions:[
    {number:'三-4',prompt:'下列哪项正确（ ）',studentAnswer:'未填写'},
    {number:'三-3',prompt:'修改下面这段话',studentAnswer:'已修改'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(numberedMissingFromRubric,rubric),[]);
});

test('扫描阅读材料中的段落编号与续页小节标题不单独计分',()=>{
  const rubric={documents:[{questions:[1,2,3].map(n=>({number:`四（二）-${n}`,maxScore:2}))}]};
  const report={pages:[
    {sequenceNo:3,questions:[{number:'四',prompt:'文章正文段落。'.repeat(35),
      studentAnswer:'无需作答'}]},
    {sequenceNo:4,questions:[{number:'续前页（二）',prompt:'阅读材料标题和导语',
      studentAnswer:'无需作答'}]},
    {sequenceNo:5,questions:[2,3,4,5,6,7,8].map(n=>({
      number:`续前页-四-阅读材料${'①②③④⑤⑥⑦⑧'[n-1]}`,
      prompt:'土楼的建筑、居住与历史资料。'.repeat(5),
      studentAnswer:n===4?'学生在原文中圈画':''}))},
    {sequenceNo:6,questions:[1,2,3].map(n=>({number:`四（二）-${n}`,
      prompt:`请回答第${n}题`,studentAnswer:'学生作答'}))}
  ]};
  const removed=removeTimedPrintedMaterialRows(report,rubric);
  assert.equal(removed.length,9);
  assert.deepEqual(report.pages.map(page=>page.questions.length),[0,0,0,3]);

  const noLater={pages:[{sequenceNo:5,questions:[{
    number:'续前页-四-阅读材料④',prompt:'正文段落。'.repeat(20),
    studentAnswer:'旁边有学生批注'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(noLater,rubric),[]);
  const explicit={pages:[{sequenceNo:5,questions:[{
    number:'续前页-四-阅读材料④',prompt:'请根据这段材料回答问题？',
    studentAnswer:'学生作答'}]},report.pages[3]]};
  assert.deepEqual(removeTimedPrintedMaterialRows(explicit,rubric),[]);
});

test('底稿确认无独立题号时，跨页重复题与正文段落不重复评分',()=>{
  const rubric={documents:[{questions:[1,2,3].map(n=>
    ({number:`四（一）-${n}`,maxScore:2})).concat([1,2,3].map(n=>
      ({number:`四（二）-${n}`,maxScore:2})))}]};
  const report={pages:[
    {sequenceNo:4,printedPage:4,questions:[1,2,3].map(n=>({
      number:`四（一）-${n}`,prompt:`请回答第${n}题`,studentAnswer:'学生作答'}))},
    {sequenceNo:5,printedPage:5,questions:[
      {number:'四（一）-2',prompt:'阅读材料正文。'.repeat(20),studentAnswer:'未填写'},
      {number:'四（一）-3',prompt:'阅读材料正文。'.repeat(12),studentAnswer:'未填写'},
      {number:'四-4',prompt:'土楼的建筑材料与历史。'.repeat(10),studentAnswer:'原文有圈画'},
      {number:'四-5',prompt:'土楼的建筑材料与历史。'.repeat(10),studentAnswer:''}]},
    {sequenceNo:6,printedPage:6,questions:[1,2,3].map(n=>({
      number:`四（二）-${n}`,prompt:`请回答第${n}题`,studentAnswer:'学生作答'}))}
  ]};
  const evidence=[{anchorCount:2,ocrChars:300},{anchorCount:2,ocrChars:300},
    {anchorCount:2,ocrChars:300},{anchorCount:3,ocrChars:300},
    {anchorCount:0,ocrChars:1000},{anchorCount:3,ocrChars:300}];
  assert.equal(removeTimedTemplateMaterialPageRows(report,rubric,evidence).length,4);
  assert.equal(report.pages[1].questions.length,0);
  const realCrossPage={pages:[report.pages[0],{sequenceNo:5,printedPage:5,questions:[
    {number:'四（一）-2',prompt:'上一页的题目在本页继续作答。'.repeat(10),
      studentAnswer:'学生写下完整的跨页答案'}]},report.pages[2]]};
  assert.deepEqual(removeTimedTemplateMaterialPageRows(realCrossPage,rubric,evidence),[]);
  assert.equal(realCrossPage.pages[1].questions.length,1);
  const unique={pages:[{sequenceNo:5,printedPage:5,questions:[
    {number:'四（一）-2',prompt:'请回答本页独立题目',studentAnswer:'学生作答'}]}]};
  assert.deepEqual(removeTimedTemplateMaterialPageRows(unique,rubric,evidence),[]);
});

test('无大题前缀的跨页阅读段落只在底稿和后续真题共同确认时移除',()=>{
  const rubric={documents:[{questions:[1,2,3].map(n=>
    ({number:`四（二）-${n}`,maxScore:2}))}]};
  const reading={number:'续前页-阅读材料④',prompt:'土楼建造的历史和细节。'.repeat(5),
    studentAnswer:'原文旁有圈画'};
  const questions=[1,2,3].map(n=>({number:`四（二）-${n}`,
    prompt:`请回答第${n}题`,studentAnswer:'独立作答'}));
  const report={pages:[{sequenceNo:5,printedPage:5,questions:[reading]},
    {sequenceNo:6,printedPage:6,questions}]};
  const evidence=Array.from({length:6},(_,index)=>({
    anchorCount:index===4?0:3,ocrChars:500}));
  assert.deepEqual(removeTimedTemplateMaterialPageRows(report,rubric,evidence),[
    {sequenceNo:5,questionNumber:'续前页-阅读材料④',
      reason:'blank_template_has_no_printed_question'}]);
  assert.equal(report.pages[0].questions.length,0);
  const noLater={pages:[{sequenceNo:5,printedPage:5,questions:[reading]}]};
  assert.deepEqual(removeTimedTemplateMaterialPageRows(noLater,rubric,evidence),[]);
  const asked={pages:[{sequenceNo:5,printedPage:5,questions:[{
    ...reading,prompt:'请根据材料回答问题？'.repeat(5)}]},
    {sequenceNo:6,printedPage:6,questions}]};
  assert.deepEqual(removeTimedTemplateMaterialPageRows(asked,rubric,evidence),[]);
  const combined={pages:[{sequenceNo:5,printedPage:5,questions:[{
    number:'续前页（阅读材料）',prompt:'土楼建造的历史和细节。'.repeat(5),
    studentAnswer:'模型把印刷正文和旁边圈画合并转录。'.repeat(8)}]},
    {sequenceNo:6,printedPage:6,questions}]};
  assert.equal(removeTimedTemplateMaterialPageRows(combined,rubric,evidence).length,1);
  assert.equal(combined.pages[0].questions.length,0);
});

test('跨页单选题的末尾选项不产生独立计分行',()=>{
  const rubric={documents:[{questions:[2,3].map(n=>({number:`二-${n}`,maxScore:2}))}]};
  const report={pages:[
    {sequenceNo:1,questions:[{number:'二-2',prompt:'下列说法正确的一项是（  ）',
      studentAnswer:'B'}]},
    {sequenceNo:2,questions:[
      {number:'续前页选择题-D',prompt:'D. 这是上一题的第四个选项',studentAnswer:'无独立作答'},
      {number:'二-3',prompt:'选择正确的一项',studentAnswer:'C'}]}
  ]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric)
    .map(item=>item.questionNumber),['续前页选择题-D']);
  assert.equal(report.pages[1].questions.length,1);
  assert.deepEqual(removeTimedPrintedMaterialRows({pages:[report.pages[1]]},rubric),[]);
  const alternate={pages:[report.pages[0],{sequenceNo:2,questions:[
    {number:'续前页-选择题D选项',prompt:'D. 上题末尾的印刷选项',studentAnswer:''},
    {number:'二-3',prompt:'选择正确的一项',studentAnswer:'C'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(alternate,rubric),[
    {sequenceNo:2,questionNumber:'续前页-选择题D选项'}]);
  const marked={pages:[report.pages[0],{sequenceNo:2,questions:[
    {number:'续前页-选择题D选项',prompt:'D. 上题末尾的印刷选项',
      studentAnswer:'学生在选项旁写了答案'},
    {number:'二-3',prompt:'选择正确的一项',studentAnswer:'C'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(marked,rubric),[]);
});

test('同页已有多道标准题时无独立作答的裸续页说明不计分',()=>{
  const rubric={documents:[{questions:[1,2,3].map(n=>
    ({number:`四（一）-${n}`,maxScore:2}))}]};
  const make=studentAnswer=>({pages:[{sequenceNo:4,questions:[
    ...[1,2,3].map(n=>({number:`四（一）-${n}`,
      prompt:`请回答第${n}题`,studentAnswer:'实际作答'})),
    {number:'续前页',prompt:'前页阅读材料的印刷文字接续。',studentAnswer}]}]});
  const report=make('');
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric),[
    {sequenceNo:4,questionNumber:'续前页'}]);
  assert.equal(report.pages[0].questions.length,3);
  assert.deepEqual(removeTimedPrintedMaterialRows(make('学生继续作答'),rubric),[]);
  const echo=make('前页阅读材料的印刷文字接续。');
  assert.deepEqual(removeTimedPrintedMaterialRows(echo,rubric),[
    {sequenceNo:4,questionNumber:'续前页'}]);
  const oneQuestion={pages:[{sequenceNo:4,questions:[
    {number:'续前页',prompt:'前页阅读材料的印刷文字接续。',
      studentAnswer:'前页阅读材料的印刷文字接续。'},
    {number:'四（一）-3',prompt:'请回答第3题',studentAnswer:'实际作答'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(oneQuestion,rubric),[
    {sequenceNo:4,questionNumber:'续前页'}]);
  const oneWithoutAnswer={pages:[{sequenceNo:4,questions:[
    {number:'续前页',prompt:'前页阅读材料的印刷文字接续。',studentAnswer:''},
    {number:'四（一）-3',prompt:'请回答第3题',studentAnswer:'实际作答'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(oneWithoutAnswer,rubric),[
    {sequenceNo:4,questionNumber:'续前页'}]);
  const asked=make('');
  asked.pages[0].questions.at(-1).prompt='请回答续页上的独立问题？';
  assert.deepEqual(removeTimedPrintedMaterialRows(asked,rubric),[]);
});

test('底稿末尾的下节标题固定下一页重新从 1 编号的归属',()=>{
  const rubric={documents:[{questions:[
    ...[1,2,3].map(n=>({number:`四（一）-${n}`,maxScore:2})),
    ...[1,2,3,4,5].map(n=>({number:`四（二）-${n}`,maxScore:2}))]}]};
  const report={pages:[
    {sequenceNo:3,printedPage:3,questions:[{number:'三-3',prompt:'前一大题',studentAnswer:'作答'}]},
    {sequenceNo:4,printedPage:4,questions:[
      {number:'材料三-1(1)',prompt:'判断第一项',studentAnswer:'√'},
      {number:'材料三-1(2)',prompt:'判断第二项',studentAnswer:'×'},
      {number:'材料三-1(3)',prompt:'判断第三项',studentAnswer:'×'},
      {number:'材料三-2',prompt:'选择',studentAnswer:'B'},
      {number:'材料三-3',prompt:'计算',studentAnswer:'200'}]},
    {sequenceNo:5,printedPage:5,questions:[]},
    {sequenceNo:6,printedPage:6,questions:[1,2,3,4,5].map(n=>({
      number:String(n),prompt:'第 '+n+' 题',studentAnswer:'作答'}))}
  ]};
  const pages=[{anchorCount:3},{anchorCount:3},{anchorCount:1},
    {anchorCount:3,trailingSubsection:'二'},{anchorCount:0},{anchorCount:4}];
  const aligned=alignTimedQuestionsToTemplateSections(report,rubric,pages);
  assert.equal(aligned.length,10);
  assert.deepEqual(report.pages[1].questions.map(item=>item.number),
    ['四（一）-1(1)','四（一）-1(2)','四（一）-1(3)','四（一）-2','四（一）-3']);
  assert.deepEqual(report.pages[3].questions.map(item=>item.number),
    [1,2,3,4,5].map(n=>`四（二）-${n}`));
  assert.deepEqual(alignTimedRecognizedQuestions(report,rubric),[]);
  assert.equal(report.pages[0].questions[0].number,'三-3');
});
