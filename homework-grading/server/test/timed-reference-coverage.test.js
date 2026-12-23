import test from 'node:test';
import assert from 'node:assert/strict';
import {printedTimedQuestions,printedTimedChoiceSets,printedTimedSubsectionChoices,
  timedReferenceCoverageIssues} from '../src/timed-reference-coverage.js';
import {normalizeTimedRubric,reuseTimedCanonicalRubric} from '../src/timed-rubric.js';

const reference=`【第 1 页】
一、生活记录
1. 读音选择。2 分
2. 看拼音写字。8 分
【第 2 页】
二、生活中的知识
1. 选择题。2 分
2. 选择题。2 分
3. 选择题。2 分
4. 选择题。2 分
5. 选择题。2 分
6. 阅读并完成练习，每小题 2 分
(1)改写句子。
【第 3 页】
(2)继续改写。
(3)描写活动。
7. 补全内容。8 分
三、阅读材料
1. 解释词语。2 分`;

test('printed hierarchy continues across PDF pages',()=>{
  const printed=printedTimedQuestions(reference);
  assert.deepEqual([...printed.keys()],['一-1','一-2','二-1','二-2','二-3','二-4',
    '二-5','二-6','二-7','三-1']);
  assert.deepEqual([...printed.get('二-6').children],[1,2,3]);
});

test('numbering restarted in reading subsections receives distinct internal roots',()=>{
  const source=`四、阅读文章（29分）
（一）拙政园（9分）
1. 判断。（3分）
2. 选择。（3分）
3. 计算。（3分）
（二）福建土楼（20分）
1. 填档案卡。（5分）
2. 选图。（3分）
3. 说明方法。（4分）
4. 选择。（3分）
5. 劝说。（5分）`;
  assert.deepEqual([...printedTimedQuestions(source).keys()],
    ['四-1','四-2','四-3','四-4','四-5','四-6','四-7','四-8']);
  const questions=[3,3,3,5,3,4,3,5].map((maxScore,index)=>({
    number:`四-${index+1}`,maxScore}));
  assert.deepEqual(timedReferenceCoverageIssues(source,questions),[]);
  const hierarchical=questions.map((item,index)=>({...item,
    number:`四（${index<3?'一':'二'}）-${index<3?index+1:index-2}`}));
  assert.deepEqual(timedReferenceCoverageIssues(source,hierarchical),[]);
  const rubric=normalizeTimedRubric({version:1,documents:[{
    sourceFile:'标准.pdf',paperTitle:'',totalScore:100,
    questions:[...hierarchical.map(item=>({...item,adjustedMaxScore:item.maxScore,
      answer:'参考答案',criteria:'按原文评分',category:'阅读类'})),
      {number:'一-1',maxScore:41,adjustedMaxScore:41,answer:'答案',criteria:'依据原文',category:'语言基础类'},
      {number:'五',maxScore:30,adjustedMaxScore:30,isComposition:true,
        answer:'作文',criteria:'根据作文标准',category:'表达类'}],sections:[],unresolved:[]}],issues:[]},
  [{fileName:'标准.pdf',text:source}]);
  assert.ok(!rubric.documents[0].unresolved.some(issue=>issue.includes('重复计分题号')));
});

test('没有来源证据的模型缺口与分区总分不得阻断已核全题百分制',()=>{
  const source=`选择题 2 分一题 答案 CC\n二、生活练习\n1. 选择。\n2. 选择。\n`+
    `四、阅读\n3. 找出证据，66 分。示例答案：两处。\n五、作文`;
  const questions=[1,2].map(index=>({number:`二-${index}`,maxScore:2,adjustedMaxScore:2,
    answer:'C',criteria:'依据答案',category:'语言基础类'})).concat([
      {number:'四-3',maxScore:66,adjustedMaxScore:66,answer:'两处证据',
        criteria:'每处独立证据给 33 分',category:'阅读类'},
      {number:'五-1',maxScore:30,adjustedMaxScore:30,answer:'作文',
        criteria:'按学校作文标准评分',category:'表达类',isComposition:true}]);
  const input={version:1,documents:[{sourceFile:'标准.pdf',paperTitle:'试卷',totalScore:100,
    questions,sections:[{number:'二',totalScore:26,evidence:'二、生活练习'}],
    unresolved:['第二大题第1小题未给出答案字母，建议核对',
      '四-3原文仅给出示例答案，未列明完整评分细则',
      '作文未提供专属评分细则','分区二原文明示共26分，与逐题合计冲突',
      '第二大题未在原文标题处给出整题总分，依据逐题分值核算',
      '四-3要求在文中画线，纯文本提取无法保留画线位置，已用文字证据说明处理',
      '四-3为开放题，原文仅给示例，答案不唯一，已按细则处理']}],
    issues:['选择题答案字母未明确给出，建议核对']};
  const normalized=normalizeTimedRubric(input,[{fileName:'标准.pdf',text:source}]);
  assert.equal(normalized.documents[0].normalization.fullScore,100);
  assert.deepEqual(normalized.documents[0].unresolved,[]);
  assert.deepEqual(normalized.issues,[]);
  assert.ok(normalized.documents[0].resolvedWarnings.length>=7);
  const conflicted=structuredClone(input);
  conflicted.documents[0].sections=[{number:'二',totalScore:26,
    evidence:'二、生活练习共 26 分'}];
  const withConflict=normalizeTimedRubric(conflicted,[{fileName:'标准.pdf',
    text:source.replace('二、生活练习','二、生活练习共 26 分')}]);
  assert.ok(withConflict.documents[0].unresolved.some(issue=>issue.includes('分区 二 原文总分')));
  const unreadable=structuredClone(input);
  unreadable.documents[0].unresolved=['第四大题图表无法辨认'];
  const unreadableResult=normalizeTimedRubric(unreadable,[{fileName:'标准.pdf',text:source}]);
  assert.ok(unreadableResult.documents[0].unresolved.includes('第四大题图表无法辨认'));
  const stored=structuredClone(normalized);
  stored.documents[0].sourceFile='old-ref · 标准.pdf';
  const oldRefs=[{id:'old-ref',file_name:'标准.pdf',sha256:'same-pdf',extracted_text:source}];
  const newRefs=[{id:'new-ref',file_name:'改名.pdf',sha256:'same-pdf',extracted_text:source}];
  const reused=reuseTimedCanonicalRubric(stored,oldRefs,newRefs);
  assert.equal(reused.documents[0].sourceFile,'new-ref · 改名.pdf');
  assert.equal(reused.documents[0].normalization.fullScore,100);
  assert.equal(reuseTimedCanonicalRubric(stored,oldRefs,[{...newRefs[0],extracted_text:source+'改动'}]),null);
});

test('a 100-point rubric cannot hide missing printed questions or invented children',()=>{
  const questions=['一-1','一-2','二-1','二-2(1)','二-2(2)','二-2(3)','二-3','二-6(1)',
    '二-6(2)','二-6(3)','三-1'].map(number=>({number}));
  const issues=timedReferenceCoverageIssues(reference,questions);
  assert.deepEqual(issues,[
    '原文题 二-2 无分项编号，评分标准却将其拆成分项',
    '原文题 二-4 未进入逐题评分标准',
    '原文题 二-5 未进入逐题评分标准',
    '原文题 二-7 未进入逐题评分标准'
  ]);
  const corrected=['一-1','一-2','二-1','二-2','二-3','二-4','二-5','二-6(1)',
    '二-6(2)','二-6(3)','二-7','三-1'].map(number=>({number}));
  assert.deepEqual(timedReferenceCoverageIssues(reference,corrected),[]);
  assert.deepEqual(timedReferenceCoverageIssues(reference,[...corrected,{number:'二-8'}]),
    ['评分标准题 二-8 在印刷原文中没有对应题号']);
});

test('printed point labels catch decimal misread and omitted child points',()=>{
  const source=`三、阅读材料
1. 第一题。2 分
2. 第二题。4 分
3.5 分读画线句子，回答问题。
四、阅读材料
1. 第一题。2 分
2. 第二题。3 分
3. 第三题。2 分
4. 回答问题。
(1) 先回答第一问，2 分
(2) 再回答第二问，每空 2 分，共 6 分`;
  const questions=['三-1','三-2','三-3','四-1','四-2','四-3','四-4']
    .map(number=>({number,maxScore:number==='三-3'?3.5:number==='四-4'?6:2}));
  assert.deepEqual(timedReferenceCoverageIssues(source,questions),[
    '原文题 三-3 题首明示 5 分，评分标准为 3.5 分',
    '原文题 四-4 分项分值合计 8 分，评分标准为 6 分'
  ]);
  questions.find(item=>item.number==='三-3').maxScore=5;
  questions.find(item=>item.number==='四-4').maxScore=8;
  assert.deepEqual(timedReferenceCoverageIssues(source,questions),[]);
});

test('printed answer sequence validates each choice independently',()=>{
  const source=`一、基础题\n1. 基础。64 分\n选择题 2 分一题 答案 CAB\n二、选择题\n1. 第一题。\n2. 第二题。\n3. 第三题。`;
  assert.deepEqual(printedTimedChoiceSets(source),[{major:'二',points:2,answers:'CAB'}]);
  const rows=['C','A','B'].map((answer,index)=>({number:`二-${index+1}`,answer,maxScore:2}));
  assert.deepEqual(timedReferenceCoverageIssues(source,[{number:'一-1',maxScore:64},...rows]),[]);
  rows[1].answer='C';
  assert.deepEqual(timedReferenceCoverageIssues(source,[{number:'一-1',maxScore:64},...rows]),
    ['原文题 二-2 选择题答案串为 A，评分标准为 C']);
});

test('阅读小节的明确选项校正模型猜测；冲突的答案不自动采用',()=>{
  const source=`四 (一)1.(1)√ (2)× 2.C\n(二)1.结构精致 依山傍水\n冬暖夏凉 干湿适宜 2.B 3.说明理由`;
  assert.deepEqual([...printedTimedSubsectionChoices(source)],
    [['四(一)-2','C'],['四(二)-2','B']]);
  assert.equal(printedTimedSubsectionChoices(source+'\n2.C').has('四(二)-2'),false);
  const result=normalizeTimedRubric({version:1,documents:[{sourceFile:'标准.pdf',
    paperTitle:'试卷',totalScore:100,sections:[],questions:[
      {number:'四（二）-2',answer:'C',criteria:'选 C 得 3 分',maxScore:3,category:'阅读类'},
      {number:'五',answer:'作文',criteria:'作文标准',maxScore:30,
        isComposition:true,category:'表达类'}],unresolved:[]}],issues:[]},
  [{fileName:'标准.pdf',text:source}]);
  const question=result.documents[0].questions[0];
  assert.equal(question.answer,'B');
  assert.match(question.criteria,/选 B 得 3 分/);
  assert.ok(result.documents[0].resolvedWarnings.some(warning=>warning.includes('四(二)-2')));
});

test('source-verified layout advisory becomes warning; wrong model answer is corrected from printed key',()=>{
  const source=`一、基础题\n1. 基础。64 分\n选择题 2 分一题 答案 CAB\n二、选择题\n1. 第一题。\n2. 第二题。\n3. 第三题。\n五、作文`;
  const advisory='第二大题选择题选项排版交错，已依据原文答案串和题目顺序匹配，建议核验。';
  const questions=[{number:'一-1',answer:'基础',maxScore:64,category:'语言基础类'},
    ...['C','A','B'].map((answer,index)=>({number:`二-${index+1}`,answer,maxScore:2,category:'语言基础类'})),
    {number:'五-1',answer:'作文',maxScore:30,isComposition:true,category:'表达类'}];
  const doc={sourceFile:'标准.pdf',paperTitle:'试卷',totalScore:100,questions,
    sections:[],unresolved:[advisory]};
  const result=normalizeTimedRubric({version:1,documents:[doc],issues:[advisory]},
    [{fileName:'标准.pdf',text:source}]);
  assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.documents[0].unresolved,[]);
  assert.equal(result.documents[0].normalization.fullScore,100);
  assert.equal(result.documents[0].resolvedWarnings.length,2);
  const wrong=normalizeTimedRubric({version:1,documents:[{...doc,questions:questions.map(q=>
    q.number==='二-2'?{...q,answer:'C'}:q)}],issues:[advisory]},
    [{fileName:'标准.pdf',text:source}]);
  assert.equal(wrong.documents[0].questions.find(q=>q.number==='二-2').answer,'A');
  assert.deepEqual(wrong.documents[0].unresolved,[]);
  assert.deepEqual(wrong.issues,[]);
  assert.ok(wrong.documents[0].resolvedWarnings.some(issue=>issue.includes('二-2 选择题答案')));
});

test('printed header and child totals correct a plausible but wrong 100-point allocation',()=>{
  const source=`一、基础题\n1. 基础题。57 分\n三、阅读题\n3.5 分读文章后回答。\n四、阅读题\n4. 回答问题。\n(1) 分类回答。2 分\n(2) 三空作答，每空 2 分，共 6 分\n五、作文`;
  const questions=[{number:'一-1',maxScore:57,answer:'甲',category:'语言基础类'},
    {number:'三-3',maxScore:3.5,answer:'乙',category:'阅读类'},
    {number:'四-4',maxScore:6,answer:'丙',category:'阅读类'},
    {number:'五-1',maxScore:30,answer:'作文',isComposition:true,category:'表达类'}];
  const issue='三-3 题首标注 3.5 分，原始分值存在冲突';
  const result=normalizeTimedRubric({version:1,documents:[{sourceFile:'标准.pdf',
    paperTitle:'试卷',totalScore:100,sections:[],questions,unresolved:[issue]}],issues:[]},
    [{fileName:'标准.pdf',text:source}]);
  const doc=result.documents[0];
  assert.deepEqual(doc.questions.map(question=>question.maxScore),[57,5,8,30]);
  assert.equal(doc.normalization.fullScore,100);
  assert.deepEqual(doc.unresolved,[]);
  assert.ok(doc.resolvedWarnings.some(warning=>warning.includes('三-3 原始满分')));
  assert.ok(doc.resolvedWarnings.some(warning=>warning.includes('四-4 原始满分')));
});
