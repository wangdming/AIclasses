import {layoutInk} from '../src/answer-ink.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {normalizeTimedRubric,reconcileTimedScoresWithRubric,scoreMissingPrintedPages,applyTimedRubricWeights,
  alignTimedEssayRecognition,alignTimedRecognizedQuestions,mergeTimedPrintedFlowSteps,
  mergeTimedRepeatedSubquestionRows,
  removeTimedPrintedMaterialRows,
  timedCollapsedRecognitionTargets,mergeTimedCollapsedRecognition,
  timedMissingRecognitionTargets,mergeTimedMissingRecognition,
  resolvedTimedRubricScoreIssue} from '../src/timed-rubric.js';

test('流程图印刷示例不计分，三个学生填写框归回唯一父题',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-2',maxScore:3,
    answer:'①固定示例；②步骤二；③步骤三；④步骤四',criteria:'三个空按步骤评分'}]}]};
  const make=(number,prompt,studentAnswer)=>({number,prompt,studentAnswer});
  const questions=[make('四-2','按顺序填写步骤',''),
    make('2①','第一步已印出固定示例','固定示例'),
    make('2②','第二步','学生作答二'),make('2③','第三步','学生作答三'),
    make('2④','第四步','学生作答四')];
  const report={paperTitle:'试卷',pages:[{sequenceNo:5,questions}]};
  assert.deepEqual(mergeTimedPrintedFlowSteps(report,rubric),[{
    sequenceNo:5,questionNumber:'四-2',sourceBoxCount:4,scoredBoxCount:3}]);
  assert.equal(questions.length,1);
  assert.equal(questions[0].number,'四-2');
  assert.equal(questions[0].studentAnswer,'②学生作答二；③学生作答三；④学生作答四');
  assert.deepEqual(mergeTimedPrintedFlowSteps(report,rubric),[]);
  const withoutPrintedEvidence={paperTitle:'试卷',pages:[{sequenceNo:5,questions:[
    make('四-2','填写步骤',''),make('2①','第一步','填写一'),
    make('2②','第二步','填写二'),make('2③','第三步','填写三'),
    make('2④','第四步','填写四')]}]};
  assert.deepEqual(mergeTimedPrintedFlowSteps(withoutPrintedEvidence,rubric),[]);
  assert.equal(withoutPrintedEvidence.pages[0].questions.length,5);
});

test('同一阅读分项的多处作答按评分标准合为唯一计分题并保留原文',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-4',maxScore:8,
    criteria:'第（1）小题2分；第（2）题每条横线2分，共6分。'}]}]};
  const make=(prompt,studentAnswer)=>({number:'四-4(2)',prompt,studentAnswer});
  const report={paperTitle:'试卷',pages:[{sequenceNo:6,questions:[
    {number:'四-4(1)',prompt:'第一问',studentAnswer:'作答'},
    make('第一处填空','第一处作答'),make('第二处填空','第二处作答'),
    make('第三处填空','第三处作答'),
    {number:'五',prompt:'习作',studentAnswer:'作文'}]}]};
  assert.deepEqual(mergeTimedRepeatedSubquestionRows(report,rubric),[{
    sequenceNo:6,questionNumber:'四-4(2)',answerLines:3,rubricMaxScore:6}]);
  assert.deepEqual(report.pages[0].questions.map(row=>row.number),['四-4(1)','四-4(2)','五']);
  assert.match(report.pages[0].questions[1].studentAnswer,/①第一处作答；②第二处作答；③第三处作答/);
  assert.deepEqual(mergeTimedRepeatedSubquestionRows(report,rubric),[]);
  const repeated={paperTitle:'试卷',pages:[{sequenceNo:6,questions:[
    make('同一处填空','同一作答'),make('同一处填空','同一作答')]}]};
  assert.deepEqual(mergeTimedRepeatedSubquestionRows(repeated,rubric),[]);
  assert.equal(repeated.pages[0].questions.length,2);
  const withoutBasis={documents:[{paperTitle:'试卷',questions:[
    {number:'四-4',maxScore:8,criteria:'综合评分'}]}]};
  const uncertain={paperTitle:'试卷',pages:[{sequenceNo:6,questions:[
    make('第一处填空','甲'),make('第二处填空','乙')]}]};
  assert.deepEqual(mergeTimedRepeatedSubquestionRows(uncertain,withoutBasis),[]);
  assert.equal(uncertain.pages[0].questions.length,2);
});

test('跨页印刷阅读材料误带题号时只移除材料行，保留后续真实作答',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'三-1',maxScore:2},{number:'三-2',maxScore:4},
    {number:'四-1',maxScore:2},{number:'四-2',maxScore:3}]}]};
  const make=(number,prompt,studentAnswer)=>({number,prompt,studentAnswer});
  const report={paperTitle:'试卷',pages:[
    {sequenceNo:3,questions:[make('三-1','阅读文言材料','未填写'),
      make('三-2','阅读探月工程的说明材料及表格','未填写')]},
    {sequenceNo:4,questions:[make('三-1','解释加点词语','实际解释'),
      make('三-2','概括事件起因经过结果','实际概括'),
      make('四-1','阅读《短文》选文开头部分','未填写')]},
    {sequenceNo:5,questions:[make('四-2','阅读《短文》剩余选文','印刷正文片段'),
      make('四-1(1)','解释词语','实际解释一'),
      make('四-1(2)','解释词语','实际解释二'),
      make('四-2','提取步骤填在方框里','实际步骤')]}]};
  const removed=removeTimedPrintedMaterialRows(report,rubric);
  assert.equal(removed.length,4);
  assert.deepEqual(report.pages.map(page=>page.questions.map(question=>question.number)),
    [[],['三-1','三-2'],['四-1(1)','四-1(2)','四-2']]);
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric),[]);
  const noLater={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[
    make('三-1','阅读文言材料','未填写')]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(noLater,rubric),[]);
});

test('缺少阅读小题页时移除无作答的大题材料，保留有实际作答的大题',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'四-1',maxScore:2},{number:'四-2',maxScore:3}]}]};
  const material={number:'四',prompt:'活动三：观察昆虫。四、小小的蜘蛛尽显织网之智。蛛网的建筑：我喜欢观察小蜘蛛的织网过程。',
    studentAnswer:''};
  const report={paperTitle:'试卷',pages:[{sequenceNo:4,questions:[material]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric),
    [{sequenceNo:4,questionNumber:'四'}]);
  assert.deepEqual(report.pages[0].questions,[]);
  const answered={paperTitle:'试卷',pages:[{sequenceNo:4,questions:[
    {...material,studentAnswer:'确有学生作答，不能作为印刷材料删除。'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(answered,rubric),[]);
  const short={paperTitle:'试卷',pages:[{sequenceNo:4,questions:[{
    number:'四',prompt:'观察蜘蛛织网，体会神奇！',studentAnswer:''}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(short,rubric),
    [{sequenceNo:4,questionNumber:'四'}]);
});

test('模型把无作答活动名称命名为板块标题时移除材料行，不删除真实作答',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'三-5',maxScore:2},
    {number:'四-1',maxScore:2}]}]};
  const title={number:'板块标题',prompt:'活动三：探虫居之奇特',studentAnswer:''};
  const report={paperTitle:'试卷',pages:[{sequenceNo:4,questions:[
    {number:'三-5',prompt:'回答问题',studentAnswer:'有作答'},title]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric),[
    {sequenceNo:4,questionNumber:'板块标题'}]);
  assert.deepEqual(report.pages[0].questions.map(question=>question.number),['三-5']);
  const answered={paperTitle:'试卷',pages:[{sequenceNo:4,questions:[
    {...title,studentAnswer:'有作答'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(answered,rubric),[]);
});

test('同页共享长篇材料误标成第一小题时保留真正的短小题',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一-1',maxScore:2},{number:'一-2',maxScore:8},{number:'一-3',maxScore:4}]}]};
  const passage={number:'一-1',prompt:'清晨公园的长篇印刷随笔。'.repeat(14),
    studentAnswer:'整段材料中包含数道题的作答'.repeat(8)};
  const concise={number:'一-1',prompt:'给加点字选择正确的读音，画勾。',studentAnswer:'两个读音'};
  const report={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[passage,concise,
    {number:'一-2',prompt:'根据拼音写字',studentAnswer:'若干字词'},
    {number:'一-3',prompt:'查字典',studentAnswer:'部首'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric),
    [{sequenceNo:1,questionNumber:'一-1'}]);
  assert.equal(report.pages[0].questions[0],concise);
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric),[]);
  const noSpecific={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[passage,
    {number:'一-2',prompt:'根据拼音写字',studentAnswer:'若干字词'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(noSpecific,rubric),[]);
});

test('全部小题已单列时去掉大题综合行及阅读续页材料行',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一-1',maxScore:2},{number:'一-2',maxScore:8},
    {number:'四-1',maxScore:2},{number:'四-2',maxScore:3}]}]};
  const report={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[
    {number:'一',prompt:'阅读随笔完成练习',studentAnswer:'综合作答'},
    {number:'一-1',prompt:'选择读音',studentAnswer:'读音'},
    {number:'一-2',prompt:'填写字词',studentAnswer:'字词'}]},
  {sequenceNo:5,questions:[
    {number:'续前页-阅读文段',prompt:'说明文阅读文段，内容介绍织网过程。',
      studentAnswer:'摘录印刷文章内容'},
    {number:'四-1',prompt:'解释词语',studentAnswer:'解释'},
    {number:'四-2',prompt:'概括步骤',studentAnswer:'步骤'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric),[
    {sequenceNo:1,questionNumber:'一'},
    {sequenceNo:5,questionNumber:'续前页-阅读文段'}]);
  assert.deepEqual(report.pages.map(page=>page.questions.map(q=>q.number)),
    [['一-1','一-2'],['四-1','四-2']]);
});

test('标准中的父小题在照片中拆成分项时仍可去掉大题综合行',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'四-1',maxScore:2},{number:'四-2',maxScore:3},
    {number:'四-3',maxScore:2},{number:'四-4',maxScore:8}]}]};
  const report={paperTitle:'试卷',pages:[{sequenceNo:4,questions:[{
    number:'四',prompt:'阅读理解综合题',studentAnswer:'汇总作答'}]},
  {sequenceNo:5,questions:[
    {number:'四-1(1)',prompt:'解释',studentAnswer:'作答'},
    {number:'四-1(2)',prompt:'解释',studentAnswer:'作答'},
    {number:'四-2',prompt:'填写',studentAnswer:'作答'},
    {number:'四-3',prompt:'画线',studentAnswer:'作答'}]},
  {sequenceNo:6,questions:[
    {number:'四-4(1)',prompt:'选择',studentAnswer:'作答'},
    {number:'四-4(2)',prompt:'表达',studentAnswer:'作答'}]}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric),
    [{sequenceNo:4,questionNumber:'四'}]);
});

test('无作答的阅读篇名及正文开头不成为待评分题',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'四-1',maxScore:2,answer:'解释',criteria:'按解释给分'}]}]};
  const rows=[{sequenceNo:4,questionIndex:0,questionNumber:'蛛网的建筑',
    prompt:'蛛网的建筑 正文内容：蜘蛛织网的文章开头',studentAnswer:'',
    maxScore:0,awardedScore:0,needsReview:true,isComposition:false},
  {sequenceNo:5,questionIndex:0,questionNumber:'四-1',prompt:'解释词语',studentAnswer:'解释',
    maxScore:2,awardedScore:2,needsReview:false,isComposition:false}];
  const result=reconcileTimedScoresWithRubric(rows,rubric,'试卷');
  assert.deepEqual(result.issues,[]);
  assert.equal(rows[0].maxScore,0);
  assert.equal(rows[0].needsReview,false);
});

test('页末出现下一大题标题时，本页此前裸题号归上一大题',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    ...[1,2,3,4,5].map(index=>({number:'三-'+index,maxScore:index,answer:'答案'})),
    {number:'四-1',maxScore:2,answer:'答案'}]}]};
  const report={paperTitle:'试卷',pages:[{sequenceNo:4,questions:[
    ...[1,2,3,4].map(index=>({number:'四-'+index,prompt:'题目',studentAnswer:'作答'})),
    {number:'5',prompt:'题目',studentAnswer:'作答'},
    {number:'四',prompt:'下一大题标题',studentAnswer:''}]}]};
  alignTimedRecognizedQuestions(report,rubric);
  assert.deepEqual(report.pages[0].questions.map(question=>question.number),
    ['三-1','三-2','三-3','三-4','三-5','四']);
});

test('阅读续页的裸小题号依前页完成分区和标准顺序归到下一大题',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    ...[1,2,3,4,5].map(index=>({number:`三-${index}`,maxScore:2})),
    {number:'四-1',maxScore:2},{number:'四-2',maxScore:3},
    {number:'四-3',maxScore:2},{number:'四-4',maxScore:8}]}]};
  const report={paperTitle:'试卷',pages:[
    {sequenceNo:4,questions:[1,2,3,4,5].map(index=>({
      number:`三-${index}`,prompt:'题目',studentAnswer:'作答'}))},
    {sequenceNo:5,questions:['续前页-1','续前页-1(1)','续前页-1(2)',
      '续前页-2','续前页-3'].map(number=>({number,prompt:'题目',studentAnswer:'作答'}))},
    {sequenceNo:6,questions:[{number:'四-4',prompt:'题目',studentAnswer:'作答'}]}]};
  alignTimedRecognizedQuestions(report,rubric);
  assert.deepEqual(report.pages[1].questions.map(question=>question.number),
    ['四-1','四-1(1)','四-1(2)','四-2','四-3']);
  const variant={paperTitle:'试卷',pages:[report.pages[0],{sequenceNo:5,questions:[
    '续前页阅读-1','续前页阅读-2','续前页阅读-3'].map(number=>({
      number,prompt:'阅读小题',studentAnswer:'作答'}))},report.pages[2]]};
  alignTimedRecognizedQuestions(variant,rubric);
  assert.deepEqual(variant.pages[1].questions.map(question=>question.number),
    ['四-1','四-2','四-3']);
});

test('父题只承载第一分项作答且后两分项已列出时，归为第一分项',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'二-6',maxScore:6,
    criteria:'每小题2分，父题合计6分',answer:'三项答案'}]}]};
  const report={paperTitle:'试卷',pages:[{sequenceNo:2,questions:[
    {number:'二-6',prompt:'阅读材料后回答(1)(2)(3)',studentAnswer:'第一项独立作答'},
    {number:'二-6(2)',prompt:'第二项',studentAnswer:'第二项独立作答'},
    {number:'二-6(3)',prompt:'第三项',studentAnswer:'第三项独立作答'}]}]};
  alignTimedRecognizedQuestions(report,rubric);
  assert.equal(report.pages[0].questions[0].number,'二-6(1)');
});

test('大题综合摘要与已逐题评分的小题满分相同则不重复计分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    ...[2,8,4,2].map((maxScore,index)=>({number:'一-'+(index+1),maxScore,
      answer:'答案',criteria:'按标准给分'}))]}]};
  const rows=[{sequenceNo:1,questionIndex:0,questionNumber:'一',maxScore:16,
    awardedScore:13,studentAnswer:'综合材料',needsReview:false},
    ...[2,8,4,2].map((maxScore,index)=>({sequenceNo:1,questionIndex:index+1,
      questionNumber:'一-'+(index+1),maxScore,awardedScore:maxScore,
      studentAnswer:'作答',needsReview:false}))];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.equal(rows[0].maxScore,0);
  assert.equal(rows.reduce((sum,row)=>sum+row.maxScore,0),16);
});

test('跨页裸题号按标准分区推进，长活动标题不计分，短横线分题归父题',()=>{
  const question=(number,maxScore,criteria='')=>({number,maxScore,normalizedMaxScore:maxScore,
    category:'阅读类',answer:'参考要点',criteria});
  const rubric={documents:[{paperTitle:'试卷',normalization:{fullScore:100},questions:[
    ...[2,8,4,2].map((points,index)=>question(`一-${index+1}`,points)),
    ...[1,2,3,4,5].map(index=>question(`二-${index}`,2)),
    ...[1,2,3].map(index=>question(`二-6-(${index})`,2)),question('二-7',8),
    ...[2,4,5,2,2].map((points,index)=>question(`三-${index+1}`,points)),
    question('四-1',2,'每个词语解释正确给1分，共2分'),question('四-2',3),
    question('四-3',2),question('四-4-(1)',2),question('四-4-(2)',6),
    {...question('五',30),isComposition:true}]}]};
  const make=(number,answer='已作答')=>({number,prompt:'练习题',studentAnswer:answer});
  const report={paperTitle:'试卷',pages:[
    {sequenceNo:1,questions:[make('一-1'),make('一-2'),make('一-3'),make('一-4'),make('二-1')]},
    {sequenceNo:2,questions:[make('2.'),make('3.'),make('4.'),make('5.'),make('6.'),
      make('6(1)'),make('6(2)'),make('6(3)')]},
    {sequenceNo:3,questions:[make('7'),make('活动二三','阅读材料介绍，无独立题目作答')]},
    {sequenceNo:4,questions:[make('1'),make('2'),make('3'),make('4'),make('5')]},
    {sequenceNo:5,questions:[make('1-1'),make('1-2'),make('2'),make('3')]}]};
  const aligned=alignTimedRecognizedQuestions(report,rubric);
  assert.ok(aligned.some(item=>item.from==='1'&&item.to==='三-1'));
  assert.ok(aligned.some(item=>item.from==='1-1'&&item.to==='四-1(1)'));
  const rows=report.pages.flatMap(page=>page.questions.map((q,questionIndex)=>({
    sequenceNo:page.sequenceNo,questionIndex,questionNumber:q.number,
    studentAnswer:q.studentAnswer,referenceAnswer:'参考要点',basis:'依据标准',
    maxScore:q.number==='活动二三'||q.number==='二-6'||q.number==='6.'?0:
      q.number==='四-1(1)'||q.number==='四-1(2)'?2:
      rubric.documents[0].questions.find(item=>item.number===q.number)?.maxScore??2,
    awardedScore:q.number==='活动二三'||q.number==='二-6'||q.number==='6.'?0:2,
    needsReview:q.number==='活动二三',isComposition:false})));
  for(const row of rows)row.awardedScore=Math.min(row.awardedScore,row.maxScore);
  const checked=reconcileTimedScoresWithRubric(rows,rubric,'试卷');
  assert.deepEqual(checked.issues,[]);
  assert.equal(rows.find(item=>item.questionNumber==='活动二三').needsReview,false);
  assert.deepEqual(rows.filter(item=>item.questionNumber.startsWith('四-1(')).map(item=>item.maxScore),[1,1]);
});

test('同页前两道描述性题号由后续明确题号确定顺序',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一-1',maxScore:2},{number:'一-2',maxScore:8},
    {number:'一-3',maxScore:4},{number:'一-4',maxScore:2}]}]};
  const report={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[
    {number:'一-随文段内字音',studentAnswer:'已作答'},
    {number:'一-随文段内看拼音写字词',studentAnswer:'已作答'},
    {number:'一-3',studentAnswer:'已作答'},
    {number:'一-4',studentAnswer:'已作答'}]}]};
  assert.deepEqual(alignTimedRecognizedQuestions(report,rubric).map(item=>item.to),['一-1','一-2']);
});

test('父题细则写“各 1 分”时，两个分题不能各占 2 分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-1',maxScore:2,
    criteria:'两个词语解释各1分',answer:'两项释义',category:'阅读类'}]}]};
  const rows=[1,2].map((part,index)=>({sequenceNo:5,questionIndex:index,
    questionNumber:`四-1(${part})`,studentAnswer:'释义',referenceAnswer:'释义',basis:'符合要点',
    maxScore:2,awardedScore:2,needsReview:false}));
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.deepEqual(rows.map(row=>row.maxScore),[1,1]);
  assert.deepEqual(rows.map(row=>row.awardedScore),[1,1]);
});

test('父题与两个按细则拆分的小题同时出现时，父题不重复计分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-1',maxScore:2,
    criteria:'两个词语解释各1分',answer:'两项释义',category:'阅读类'}]}]};
  const rows=[{sequenceNo:5,questionIndex:0,questionNumber:'四-1',
    studentAnswer:'题干摘要',maxScore:2,awardedScore:null,needsReview:true},
    ...[1,2].map((part,index)=>({sequenceNo:5,questionIndex:index+1,
      questionNumber:`四-1(${part})`,studentAnswer:'释义',maxScore:1,
      awardedScore:1,needsReview:false}))];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.deepEqual([rows[0].maxScore,rows[0].awardedScore,rows[0].needsReview],[0,0,false]);
});

test('未定分的父题跨到下一页分题时不重复计满分，分题未定分仍待核',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-1',maxScore:2,
    answer:'两个解释',criteria:'每个词语解释正确得1分，共2分'}]}]};
  const rows=[{sequenceNo:4,questionIndex:0,questionNumber:'四-1',maxScore:2,
    awardedScore:null,studentAnswer:'材料页',needsReview:true},
    {sequenceNo:5,questionIndex:0,questionNumber:'四-1(1)',maxScore:1,
      awardedScore:null,studentAnswer:'待核',needsReview:true},
    {sequenceNo:5,questionIndex:1,questionNumber:'四-1(2)',maxScore:1,
      awardedScore:1,studentAnswer:'作答',needsReview:false}];
  reconcileTimedScoresWithRubric(rows,rubric,'试卷');
  assert.deepEqual([rows[0].maxScore,rows[0].awardedScore,rows[0].needsReview],[0,0,false]);
  assert.equal(rows[1].awardedScore,null);
  assert.equal(rows[1].needsReview,true);
});

test('空分父题与分题同页时去重，裸分题题号归位，阅读材料标题不计分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'二-6',maxScore:6,criteria:'三个分项各2分'},
    {number:'四-1',maxScore:2,criteria:'每个词语解释符合语境、意思正确得1分，共2分'},
    {number:'四-4',maxScore:8,criteria:'两部分按要求给分'}]}]};
  const report={paperTitle:'试卷',pages:[{sequenceNo:5,questions:[
    {number:'四-1',prompt:'解释词语',studentAnswer:'两项释义'},
    {number:'1-(1)',prompt:'第一词',studentAnswer:'释义'},
    {number:'1-(2)',prompt:'第二词',studentAnswer:'释义'}]}]};
  alignTimedRecognizedQuestions(report,rubric);
  assert.deepEqual(report.pages[0].questions.map(question=>question.number),
    ['四-1','四-1(1)','四-1(2)']);
  const rows=[{sequenceNo:2,questionIndex:0,questionNumber:'二-6',maxScore:6,
    awardedScore:null,studentAnswer:'',needsReview:true},
    ...[1,2,3].map((part,index)=>({sequenceNo:2,questionIndex:index+1,
      questionNumber:`二-6(${part})`,maxScore:2,awardedScore:2,studentAnswer:'作答',needsReview:false})),
    ...report.pages[0].questions.map((question,index)=>({sequenceNo:5,questionIndex:index,
      questionNumber:question.number,maxScore:index===0?2:1,awardedScore:index===0?2:1,
      studentAnswer:question.studentAnswer,needsReview:false})),
    {sequenceNo:4,questionIndex:0,questionNumber:'阅读材料：蛛网的建筑',
      maxScore:0,awardedScore:0,studentAnswer:'',needsReview:true},
    {sequenceNo:6,questionIndex:0,questionNumber:'四-4',maxScore:8,
      awardedScore:null,studentAnswer:'',needsReview:true},
    {sequenceNo:6,questionIndex:1,questionNumber:'四-4(1)',maxScore:2,
      awardedScore:2,studentAnswer:'作答',needsReview:false},
    {sequenceNo:6,questionIndex:2,questionNumber:'四-4(2)',maxScore:6,
      awardedScore:6,studentAnswer:'作答',needsReview:false}];
  reconcileTimedScoresWithRubric(rows,rubric,'试卷');
  assert.ok(rows.filter(row=>['二-6','四-1','四-4','阅读材料：蛛网的建筑']
    .includes(row.questionNumber)).every(row=>row.maxScore===0&&row.awardedScore===0&&
      row.needsReview===false));
});

test('活动标题即使被模型错给分，只要后续小题有标准对应仍不重复计分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一-1',maxScore:2,answer:'答案'},
    {number:'一-2',maxScore:8,answer:'答案'}]}]};
  const rows=[{sequenceNo:1,questionIndex:0,questionNumber:'活动一',maxScore:10,
    awardedScore:10,studentAnswer:'活动概述'.repeat(8),needsReview:true},
    {sequenceNo:1,questionIndex:1,questionNumber:'一-1',maxScore:2,awardedScore:2,
      studentAnswer:'作答',needsReview:false},
    {sequenceNo:1,questionIndex:2,questionNumber:'一-2',maxScore:8,awardedScore:8,
      studentAnswer:'作答',needsReview:false}];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.deepEqual([rows[0].maxScore,rows[0].awardedScore,rows[0].needsReview],[0,0,false]);
});

test('章节标题附有材料说明时仍按后续真实小题判为不计分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-1',maxScore:2,
    answer:'参考要点',criteria:'符合要点给分'}]}]};
  const rows=[{sequenceNo:5,questionIndex:0,questionNumber:'章节标题',maxScore:0,
    awardedScore:0,studentAnswer:'本页为阅读材料，下面另有作答',needsReview:true},
    {sequenceNo:5,questionIndex:1,questionNumber:'四-1',maxScore:2,
      awardedScore:2,studentAnswer:'作答',needsReview:false}];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.equal(rows[0].needsReview,false);
});

test('合并大题只在原图补识别出全部小题后替换，其他题保持原序',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    ...[1,2,3,4].map(number=>({number:`一-${number}`,maxScore:2})),
    {number:'二-1',maxScore:2},
    ...[1,2,3].map(number=>({number:`二-6-(${number})`,maxScore:2}))]}]};
  const q=(number,answer='练习作答文字'.repeat(8))=>({number,prompt:'印刷小题',studentAnswer:answer});
  const report={paperTitle:'试卷',pages:[
    {sequenceNo:1,questions:[q('一'),q('二-1','C')]},
    {sequenceNo:2,questions:[q('二-6')]}]};
  const targets=timedCollapsedRecognitionTargets(report,rubric);
  assert.deepEqual(targets.map(item=>[item.sequenceNo,item.expected.length]),[[1,4],[2,3]]);
  assert.equal(mergeTimedCollapsedRecognition(report,rubric,targets[0],{questions:[q('一-1'),q('一-2')]}),false);
  assert.equal(report.pages[0].questions[0].number,'一');
  assert.equal(mergeTimedCollapsedRecognition(report,rubric,targets[0],{questions:[
    q('一-1'),q('一-2'),q('一-3'),q('一-4'),q('二-1','C')]}),true);
  assert.deepEqual(report.pages[0].questions.map(item=>item.number),
    ['一-1','一-2','一-3','一-4','二-1']);
  assert.equal(mergeTimedCollapsedRecognition(report,rubric,targets[1],{questions:[
    q('6(1)'),q('6(2)'),q('6(3)')]}),true);
  assert.deepEqual(report.pages[1].questions.map(item=>item.number),
    ['二-6-(1)','二-6-(2)','二-6-(3)']);
  assert.deepEqual(timedCollapsedRecognitionTargets(report,rubric),[]);
});

test('同页两道已知题之间漏识别的小题定向补回，不凭分值补答案',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    ...[2,8,4,2].map((maxScore,index)=>({number:`一-${index+1}`,maxScore})),
    {number:'二-1',maxScore:2}]}]};
  const report={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[
    {number:'一-1',prompt:'读音',studentAnswer:'已作答'},
    {number:'一-3',prompt:'字典',studentAnswer:'已作答'},
    {number:'一-4',prompt:'句子',studentAnswer:'已作答'},
    {number:'二-1',prompt:'选择',studentAnswer:'已作答'}]}]};
  const targets=timedMissingRecognitionTargets(report,rubric);
  assert.deepEqual(targets,[{sequenceNo:1,expected:'一-2',before:'一-1',after:'一-3'}]);
  assert.equal(mergeTimedMissingRecognition(report,rubric,targets[0],{questions:[
    {number:'一-2',prompt:'看拼音写字词',studentAnswer:'已作答'}]}),true);
  assert.deepEqual(report.pages[0].questions.map(item=>item.number),
    ['一-1','一-2','一-3','一-4','二-1']);
  assert.deepEqual(timedMissingRecognitionTargets(report,rubric),[]);
});

test('同号两处分题按明确每处分值编号，末页无标点作文别名归唯一作文',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'三-1',maxScore:2,criteria:'每个加点字解释正确得1分，共2分'},
    {number:'五-1',maxScore:30,isComposition:true}]}]};
  const report={paperTitle:'试卷',pages:[{sequenceNo:4,questions:[
    {number:'三-1',prompt:'解释第一个加点字',studentAnswer:'词义一'},
    {number:'三-1',prompt:'解释第二个加点字',studentAnswer:'词义二'}]},
  {sequenceNo:5,questions:[{number:'续前页作文',prompt:'作文正文：写一篇文章',
    studentAnswer:'作文正文'.repeat(40)}]}]};
  alignTimedRecognizedQuestions(report,rubric);
  assert.deepEqual(report.pages[0].questions.map(question=>question.number),
    ['三-1(1)','三-1(2)']);
  assert.deepEqual(alignTimedEssayRecognition(report,rubric),
    {sequenceNo:5,questionIndex:0,questionNumber:'五-1'});
  assert.deepEqual(timedMissingRecognitionTargets(report,rubric),[]);
});

test('作文续页对齐唯一作文，材料标题不计分后缺页按标准零分补齐',()=>{
  const rubric={documents:[{paperTitle:'试卷',normalization:{fullScore:100},questions:[
    {number:'三-5',maxScore:2,normalizedMaxScore:2,answer:'要点'},
    {number:'四-1',maxScore:2,normalizedMaxScore:2,answer:'要点'},
    {number:'四-2',maxScore:3,normalizedMaxScore:3,answer:'要点'},
    {number:'四-3',maxScore:2,normalizedMaxScore:2,answer:'要点'},
    {number:'四-4-(1)',maxScore:2,normalizedMaxScore:2,answer:'要点'},
    {number:'四-4-(2)',maxScore:6,normalizedMaxScore:6,answer:'要点'},
    {number:'五',maxScore:30,normalizedMaxScore:30,isComposition:true,answer:'作文标准'}]}]};
  const report={paperTitle:'试卷',pages:[
    {sequenceNo:4,printedPage:4,questions:[{number:'三-5',prompt:'阅读小题',studentAnswer:'作答'},
      {number:'阅读材料《文章》',prompt:'阅读材料',studentAnswer:'无作答'}]},
    {sequenceNo:5,printedPage:7,questions:[{number:'续前页（作文）',prompt:'作文续页正文',
      studentAnswer:'作文正文'.repeat(40)}]}]};
  assert.deepEqual(alignTimedEssayRecognition(report,rubric),
    {sequenceNo:5,questionIndex:0,questionNumber:'五'});
  const rows=[{sequenceNo:4,questionIndex:0,questionNumber:'三-5',maxScore:2,awardedScore:2,
    studentAnswer:'作答',needsReview:false},
    {sequenceNo:4,questionIndex:1,questionNumber:'阅读材料《文章》',maxScore:0,awardedScore:0,
      studentAnswer:'无作答',needsReview:true},
    {sequenceNo:5,questionIndex:0,questionNumber:'五',maxScore:30,awardedScore:20,
      studentAnswer:'作文正文'.repeat(40),needsReview:false,isComposition:true}];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.equal(rows[1].needsReview,false);
  const missing=scoreMissingPrintedPages(rows,rubric,'试卷',report.pages,[5,6]);
  assert.deepEqual(missing.issues,[]);
  assert.deepEqual(missing.rows.map(item=>item.questionNumber),
    ['四-1','四-2','四-3','四-4-(1)','四-4-(2)']);
  assert.ok(missing.rows.every(item=>item.awardedScore===0));
});

test('作文续页带第四题别名时依据唯一作文和长正文对齐',()=>{
  const rubric={documents:[{questions:[{number:'五',maxScore:30,isComposition:true}]}]};
  const report={pages:[{sequenceNo:5,questions:[{
    number:'续前页-第四题（习作）',prompt:'命题作文，填写标题并完成习作',
    studentAnswer:'正文'.repeat(80)}]}]};
  assert.deepEqual(alignTimedEssayRecognition(report,rubric),
    {sequenceNo:5,questionIndex:0,questionNumber:'五'});
  const alternate={pages:[{sequenceNo:5,questions:[{
    number:'续前页（第四大题 作文）',prompt:'命题作文，完成习作',
    studentAnswer:'正文'.repeat(80)}]}]};
  assert.deepEqual(alignTimedEssayRecognition(alternate,rubric),
    {sequenceNo:5,questionIndex:0,questionNumber:'五'});
  const wrongNumber={pages:[{sequenceNo:5,printedPage:7,questions:[{
    number:'四-1',prompt:'续前页第四大题习作，填写作文标题并完成命题作文，本页为作文方格书写区',
    studentAnswer:'正文'.repeat(80)}]}]};
  assert.deepEqual(alignTimedEssayRecognition(wrongNumber,rubric),
    {sequenceNo:5,questionIndex:0,questionNumber:'五'});
  const lastPageAlias={pages:[{sequenceNo:6,questions:[{
    number:'四-4',prompt:'阅读问题',studentAnswer:'简答'}]},
  {sequenceNo:7,questions:[{number:'五（续）',prompt:'标题：作文《家乡故事》续写',
    studentAnswer:'正文'.repeat(80)}]}]};
  assert.deepEqual(alignTimedEssayRecognition(lastPageAlias,rubric),
    {sequenceNo:7,questionIndex:0,questionNumber:'五'});
  const reading={pages:[{sequenceNo:5,questions:[{
    number:'四-1',prompt:'阅读文章，概括主要内容',studentAnswer:'长篇回答'.repeat(60)}]}]};
  assert.equal(alignTimedEssayRecognition(reading,rubric),null);
});

test('本批作文正文别名与章节标题按唯一标准对齐，缺页仍计入总分',()=>{
  const rubric={documents:[{paperTitle:'试卷',normalization:{fullScore:100},questions:[
    {number:'三-5',maxScore:2,normalizedMaxScore:2,category:'阅读类',answer:'答案'},
    {number:'四-1',maxScore:2,normalizedMaxScore:2,category:'阅读类',answer:'答案'},
    {number:'四-2',maxScore:3,normalizedMaxScore:3,category:'阅读类',answer:'答案'},
    {number:'五-1',maxScore:30,normalizedMaxScore:30,isComposition:true,
      category:'表达类',criteria:'作文评分细则'}]}]};
  const report={pages:[{sequenceNo:5,questions:[{number:'作文',
    prompt:'完成习作，题目自拟',studentAnswer:'正文'.repeat(80)}]}]};
  assert.deepEqual(alignTimedEssayRecognition(report,rubric),
    {sequenceNo:5,questionIndex:0,questionNumber:'五-1'});
  assert.equal(report.pages[0].questions[0].number,'五-1');
  const row=(sequenceNo,questionNumber,maxScore,awardedScore,isComposition=false)=>({
    sequenceNo,questionIndex:0,questionNumber,maxScore,awardedScore,isComposition,
    studentAnswer:'正文'.repeat(80),needsReview:false,basis:'符合标准'});
  const scores=[row(4,'三-5',2,2),row(5,'作文',30,24,true)];
  assert.deepEqual(reconcileTimedScoresWithRubric(scores,rubric,'试卷').issues,[]);
  assert.equal(applyTimedRubricWeights(scores,rubric,'试卷').applied,true);
  const missing=scoreMissingPrintedPages(scores,rubric,'试卷',[
    {sequenceNo:4,printedPage:4},{sequenceNo:5,printedPage:7}],[5,6]);
  assert.deepEqual(missing.issues,[]);
  assert.deepEqual(missing.rows.map(item=>item.questionNumber),['四-1','四-2']);
});

test('裸数字分题、活动标题、三空合并评分与作文别名可合成可信百分制',()=>{
  const rubric={documents:[{paperTitle:'试卷',normalization:{fullScore:100},questions:[
    {number:'四-4-(1)',maxScore:2,normalizedMaxScore:2,category:'阅读类',answer:'答案'},
    ...['第一横线','第二横线','第三横线'].map(part=>({number:`四-4-(2)-${part}`,
      maxScore:2,normalizedMaxScore:2,category:'阅读类',answer:'答案'})),
    {number:'五-1',maxScore:30,normalizedMaxScore:30,isComposition:true,
      category:'表达类',criteria:'作文评分细则'}]}]};
  const row=(sequenceNo,questionIndex,questionNumber,maxScore,awardedScore,isComposition=false)=>({
    sequenceNo,questionIndex,questionNumber,maxScore,awardedScore,isComposition,
    studentAnswer:'作答',needsReview:false,basis:'依据原文'});
  const items=[row(4,0,'活动三',0,0,true),row(4,1,'四',0,0),
    row(6,0,'4',0,0,true),row(6,1,'4(1)',2,2),row(6,2,'4(2)',6,4),
    row(7,0,'无',30,26,true)];
  const checked=reconcileTimedScoresWithRubric(items,rubric,'试卷');
  assert.deepEqual(checked.issues,[]);
  assert.ok([0,1,2].every(index=>items[index].maxScore===0&&
    items[index].awardedScore===0&&!items[index].needsReview));
  assert.equal(items[0].isComposition,false);
  assert.equal(applyTimedRubricWeights(items,rubric,'试卷').applied,true);
  assert.equal(items.reduce((sum,item)=>sum+item.maxScore,0),38);
  assert.equal(items.reduce((sum,item)=>sum+item.awardedScore,0),32);
});

test('有长作文正文的末页先对齐唯一作文题，再交给评分模型而不擅自给分',()=>{
  const rubric={documents:[{questions:[{number:'五-1',maxScore:30,isComposition:true}]}]};
  const report={pages:[{sequenceNo:6,questions:[{number:'五',prompt:'作文要求',studentAnswer:''}]},
    {sequenceNo:7,questions:[{number:'五',prompt:'作文正文',studentAnswer:'正文'.repeat(80)}]}]};
  assert.deepEqual(alignTimedEssayRecognition(report,rubric),
    {sequenceNo:7,questionIndex:0,questionNumber:'五-1'});
  assert.equal(report.pages[0].questions[0].number,'五');
  assert.equal(report.pages[1].questions[0].number,'五-1');
});

test('分题合计不符或标题下有实质作答时，保留真实待核而不吞题',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'四-4-(2)-第一横线',maxScore:2,answer:'甲'},
    {number:'四-4-(2)-第二横线',maxScore:2,answer:'乙'},
    {number:'四-4-(2)-第三横线',maxScore:2,answer:'丙'}]}]};
  const items=[{sequenceNo:4,questionIndex:0,questionNumber:'活动三',
    studentAnswer:'这是较长的学生实际作答，不能当作标题直接清零。',
    maxScore:0,awardedScore:0,needsReview:true,isComposition:false},
  {sequenceNo:5,questionIndex:0,questionNumber:'四',studentAnswer:'',
    maxScore:0,awardedScore:0,needsReview:false,isComposition:false},
  {sequenceNo:6,questionIndex:0,questionNumber:'四-4(2)',studentAnswer:'作答',
    maxScore:5,awardedScore:4,needsReview:false,isComposition:false}];
  const checked=reconcileTimedScoresWithRubric(items,rubric,'试卷');
  assert.ok(checked.issues.some(issue=>issue.includes('题 活动三')));
  assert.ok(checked.issues.some(issue=>issue.includes('题 四-4(2)')));
  assert.equal(items[0].needsReview,true);
  assert.equal(items[2].maxScore,5);
});
import {buildTimedPaperAnalysis} from '../src/timed-paper-analysis.js';
import {renderTimedMarkedImage,timedCorrectionBlocks,timedPageFeedbackBlocks,timedPhotoMarkPositions,
  timedPhotoMarkLabel,rotateTimedViewAnchor,
  briefAnalysis} from '../src/timed-marked-image.js';

test('查看批改图旋转时红色标记跟随原图，右侧旁批保持正向',async()=>{
  const source=await sharp({create:{width:400,height:600,channels:3,background:'#ffffff'}}).png().toBuffer();
  const anchor={x:.16,y:.24,w:.12,h:.06,correctAnswer:'示例'};
  assert.deepEqual(rotateTimedViewAnchor(anchor,90),{...anchor,x:.7,y:.16,w:.06,h:.12});
  assert.deepEqual(rotateTimedViewAnchor(anchor,180),{...anchor,x:.72,y:.7});
  assert.deepEqual(rotateTimedViewAnchor(anchor,270),{...anchor,x:.24,y:.72,w:.06,h:.12});
  const rows=[{question_number:'一-1',max_score:2,awarded_score:0,
    reference_answer:'示例',score_basis:'作答错误',answer_anchor:anchor}];
  const output=await renderTimedMarkedImage(source,rows,{viewRotation:90});
  const info=await sharp(output).metadata();
  assert.ok(info.height>=400);
  assert.ok(info.width>600,'批改区域仍在旋转后原图的右侧');
  const {data}=await sharp(output).extract({left:395,top:45,width:100,height:100})
    .removeAlpha().raw().toBuffer({resolveWithObject:true});
  let red=0;for(let i=0;i<data.length;i+=3)if(data[i]>120&&data[i]>data[i+1]*1.4&&data[i]>data[i+2]*1.4)red++;
  assert.ok(red>80,'红叉应落在旋转后的原图锚点附近');
});

test('批改图返回照片区域尺寸供浏览器本地旋转',async()=>{
  const source=await sharp({create:{width:400,height:600,channels:3,background:'#ffffff'}}).png().toBuffer();
  const rows=[{question_number:'一-1',max_score:2,awarded_score:0,
    reference_answer:'示例',score_basis:'作答错误',answer_anchor:{x:.2,y:.3,w:.1,h:.1}}];
  const result=await renderTimedMarkedImage(source,rows,{includeLayout:true});
  const info=await sharp(result.image).metadata();
  assert.equal(result.photoWidth,400);
  assert.equal(result.photoHeight,600);
  assert.equal(info.width,result.photoWidth+660);
  assert.equal(info.height,600);
});
import {canMarkTimedCorrection,normalizeTimedCorrection,timedCorrectionRejectionReason,
  timedCorrectionGapSummary,timedCorrectionScoreConflict} from '../src/timed-answer-corrections.js';

test('材料页占位题用不同说法表达无作答时清零，下一页同号真题保留',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'三-1',maxScore:2,answer:'窃：偷；欲：想要',criteria:'每空1分'}]}]};
  const rows=[{sequenceNo:3,questionIndex:1,questionNumber:'三-1',
    prompt:'阅读材料页，无对应作答小题',studentAnswer:'未填写',
    referenceAnswer:'本题为阅读材料页，无作答小题',maxScore:2,awardedScore:0,
    needsReview:false,isComposition:false},
  {sequenceNo:4,questionIndex:0,questionNumber:'三-1',prompt:'解释加点字',
    studentAnswer:'窃：偷；欲：想要',referenceAnswer:'窃：偷；欲：想要',
    maxScore:2,awardedScore:2,needsReview:false,isComposition:false}];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.deepEqual(rows.map(row=>[row.maxScore,row.awardedScore,row.needsReview]),
    [[0,0,false],[2,2,false]]);
});

test('旧报告只描述文章材料而未写无作答时仍不重复计分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'三-1',maxScore:2,
    answer:'标准答案',criteria:'答对给分'}]}]};
  const rows=[{sequenceNo:3,questionIndex:1,questionNumber:'三-1',
    prompt:'阅读文章及材料一',studentAnswer:'未填写',maxScore:2,awardedScore:0,
    needsReview:false,isComposition:false},
  {sequenceNo:4,questionIndex:0,questionNumber:'三-1',prompt:'解释词语',
    studentAnswer:'已作答',maxScore:2,awardedScore:2,needsReview:false,isComposition:false}];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.deepEqual(rows.map(row=>[row.maxScore,row.awardedScore,row.needsReview]),
    [[0,0,false],[2,2,false]]);
});

test('评分依据明确每词得满分时不再将一分错误折半',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-1',maxScore:2,
    answer:'两个词语',criteria:'每个词语1分。'}]}]};
  const rows=[1,2].map((part,index)=>({sequenceNo:5,questionIndex:index,
    questionNumber:`四-1(${part})`,studentAnswer:'正确解释',
    referenceAnswer:'正确解释',basis:'学生结合语境解释，符合文中含义，得1分。',
    maxScore:2,awardedScore:1,needsReview:false,isComposition:false}));
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.deepEqual(rows.map(row=>[row.maxScore,row.awardedScore]),[[1,1],[1,1]]);
  assert.ok(rows.every(row=>!canMarkTimedCorrection(row)));
});

test('缺页或明确未作答记零时不要求虚构红叉；难辨作答仍需核对位置',()=>{
  const wrong={sequenceNo:5,isComposition:false,maxScore:2,awardedScore:0,
    referenceAnswer:'答案示例',studentAnswer:'错误作答'};
  assert.equal(canMarkTimedCorrection(wrong),true);
  for(const answer of ['', '未作答', '无作答', '未填写！'])
    assert.equal(canMarkTimedCorrection({...wrong,studentAnswer:answer}),false,answer);
  assert.equal(canMarkTimedCorrection({...wrong,studentAnswer:'无法辨认'}),true);
  assert.equal(canMarkTimedCorrection({...wrong,studentAnswer:'无法识别。'}),true);
  assert.equal(canMarkTimedCorrection({...wrong,sequenceNo:0,missingPhoto:true}),false);
});

test('右侧简要分析优先展示作答问题而非评分文件名',()=>{
  const result=briefAnalysis('来源文件《评分细则.pdf》第二题，满分2分。学生使用拼音代字，正确写法为“搬”，扣1分。');
  assert.match(result,/^学生使用拼音代字/);
  const long='学生已经写出正确的观察过程，但用了拼音代替汉字，且结尾缺少对动作变化的具体描写，应写出可确认的汉字并补全变化过程，依据评分细则扣一分。';
  assert.equal(briefAnalysis(long),long);
});

test('旁批装不下时右侧加宽一半且保留全部文字',async()=>{
  const original=await sharp({create:{width:600,height:600,channels:3,background:'#ffffff'}}).png().toBuffer();
  const rows=Array.from({length:6},(_,index)=>({question_number:String(index+1),
    student_answer:'错',reference_answer:'正确答案'.repeat(18),
    score_basis:'学生作答缺少关键内容，应按题目要求补全答案。'.repeat(5),
    max_score:2,awarded_score:0,is_composition:false,needs_review:false}));
  const rendered=await renderTimedMarkedImage(original,rows);
  const meta=await sharp(rendered).metadata();
  assert.equal(meta.width,600+990);
  assert.ok(meta.height>600);
  assert.equal(timedPageFeedbackBlocks(rows).length,6);
});

test('通用评分标准保留来源、明确分值和缺口，拒绝伪造来源',()=>{
  const source=[{fileName:'评分细则.pdf'}];
  const document={sourceFile:'评分细则.pdf',paperTitle:'四年级语文',totalScore:null,
    questions:[{number:'一-1',answer:'春天',analysis:'语境判断',criteria:'答对得 2 分',maxScore:2},
      {number:'二',answer:'',analysis:'',criteria:'',maxScore:null}],unresolved:['第二题没有明确分值']};
  const result=normalizeTimedRubric({version:1,documents:[document],issues:[]},source);
  assert.equal(result.documents[0].questions[1].maxScore,null);
  assert.equal(result.documents[0].questions[0].maxScore,2);
  assert.throws(()=>normalizeTimedRubric({version:1,documents:[{...document,sourceFile:'其他文件'}],issues:[]},source),/来源/);
  const scored=[{questionNumber:'一-1',maxScore:3,awardedScore:3,needsReview:false}];
  const checked=reconcileTimedScoresWithRubric(scored,result,'四年级语文');
  assert.equal(checked.items[0].maxScore,2);
  assert.equal(checked.items[0].awardedScore,null);
  assert.equal(checked.items[0].needsReview,true);
});

test('Agent 已合理补足百分制时，旧文字缺分警告转为记录但真实缺口仍阻断',()=>{
  const base={sourceFile:'标准.pdf',paperTitle:'试卷',totalScore:100,sections:[],questions:[
    {number:'一-1',answer:'甲',criteria:'原文 70 分',maxScore:70,category:'语言基础类'},
    {number:'五',answer:'按年级作文标准',criteria:'推定分值 30 分',maxScore:30,
      isComposition:true,category:'表达类'}],unresolved:[
      '第二大题未在原文明确标注该大题总分，无法纳入sections',
      '第五大题作文原文未提供明确的评分细则，criteria为空']};
  const source=[{fileName:'标准.pdf',text:'试卷原文'}];
  const resolved=normalizeTimedRubric({version:1,documents:[base],issues:[]},source).documents[0];
  assert.deepEqual(resolved.unresolved,[]);
  assert.equal(resolved.resolvedWarnings.length,2);
  assert.equal(resolved.normalization.fullScore,100);
  const blocked=normalizeTimedRubric({version:1,documents:[{...base,
    unresolved:[...base.unresolved,'第三大题图表无法辨认'] }],issues:[]},source).documents[0];
  assert.equal(blocked.unresolved.length,1);
  assert.equal(blocked.normalization,null);
});

test('同一份试卷的题号写法、章节标题和作文续页按明确分值核对',()=>{
  const rubric={documents:[{paperTitle:'期中限时作业',questions:[
    {number:'一1',maxScore:2,answer:'答案',criteria:'答对得分'},
    {number:'三1',maxScore:2,answer:'答案',criteria:'答对得分'},
    {number:'四1',maxScore:2,answer:'答案',criteria:'两小题各一分'},
    {number:'五',maxScore:30,answer:'',criteria:'按作文细则评分'}]}]};
  const item=(number,max,answer='作答')=>({questionNumber:number,maxScore:max,awardedScore:max,
    studentAnswer:answer,needsReview:false,isComposition:false,basis:'原给分依据'});
  const scores=[item('一、随文练习1',2),item('三、材料题',null,'章节标题'),item('三1',2),
    item('四1(1)',1),item('四1(2)',1),{...item('五',30,'作文题目'),isComposition:true},
    {...item('五（作文）',30,'这是正文'.repeat(30)),isComposition:true}];
  const result=reconcileTimedScoresWithRubric(scores,rubric,'期中限时作业');
  assert.deepEqual(result.issues,[]);
  assert.equal(scores[1].maxScore,0);
  assert.equal(scores[1].awardedScore,0);
  assert.equal(scores[5].maxScore,0);
  assert.equal(scores[6].maxScore,30);
  assert.equal(scores.reduce((sum,row)=>sum+row.maxScore,0),36);
});

test('中文和数字分区题号的四种标点形式都能对应唯一标准题目',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一4',maxScore:2,answer:'甲'},
    {number:'一4(1)',maxScore:1,answer:'乙'},
    {number:'一2',maxScore:3,answer:'丙'},
    {number:'二2',maxScore:4,answer:'丁'}]}]};
  const names=['一、4.','一、4.(1)','1.2.','2、2.'];
  const scores=names.map((questionNumber,index)=>({sequenceNo:index+1,questionIndex:0,questionNumber,
    maxScore:[2,1,3,4][index],awardedScore:[2,1,3,4][index],needsReview:false}));
  const result=reconcileTimedScoresWithRubric(scores,rubric,'试卷');
  assert.deepEqual(result.issues,[]);
  assert.ok(scores.every(row=>!row.needsReview));
});

test('活动标题不计分，合并的小题父题明确列出应拆的分项',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一-1',maxScore:2,answer:'第一空'},
    {number:'一-2',maxScore:8,answer:'第二空'},
    {number:'一-3',maxScore:4,answer:'第三空'},
    {number:'一-4',maxScore:2,answer:'第四空'},
    {number:'二-6-(1)',maxScore:2,answer:'甲'},
    {number:'二-6-(2)',maxScore:2,answer:'乙'},
    {number:'二-6-(3)',maxScore:2,answer:'丙'},
    {number:'三-1',maxScore:2,answer:'丁'},
    {number:'四-1',maxScore:2,answer:'戊'},
    {number:'四-4-(1)',maxScore:2,answer:'己'},
    {number:'四-4-(2)',maxScore:6,answer:'庚'},
    {number:'五',maxScore:30,criteria:'作文评分'}]}]};
  const row=(sequenceNo,questionIndex,questionNumber,maxScore,awardedScore,isComposition=false)=>({
    sequenceNo,questionIndex,questionNumber,maxScore,awardedScore,isComposition,
    studentAnswer:'作答',needsReview:false});
  const items=[row(1,0,'一',16,16),row(2,0,'二-6',6,6),row(3,0,'三（活动二）',null,null),
    row(4,0,'三-1',2,2),row(4,1,'四（活动三）',null,null),
    row(5,0,'四-1',2,2),row(6,0,'四-4',6,6),
    row(6,1,'五（活动四）',null,null,true),
    {...row(7,0,'五（作文）',30,27,true),studentAnswer:'正文'.repeat(30)}];
  const result=reconcileTimedScoresWithRubric(items,rubric,'试卷');
  assert.equal(result.issues.length,3);
  assert.ok(result.issues.some(issue=>issue.includes('题 一 疑似合并识别')&&issue.includes('一-1')&&issue.includes('一-4')));
  assert.ok(result.issues.some(issue=>issue.includes('二-6')&&issue.includes('二-6-(1)')&&issue.includes('二-6-(3)')));
  assert.ok(result.issues.some(issue=>issue.includes('四-4')&&issue.includes('四-4-(1)')&&issue.includes('四-4-(2)')));
  assert.ok([2,4,7].every(index=>items[index].maxScore===0&&items[index].awardedScore===0&&
    items[index].needsReview===false));
  assert.ok(items[0].needsReview&&items[1].needsReview&&items[6].needsReview);
  assert.equal(items[0].awardedScore,16);
  assert.equal(items[1].awardedScore,6);
  assert.equal(items[6].awardedScore,6);
});

test('模型明确标为章节标题且分项已列齐时，标题和父题不重复计分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'二-6-(1)',maxScore:2,answer:'甲'},
    {number:'二-6-(2)',maxScore:2,answer:'乙'},
    {number:'二-6-(3)',maxScore:2,answer:'丙'},
    {number:'四-4-(1)',maxScore:2,answer:'丁'},
    {number:'四-4-(2)',maxScore:6,answer:'戊'}]}]};
  const row=(sequenceNo,questionIndex,questionNumber,maxScore,awardedScore)=>({
    sequenceNo,questionIndex,questionNumber,maxScore,awardedScore,
    studentAnswer:'作答',needsReview:maxScore===null,isComposition:false});
  const items=[row(2,0,'二-6',null,null),row(2,1,'二-6(1)',2,2),
    row(2,2,'二-6(2)',2,2),row(2,3,'二-6(3)',2,2),
    row(4,0,'章节标题-活动三',null,null),row(6,0,'四-4(1)',2,2),
    row(6,1,'四-4(2)',6,6)];
  const result=reconcileTimedScoresWithRubric(items,rubric,'试卷');
  assert.deepEqual(result.issues,[]);
  assert.ok([0,4].every(index=>items[index].maxScore===0&&items[index].awardedScore===0&&
    items[index].needsReview===false));
  assert.equal(items.reduce((sum,item)=>sum+item.maxScore,0),14);
});

test('大题上下文中的裸数字父题有已评分分项时不误报评分标准缺题',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'四-4-(1)',maxScore:2,answer:'甲'},
    {number:'四-4-(2)',maxScore:6,answer:'乙'}]}]};
  const heading={sequenceNo:4,questionIndex:0,questionNumber:'四',studentAnswer:'',
    maxScore:0,awardedScore:0,needsReview:false,isComposition:false};
  const parent={sequenceNo:6,questionIndex:0,questionNumber:'4',studentAnswer:'未填写',
    referenceAnswer:'本题为问题清单题干，无独立参考答案。',
    maxScore:0,awardedScore:0,needsReview:true,isComposition:false};
  const child=(questionIndex,number,maxScore)=>({sequenceNo:6,questionIndex,
    questionNumber:number,studentAnswer:'作答',maxScore,awardedScore:maxScore,
    needsReview:false,isComposition:false});
  const rows=[heading,parent,child(1,'4(1)',2),child(2,'4(2)',6)];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.deepEqual([parent.maxScore,parent.awardedScore,parent.needsReview],[0,0,false]);

  const missingChild=[structuredClone(heading),structuredClone(parent),child(1,'4(1)',2)];
  assert.ok(reconcileTimedScoresWithRubric(missingChild,rubric,'试卷').issues.some(issue=>
    issue.includes('题 4 在通用评分标准中没有对应题目')));
});

test('已分别批改的小题不再与整题摘要重复计分，作文正文和标题正确归属',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'二、6(1)',maxScore:2,answer:'甲'},
    {number:'二、6(2)',maxScore:2,answer:'乙'},
    {number:'二、6(3)',maxScore:2,answer:'丙'},
    {number:'五',maxScore:30,answer:'作文要求',isComposition:true,category:'表达类'}]}]};
  const row=(sequenceNo,questionIndex,questionNumber,maxScore,awardedScore,isComposition=false)=>({
    sequenceNo,questionIndex,questionNumber,maxScore,awardedScore,isComposition,
    studentAnswer:'作答',needsReview:false});
  const items=[row(1,0,'二',0,0),row(2,0,'6',6,5),row(2,1,'6(1)',2,2),
    row(2,2,'6(2)',2,2),row(2,3,'6(3)',2,1),row(7,0,'标题',0,0),
    row(7,1,'作文正文',30,25,true)];
  const result=reconcileTimedScoresWithRubric(items,rubric,'试卷');
  assert.deepEqual(result.issues,[]);
  assert.equal(items[1].maxScore,0);
  assert.equal(items[1].awardedScore,0);
  assert.equal(items[5].needsReview,false);
  assert.equal(items[6].needsReview,false);
  assert.equal(items.reduce((sum,row)=>sum+row.maxScore,0),36);
});

test('原图上的活动标题单独返回为章节标题时不计分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'一-1',maxScore:2,answer:'甲'}]}]};
  const rows=[{sequenceNo:1,questionIndex:0,questionNumber:'章节标题',studentAnswer:'',
    maxScore:null,awardedScore:null,needsReview:true},
    {sequenceNo:1,questionIndex:1,questionNumber:'一-1',studentAnswer:'甲',
      maxScore:2,awardedScore:2,needsReview:false}];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.deepEqual([rows[0].maxScore,rows[0].awardedScore,rows[0].needsReview],[0,0,false]);
});

test('章节标题识别为“无”时清零并清除待核，真实作答不能被吞掉',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'一-1',maxScore:2,
    normalizedMaxScore:2,category:'语言基础类',answer:'甲'}],normalization:{fullScore:100}}]};
  for(const maxScore of [null,0]){
    const rows=[{sequenceNo:1,questionIndex:0,questionNumber:'章节标题',
      studentAnswer:'无',maxScore,awardedScore:maxScore===0?0:null,
      needsReview:true,isComposition:false},
    {sequenceNo:1,questionIndex:1,questionNumber:'一-1',studentAnswer:'甲',
      maxScore:2,awardedScore:2,needsReview:false,isComposition:false}];
    assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
    assert.deepEqual([rows[0].maxScore,rows[0].awardedScore,rows[0].needsReview],
      [0,0,false]);
    assert.equal(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues.length,0);
  }
  const substantive=[{sequenceNo:1,questionIndex:0,questionNumber:'章节标题',
    studentAnswer:'这是学生写出的完整实质回答',maxScore:null,awardedScore:null,
    needsReview:true,isComposition:false}];
  assert.ok(reconcileTimedScoresWithRubric(substantive,rubric,'试卷').issues.length>0);
  assert.equal(substantive[0].needsReview,true);
});

test('空白活动标题不匹配评分标准，仍按非计分标题清零',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一-1',maxScore:2,answer:'甲'},{number:'三-1',maxScore:2,answer:'乙'}]}]};
  const rows=['活动一','三（活动二）','活动三：阅读材料'].map((questionNumber,index)=>({
    sequenceNo:index+1,questionIndex:0,questionNumber,studentAnswer:'',
    maxScore:null,awardedScore:null,needsReview:true,isComposition:false}));
  rows.push({sequenceNo:3,questionIndex:1,questionNumber:'三-1',studentAnswer:'乙',
    maxScore:2,awardedScore:2,needsReview:false,isComposition:false});
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.ok(rows.slice(0,3).every(row=>row.maxScore===0&&row.awardedScore===0&&!row.needsReview));
});

test('父题明示每个词语一分时，两个分项各按一分并保留有疑问分项待核',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-1',maxScore:2,
    normalizedMaxScore:2,category:'阅读类',answer:'词语解释',
    criteria:'每个词语解释正确并贴合语境得 1 分。'}],normalization:{fullScore:100}}]};
  const rows=[{sequenceNo:5,questionIndex:0,questionNumber:'四-1(1)',studentAnswer:'逐渐成形',
    referenceAnswer:'蛛网的雏形已经形成',basis:'学生答“逐渐成形”，符合语境，得1分。',
    maxScore:2,awardedScore:1,needsReview:true,isComposition:false},
  {sequenceNo:5,questionIndex:1,questionNumber:'四-1(2)',studentAnswer:'持续不断',
    referenceAnswer:'源源不断',basis:'学生回答基本正确，但缺少准确描述，给1分。',
    maxScore:2,awardedScore:1,needsReview:true,isComposition:false}];
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
  assert.deepEqual(rows.map(row=>[row.maxScore,row.awardedScore,row.needsReview]),
    [[1,1,false],[1,.5,true]]);
  assert.equal(applyTimedRubricWeights(rows,rubric,'试卷').applied,true);
  assert.deepEqual(rows.map(row=>[row.maxScore,row.awardedScore]),[[1,1],[1,.5]]);
});

test('父题评分细则省略“得”字时仍按每项一分拆分并保持百分制总分',()=>{
  for(const criteria of ['原始分值2分。每个词语1分，能结合上下文解释即可。',
    '原始分值2分。每个词语解释正确并贴合语境得 1 分。']){
    const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-1',maxScore:2,
      normalizedMaxScore:2,category:'阅读类',answer:'两个词语解释',criteria}],
    normalization:{fullScore:100}}]};
    const rows=[1,2].map((part,index)=>({sequenceNo:5,questionIndex:index,
      questionNumber:`四-1(${part})`,studentAnswer:'符合语境的解释',
      referenceAnswer:'符合语境的解释',basis:'学生解释符合语境，给满分。',
      maxScore:2,awardedScore:2,needsReview:false,isComposition:false}));
    assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
    assert.equal(applyTimedRubricWeights(rows,rubric,'试卷').applied,true);
    assert.deepEqual(rows.map(row=>[row.maxScore,row.awardedScore,row.needsReview]),
      [[1,1,false],[1,1,false]]);
  }
});

test('已保存的每词半分旧结果在重算时恢复为每词一分且二次重算不漂移',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-1',maxScore:2,
    normalizedMaxScore:2,category:'阅读类',answer:'两个词语解释',
    criteria:'每个词语解释正确得1分。'}],normalization:{fullScore:100}}]};
  const rows=[1,2].map((part,index)=>({sequenceNo:5,questionIndex:index,
    questionNumber:`四-1(${part})`,studentAnswer:'符合语境的解释',
    referenceAnswer:'符合语境的解释',
    basis:'学生结合语境解释，符合文中含义，得1分；按父题评分细则每项 1 分拆分。',
    maxScore:1,awardedScore:.5,needsReview:false,isComposition:false}));
  for(let pass=0;pass<2;pass++){
    assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'试卷').issues,[]);
    assert.deepEqual(rows.map(row=>[row.maxScore,row.awardedScore,row.needsReview]),
      [[1,1,false],[1,1,false]]);
  }
});

test('父题未给每项分值时不凭平均数猜测分项满分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[{number:'四-1',maxScore:2,
    normalizedMaxScore:2,category:'阅读类',answer:'两个词语解释',criteria:'两个词语共2分。'}],
  normalization:{fullScore:100}}]};
  const rows=[1,2].map((part,index)=>({sequenceNo:5,questionIndex:index,
    questionNumber:`四-1(${part})`,studentAnswer:'作答',referenceAnswer:'答案',
    maxScore:2,awardedScore:2,needsReview:false,isComposition:false}));
  const result=reconcileTimedScoresWithRubric(rows,rubric,'试卷');
  assert.ok(result.issues.some(issue=>issue.includes('分题满分合计 4 分')));
});

test('阅读题号沿用唯一后续分区，作文题目页不重复计三十分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一2',maxScore:8,answer:'其他章节'},
    {number:'二2',maxScore:2,answer:'其他章节'},
    {number:'三2',maxScore:4,answer:'其他章节'},
    {number:'三5',maxScore:2,answer:'甲'},
    {number:'四1',maxScore:2,answer:'乙'},
    {number:'四2',maxScore:3,answer:'丙'},
    {number:'五',maxScore:30,criteria:'按题意评分'}]}]};
  const row=(sequenceNo,questionNumber,maxScore,isComposition=false,studentAnswer='作答')=>({
    sequenceNo,questionIndex:0,questionNumber,maxScore,awardedScore:maxScore,needsReview:false,
    isComposition,studentAnswer});
  const scores=[row(4,'三5',2),row(5,'阅读1(1)',1),row(5,'阅读1(2)',1),row(5,'阅读2',3),
    row(6,'五',30,false,'作文要求，正文在下页'),row(7,'作文',30,true,'正文'.repeat(30))];
  const result=reconcileTimedScoresWithRubric(scores,rubric,'试卷');
  assert.deepEqual(result.issues,[]);
  assert.equal(scores[4].maxScore,0);
  assert.equal(scores[4].awardedScore,0);
  assert.equal(scores.reduce((sum,row)=>sum+row.maxScore,0),37);
});

test('带材料名的题号与作文作答可对应，分题合计冲突仍须待核',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一1',maxScore:2,answer:'甲'},
    {number:'四1',maxScore:2,answer:'乙'},
    {number:'五',maxScore:30,criteria:'按题意评分'}]}]};
  const row=(sequenceNo,questionNumber,maxScore,isComposition=false,studentAnswer='作答')=>({
    sequenceNo,questionIndex:0,questionNumber,maxScore,awardedScore:maxScore,needsReview:false,
    isComposition,studentAnswer});
  const scores=[row(1,'一、随笔片段-1',2),row(5,'四、《蛛网的建筑》-1(1)',2),
    row(5,'四、《蛛网的建筑》-1(2)',2),row(6,'五、作文题',0),
    row(7,'五、作文作答',30,true,'正文'.repeat(25))];
  const result=reconcileTimedScoresWithRubric(scores,rubric,'试卷');
  assert.ok(result.issues.some(issue=>issue.includes('四、《蛛网的建筑》-1')&&issue.includes('4 分')&&issue.includes('2 分')));
  assert.equal(scores[0].needsReview,false);
  assert.equal(scores[3].maxScore,0);
  assert.equal(scores[3].needsReview,false);
  assert.equal(scores[4].needsReview,false);
});

test('分值缺失或同一题重复识别时保持待核，不拼凑总分',()=>{
  const rubric={documents:[{paperTitle:'',questions:[{number:'四3',maxScore:null,answer:'',criteria:''},
    {number:'二1',maxScore:2,answer:'答案',criteria:'答对得分'}]}]};
  const items=[{questionNumber:'四3',maxScore:null,awardedScore:null,needsReview:true},
    {questionNumber:'二1',maxScore:2,awardedScore:2,needsReview:false},
    {questionNumber:'二1',maxScore:2,awardedScore:2,needsReview:false}];
  const result=reconcileTimedScoresWithRubric(items,rubric,'试卷');
  assert.ok(result.issues.some(issue=>issue.includes('题 四3')&&issue.includes('没有明确分值')));
  assert.ok(result.issues.some(issue=>issue.includes('重复')));
  assert.equal(items[1].needsReview,true);
  assert.equal(items[2].needsReview,true);
});

test('阅读材料标题不单独评分；缺第 5、6 页时只给标准中夹在相邻页之间的题计零分',()=>{
  const rubric={documents:[{paperTitle:'期中限时作业',questions:[
    {number:'三1',maxScore:2,answer:'甲'},
    {number:'三2',maxScore:4,answer:'乙'},
    {number:'四1',maxScore:2,answer:'丙'},
    {number:'四2',maxScore:3,answer:'丁'},
    {number:'四3',maxScore:2,answer:'戊'},
    {number:'四4(1)',maxScore:2,answer:'己'},
    {number:'四4(2)',maxScore:6,answer:'庚'},
    {number:'五',maxScore:30,answer:'作文'}]}]};
  const row=(sequenceNo,questionNumber,maxScore,isComposition=false)=>({sequenceNo,questionIndex:0,
    questionNumber,maxScore,awardedScore:maxScore,studentAnswer:'作答'.repeat(20),needsReview:false,isComposition});
  const items=[row(3,'三（材料一、材料二）',null),row(4,'三-1',2),row(4,'三-2',4),
    row(4,'四（阅读材料）',null),row(5,'作文',30,true)];
  const reconciled=reconcileTimedScoresWithRubric(items,rubric,'期中限时作业');
  assert.deepEqual(reconciled.issues,[]);
  assert.equal(items[0].maxScore,0);
  assert.equal(items[3].maxScore,0);
  const pages=[{sequenceNo:3,printedPage:3},{sequenceNo:4,printedPage:4},
    {sequenceNo:5,printedPage:7}];
  const missing=scoreMissingPrintedPages(items,rubric,'期中限时作业',pages,[5,6]);
  assert.equal(missing.complete,true);
  assert.deepEqual(missing.rows.map(item=>item.questionNumber),['四1','四2','四3','四4(1)','四4(2)']);
  assert.equal(missing.rows.reduce((sum,item)=>sum+item.maxScore,0),15);
  assert.ok(missing.rows.every(item=>item.awardedScore===0&&item.missingPhoto));
  assert.ok(missing.rows.every(item=>!canMarkTimedCorrection(item)));
});

test('第四大题题干不作为独立计分题，也不阻断总分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'三5',maxScore:2,answer:'甲'},{number:'四1',maxScore:2,answer:'乙'},
    {number:'四2',maxScore:3,answer:'丙'}]}]};
  const items=[{sequenceNo:4,questionIndex:0,questionNumber:'三-5',maxScore:2,
    awardedScore:2,studentAnswer:'甲',needsReview:false},
  {sequenceNo:4,questionIndex:1,questionNumber:'四-题干',maxScore:null,
    awardedScore:null,studentAnswer:'阅读材料与题目说明',needsReview:true},
  {sequenceNo:5,questionIndex:0,questionNumber:'四-1',maxScore:2,
    awardedScore:2,studentAnswer:'乙',needsReview:false}];
  const checked=reconcileTimedScoresWithRubric(items,rubric,'试卷');
  assert.deepEqual(checked.issues,[]);
  assert.equal(items[1].maxScore,0);
  assert.equal(items[1].awardedScore,0);
  assert.equal(items[1].needsReview,false);
});

test('大题内两道小题被合并识别时明确列出待拆题号，不按总分相等推断各题答案',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一1',maxScore:2,answer:'甲'},{number:'一2',maxScore:8,answer:'乙'}]}]};
  const item={sequenceNo:1,questionIndex:0,questionNumber:'一、随文拼音字词',
    maxScore:10,awardedScore:10,studentAnswer:'合并识别结果',needsReview:false};
  const checked=reconcileTimedScoresWithRubric([item],rubric,'试卷');
  assert.equal(item.needsReview,true);
  assert.match(checked.issues[0],/一1、一2/);
  assert.equal(item.maxScore,10);
  assert.equal(item.awardedScore,10);
});

test('缺页题目没有明确分值或相邻页题号不可信时保留缺口',()=>{
  const rubric={documents:[{paperTitle:'',questions:[{number:'一1',maxScore:2},
    {number:'二1',maxScore:null},{number:'三1',maxScore:3}]}]};
  const items=[{sequenceNo:1,questionIndex:0,questionNumber:'一1',maxScore:2},
    {sequenceNo:3,questionIndex:0,questionNumber:'三1',maxScore:3}];
  const pages=[{sequenceNo:1,printedPage:1},{sequenceNo:3,printedPage:3}];
  const result=scoreMissingPrintedPages(items,rubric,'试卷',pages,[2]);
  assert.equal(result.complete,false);
  assert.equal(result.rows.length,0);
  assert.ok(result.issues.some(issue=>issue.includes('二1')&&issue.includes('没有明确分值')));
});

test('末页只有作文书写区且作文已按未作答计零分时，不重复制造缺页评分缺口',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'一1',maxScore:70},{number:'五-1',maxScore:30,isComposition:true}]}]};
  const first={sequenceNo:1,questionIndex:0,questionNumber:'一1',maxScore:70,
    awardedScore:60,studentAnswer:'作答'};
  const essay={sequenceNo:6,questionIndex:0,questionNumber:'五-1',maxScore:30,
    awardedScore:0,studentAnswer:'未填写',isComposition:true};
  const pages=[{sequenceNo:1,printedPage:1},{sequenceNo:6,printedPage:6}];
  const missing=scoreMissingPrintedPages([first,essay],rubric,'试卷',pages,[7]);
  assert.equal(missing.complete,true);
  assert.deepEqual(missing.rows,[]);
  essay.studentAnswer='本页仅显示作文题目，无可见学生作答内容';
  assert.equal(scoreMissingPrintedPages([first,essay],rubric,'试卷',pages,[7]).complete,true);
  essay.studentAnswer='无完整可见作答，题目仅在前页出现';
  assert.equal(scoreMissingPrintedPages([first,essay],rubric,'试卷',pages,[7]).complete,true);
  essay.studentAnswer='未填写';
  essay.awardedScore=10;
  assert.match(scoreMissingPrintedPages([first,essay],rubric,'试卷',pages,[7]).issues[0],/未找到/);
  essay.awardedScore=0;essay.studentAnswer='有作文正文';
  assert.match(scoreMissingPrintedPages([first,essay],rubric,'试卷',pages,[7]).issues[0],/未找到/);
});

test('续前页大题材料有圈画但全部计分小题在后页时，不把材料标题当成新题',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[1,2,3,4,5].map(number=>({
    number:`三-${number}`,maxScore:2}))}]};
  const material={number:'续前页三、',prompt:'活动二：看神话变现实。请阅读材料一和材料二并完成后页练习。'.repeat(4),
    studentAnswer:'学生在材料中画线标注，未填写独立答案'};
  const report={paperTitle:'试卷',pages:[{sequenceNo:3,questions:[material]},
    {sequenceNo:4,questions:[1,2,3,4,5].map(number=>({number:`三-${number}`,
      prompt:'回答本题',studentAnswer:'已作答'}))}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(report,rubric),
    [{sequenceNo:3,questionNumber:'续前页三、'}]);
  assert.deepEqual(report.pages[0].questions,[]);
  const incomplete={paperTitle:'试卷',pages:[{sequenceNo:3,questions:[{...material}]},
    {sequenceNo:4,questions:[1,2,3,4].map(number=>({number:`三-${number}`,
      prompt:'回答本题',studentAnswer:'已作答'}))}]};
  assert.deepEqual(removeTimedPrintedMaterialRows(incomplete,rubric),[]);
  assert.equal(incomplete.pages[0].questions.length,1);
});

test('唯一作文题已识别为未填写但模型漏给分时，确定性计零并避免重复缺页',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'五',maxScore:30,answer:'按作文要求评分',criteria:'未写得零分',isComposition:true}]}]};
  const essay={sequenceNo:6,questionIndex:0,questionNumber:'五',maxScore:30,
    awardedScore:null,studentAnswer:'未填写',isComposition:true,needsReview:true};
  const reconciled=reconcileTimedScoresWithRubric([essay],rubric,'试卷');
  assert.deepEqual(reconciled.issues,[]);
  assert.equal(essay.awardedScore,0);
  assert.equal(essay.needsReview,false);
  const missing=scoreMissingPrintedPages([essay],rubric,'试卷',
    [{sequenceNo:6,printedPage:6}],[7]);
  assert.deepEqual(missing.issues,[]);
  assert.deepEqual(missing.rows,[]);
});

test('缺作文页前只有标准父题的两个分项时，能用分题定位边界并补作文零分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'四-4',maxScore:8,answer:'按两个分项给分',criteria:'第一项 2 分，第二项 6 分'},
    {number:'五',maxScore:30,answer:'作文',criteria:'缺页计零',isComposition:true}]}]};
  const rows=[{sequenceNo:6,questionIndex:0,questionNumber:'四-4(1)',
    maxScore:2,awardedScore:2,studentAnswer:'作答'},
  {sequenceNo:6,questionIndex:1,questionNumber:'四-4(2)',
    maxScore:6,awardedScore:4,studentAnswer:'作答'}];
  const result=scoreMissingPrintedPages(rows,rubric,'试卷',
    [{sequenceNo:6,printedPage:6}],[7]);
  assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.rows.map(row=>[row.questionNumber,row.maxScore,row.awardedScore]),
    [['五',30,0]]);
});

test('无分值无作答的阅读材料段落不计题，真实阅读题仍须计分',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'四1',maxScore:2,answer:'根据文章作答'}]}]};
  const material={sequenceNo:5,questionIndex:0,questionNumber:'阅读材料段落',
    prompt:'蛛网的建筑正文',studentAnswer:'',maxScore:0,awardedScore:0,
    referenceAnswer:'',needsReview:true};
  const scored={sequenceNo:6,questionIndex:0,questionNumber:'四-1',
    prompt:'结合文章作答',studentAnswer:'学生作答',maxScore:2,awardedScore:1,
    referenceAnswer:'根据文章作答',needsReview:false};
  const result=reconcileTimedScoresWithRubric([material,scored],rubric,'试卷');
  assert.deepEqual(result.issues,[]);
  assert.equal(material.needsReview,false);
  const actual={...material,questionNumber:'四-2',maxScore:2,awardedScore:0,
    studentAnswer:'未填写'};
  const unresolved=reconcileTimedScoresWithRubric([actual,scored],rubric,'试卷');
  assert.ok(unresolved.issues.some(issue=>issue.includes('四-2')&&issue.includes('没有对应题目')));
});

test('跨页阅读文本占位不计题，若存在真实作答与分值则保留待核',()=>{
  const rubric={documents:[{paperTitle:'试卷',questions:[
    {number:'三1',maxScore:2,answer:'答案',criteria:'答对得分'}]}]};
  const material={sequenceNo:4,questionIndex:1,questionNumber:'续前页-阅读文本',
    prompt:'阅读材料正文',studentAnswer:'未填写',maxScore:null,awardedScore:null,
    needsReview:true};
  const scored={sequenceNo:4,questionIndex:0,questionNumber:'三-1',
    prompt:'解释下列词语',studentAnswer:'有作答',maxScore:2,awardedScore:1,
    needsReview:false};
  const result=reconcileTimedScoresWithRubric([scored,material],rubric,'试卷');
  assert.deepEqual(result.issues,[]);
  assert.equal(material.maxScore,0);
  assert.equal(material.needsReview,false);
  const answer={...material,maxScore:2,awardedScore:0,studentAnswer:'另有作答'};
  const unresolved=reconcileTimedScoresWithRubric([scored,answer],rubric,'试卷');
  assert.ok(unresolved.issues.some(issue=>issue.includes('续前页-阅读文本')));
});

test('评分标准缺题与冲突分值均报具体小题和数值',()=>{
  const items=[{sequenceNo:1,questionIndex:0,questionNumber:'二-1',maxScore:2,awardedScore:1},
    {sequenceNo:1,questionIndex:1,questionNumber:'二-2',maxScore:2,awardedScore:1}];
  const rubric={documents:[{paperTitle:'',questions:[{number:'二1',maxScore:2},
    {number:'二1',maxScore:3}]}]};
  const result=reconcileTimedScoresWithRubric(items,rubric,'试卷');
  assert.ok(result.issues.some(issue=>issue.includes('二-1')&&issue.includes('2、3 分')));
  assert.ok(result.issues.some(issue=>issue.includes('二-2')&&issue.includes('没有对应题目')));
});

test('逐页题号省略大题前缀时，只沿用已识别章节，分题合计相符才对应',()=>{
  const rubric={documents:[{paperTitle:'',questions:[
    {number:'二2',maxScore:2,answer:'答案',criteria:'答对给分'},
    {number:'二3',maxScore:2,answer:'答案',criteria:'答对给分'},
    {number:'三1',maxScore:2,answer:'答案',criteria:'答对给分'},
    {number:'四1',maxScore:2,answer:'答案',criteria:'每小题一分'},
    {number:'四4(2)',maxScore:6,answer:'答案',criteria:'三处各两分'}]}]};
  const item=(sequenceNo,questionIndex,questionNumber,maxScore,studentAnswer='作答')=>({
    sequenceNo,questionIndex,questionNumber,maxScore,awardedScore:maxScore,
    studentAnswer,needsReview:false,isComposition:false,basis:'原给分依据'});
  const items=[item(1,0,'二、1',2),item(2,0,'2',2),item(2,1,'3',2),
    item(3,0,'三',null,''),item(4,0,'1',2),item(4,1,'四',null,''),
    item(5,0,'1(1)',1),item(5,1,'1(2)',1),
    item(6,0,'4(2)第一处对话',2),item(6,1,'4(2)第二处对话',2),
    item(6,2,'4(2)第三处对话',2)];
  const result=reconcileTimedScoresWithRubric(items,rubric,'试卷');
  assert.equal(items[1].needsReview,false);
  assert.equal(items[2].needsReview,false);
  assert.equal(items[3].maxScore,0);
  assert.equal(items[4].needsReview,false);
  assert.equal(items[5].maxScore,0);
  assert.ok(items.slice(6).every(row=>row.needsReview===false));
  assert.ok(result.issues.some(issue=>issue.includes('二、1')));
});

test('评分标准含分区总分和原文证据时，只补出唯一缺失的题目分值',()=>{
  const text='活动三：观察与表达共 15 分\n四 、请完成下列问题。';
  const doc={sourceFile:'评分细则.pdf',paperTitle:'试卷',totalScore:null,sections:[
    {number:'四',totalScore:15,evidence:'活动三：观察与表达共 15 分\n四'}],
  questions:[{number:'四1',answer:'A',analysis:'',criteria:'',maxScore:2},
    {number:'四2',answer:'B',analysis:'',criteria:'',maxScore:3},
    {number:'四3',answer:'C',analysis:'',criteria:'',maxScore:null},
    {number:'四4(1)',answer:'D',analysis:'',criteria:'',maxScore:2},
    {number:'四4(2)',answer:'E',analysis:'',criteria:'',maxScore:6}],
  unresolved:['四3未明确给出分值','四2的图示内容缺失']};
  const normalized=normalizeTimedRubric({version:1,documents:[doc],issues:[]},[{fileName:'评分细则.pdf',text}]);
  assert.equal(normalized.documents[0].questions[2].maxScore,2);
  assert.equal(normalized.documents[0].derivedScores[0].number,'四3');
  assert.deepEqual(normalized.documents[0].unresolved,['四2的图示内容缺失']);
  const rejected=normalizeTimedRubric({version:1,documents:[{...doc,sections:[
    {number:'四',totalScore:15,evidence:'不存在的原文片段'}]}],issues:[]},[{fileName:'评分细则.pdf',text}]);
  assert.equal(rejected.documents[0].questions[2].maxScore,null);
  assert.ok(rejected.documents[0].unresolved.some(issue=>issue.includes('证据不足')));
});

test('批改图保留原图，逐题显示勾叉半对并在右侧写答案和分析',async()=>{
  const image=await sharp({create:{width:900,height:700,channels:3,background:'#f4f1e9'}}).png().toBuffer();
  const score={question_number:'一-1',student_answer:'夏天',reference_answer:'春天',score_basis:'季节描述与原文不符',
    max_score:2,awarded_score:0,is_composition:false,needs_review:false,
    answer_anchor:{x:.2,y:.3,w:.1,h:.08}};
  const output=await renderTimedMarkedImage(image,[score]);
  const info=await sharp(output).metadata();assert.ok(info.width>900);
  const {data,info:raw}=await sharp(output).removeAlpha().raw().toBuffer({resolveWithObject:true});
  let red=0;for(let y=185;y<260;y++)for(let x=175;x<280;x++){const i=(y*raw.width+x)*3;if(data[i]>120&&data[i]>data[i+1]*1.4&&data[i]>data[i+2]*1.4)red++;}
  assert.ok(red>20);
  const untouched=await renderTimedMarkedImage(image,[{...score,awarded_score:2}]);
  assert.notDeepEqual(output,untouched);
  const blocks=timedCorrectionBlocks([score]);
  assert.equal(blocks.length,1);
  assert.equal(blocks[0].answer,'春天');
  assert.ok(!Object.hasOwn(blocks[0],'analysis'));
  assert.deepEqual(timedPageFeedbackBlocks([score,{...score,question_number:'一-2',awarded_score:1},
    {...score,question_number:'一-3',awarded_score:2}]).map(block=>block.status),
    ['wrong','partial','correct']);
  assert.equal(timedPageFeedbackBlocks([score])[0].analysis,'季节描述与原文不符');
});

test('满分题的勾画在原照片像素内，右侧不生成空旁批或左侧标记栏',async()=>{
  const image=await sharp({create:{width:700,height:500,channels:3,background:'#ffffff'}}).png().toBuffer();
  const row={question_number:'一-1',student_answer:'正确',reference_answer:'正确',score_basis:'完全正确',
    max_score:2,awarded_score:2,is_composition:false,needs_review:false};
  const unlocated=await renderTimedMarkedImage(image,[row]);
  assert.deepEqual(await sharp(unlocated).removeAlpha().raw().toBuffer(),await sharp(image).raw().toBuffer());
  row.answer_region={x:.55,y:.45,w:.1,h:.1};
  const output=await renderTimedMarkedImage(image,[row]);
  const {data,info}=await sharp(output).removeAlpha().raw().toBuffer({resolveWithObject:true});
  assert.equal(info.width,700);
  let red=0;
  for(let y=205;y<295;y++)for(let x=375;x<465;x++){
    const i=(y*info.width+x)*3;
    if(data[i]>120&&data[i]>data[i+1]*1.4&&data[i]>data[i+2]*1.4)red++;
  }
  assert.ok(red>80);
});

test('勾叉半对均为醒目红色，非满分题在图上有扣分数字',async()=>{
  const image=await sharp({create:{width:800,height:600,channels:3,background:'#ffffff'}}).png().toBuffer();
  const rows=[
    {question_number:'二-2',max_score:2,awarded_score:2,answer_region:{x:.44,y:.2,w:.12,h:.06}},
    {question_number:'二-6(1)',max_score:2,awarded_score:.5,reference_answer:'答案',
      score_basis:'作答只有一部分',answer_anchor:{x:.36,y:.48,w:.08,h:.04}},
    {question_number:'二-6(3)',max_score:2,awarded_score:0,reference_answer:'答案',
      score_basis:'作答错误',answer_anchor:{x:.46,y:.73,w:.08,h:.04}}];
  const blocks=timedPageFeedbackBlocks(rows);
  assert.deepEqual(blocks.map(timedPhotoMarkLabel),
    ['','-1.5','-2']);
  assert.deepEqual(blocks.map(block=>block.scoreLabel),[null,'得 0.5 / 2 分','得 0 / 2 分']);
  const positions=timedPhotoMarkPositions(blocks,800,600);
  assert.ok(positions[0].y<positions[1].y&&positions[1].y<positions[2].y);
  const output=await renderTimedMarkedImage(image,rows);
  const {data,info}=await sharp(output).extract({left:0,top:0,width:800,height:600})
    .removeAlpha().raw().toBuffer({resolveWithObject:true});
  const red=(x,y)=>{const i=(y*info.width+x)*3;
    return data[i]>120&&data[i]>data[i+1]*1.4&&data[i]>data[i+2]*1.4;};
  for(const [index,{x,y}] of positions.entries()){
    let symbol=0;
    for(let yy=Math.max(0,y-46);yy<Math.min(600,y+46);yy++)
      for(let xx=Math.max(0,x-46);xx<Math.min(800,x+46);xx++)if(red(xx,yy))symbol++;
    assert.ok(symbol>80,`题 ${index} 缺少醒目的红色符号`);
    if(index){
      let deduction=0;
      const {label}=layoutInk(rows,800,600)[index];
      assert.ok(label.text.startsWith(timedPhotoMarkLabel(blocks[index])));
      assert.equal(label.font,39);
      for(let yy=Math.floor(label.y-label.font);yy<Math.ceil(label.y+label.font*.3);yy++)
        for(let xx=Math.floor(label.x);xx<Math.ceil(label.x+label.font*4);xx++)
          if(red(xx,yy))deduction++;
      assert.ok(deduction>40,`题 ${index} 缺少红色扣分文字`);
    }
  }
});

test('旁批区装不下时宽度扩大一半并完整容纳每题内容',async()=>{
  const image=await sharp({create:{width:700,height:400,channels:3,background:'#ffffff'}}).png().toBuffer();
  const rows=Array.from({length:6},(_,index)=>({question_number:`二-${index+1}`,
    student_answer:'错误',reference_answer:'正确答案'.repeat(18),score_basis:'学生答案与原文不符，需结合上下文订正。',
    max_score:2,awarded_score:index%2?1:0,is_composition:false,needs_review:false}));
  const output=await renderTimedMarkedImage(image,rows);
  const info=await sharp(output).metadata();
  assert.equal(info.width,700+990);
  assert.ok(info.height>400);
  assert.equal(timedPageFeedbackBlocks(rows).length,6);
});

test('待核综合题可独立定位明确错处，拒绝无来源答案和不可信位置',async()=>{
  const row={question_number:'一、文段拼音与字音题',student_answer:'先查予部，再查8画',
    reference_answer:'一3：人；10；①；③',score_basis:'部首和笔画数错误',max_score:16,
    awarded_score:12,is_composition:false,needs_review:true};
  assert.equal(canMarkTimedCorrection(row),true);
  const mark={x:.4,y:.4,w:.12,h:.05,confidence:.9,correctAnswer:'人；10'};
  const correction=normalizeTimedCorrection(mark,row);
  assert.deepEqual(correction,{x:.4,y:.4,w:.12,h:.05,correctAnswer:'人；10'});
  assert.equal(normalizeTimedCorrection({...mark,correctAnswer:'不存在的答案'},row),null);
  assert.equal(normalizeTimedCorrection({...mark,confidence:.5},row),null);
  for(const confidence of [1.1,2,50,74.99,101,Infinity,'90'])
    assert.equal(normalizeTimedCorrection({...mark,confidence},row),null);
  for(const confidence of [.75,.99,1,75,99,100])
    assert.deepEqual(normalizeTimedCorrection({...mark,confidence},row),correction);
  const image=await sharp({create:{width:900,height:700,channels:3,background:'#f4f1e9'}}).png().toBuffer();
  const output=await renderTimedMarkedImage(image,[{...row,answer_anchor:[correction]}]);
  assert.equal(timedCorrectionBlocks([{...row,answer_anchor:[correction]}])[0].answer,'人；10');
  const {data,info}=await sharp(output).removeAlpha().raw().toBuffer({resolveWithObject:true});
  let red=0;for(let y=270;y<330;y++)for(let x=350;x<480;x++){
    const i=(y*info.width+x)*3;if(data[i]>120&&data[i]>data[i+1]*1.4&&data[i]>data[i+2]*1.4)red++;
  }
  assert.ok(red>20);
  assert.deepEqual(timedCorrectionBlocks([{...row,answer_anchor:null}]),[]);
});
test('限时作业作文仅接受明确等第，并在旁批图中单独显示',async()=>{
  const image=await sharp({create:{width:600,height:800,channels:3,background:'#ffffff'}}).png().toBuffer();
  const plain=await renderTimedMarkedImage(image,[]);
  const good=await renderTimedMarkedImage(image,[],{compositionGrade:'良好'});
  assert.notDeepEqual(good,plain);
  const invalid=await renderTimedMarkedImage(image,[],{compositionGrade:'中等'});
  assert.deepEqual(invalid,plain);
});
test('错题定位诊断区分模型没有位置、低置信度及答案不在参考中',()=>{
  const row={student_answer:'错',reference_answer:'正确',max_score:2,awarded_score:0,is_composition:false};
  assert.equal(timedCorrectionRejectionReason(null,row),'missing_mark');
  assert.equal(timedCorrectionRejectionReason({x:.2,y:.2,w:.1,h:.1,confidence:.5,correctAnswer:'正确'},row),'low_confidence');
  assert.equal(timedCorrectionRejectionReason({x:1,y:.2,w:.1,h:.1,confidence:.9,correctAnswer:'正确'},row),'invalid_coordinates');
  assert.equal(timedCorrectionRejectionReason({x:.2,y:.2,w:.1,h:.1,confidence:.9,correctAnswer:'另一答案'},row),'answer_not_in_reference');
  const percentage={x:17,y:68.6,w:36,h:2.5,confidence:.9,correctAnswer:'正确'};
  assert.equal(timedCorrectionRejectionReason(percentage,row),null);
  assert.deepEqual(normalizeTimedCorrection(percentage,row),
    {x:.17,y:.686,w:.36,h:.025,correctAnswer:'正确'});
  assert.equal(timedCorrectionRejectionReason({...percentage,x:170},row),'invalid_coordinates');
  assert.equal(timedCorrectionRejectionReason({...percentage,y:.686},row),'invalid_coordinates');
});

test('被评分依据认可的部分得分作答不强画红叉',()=>{
  const base={sequenceNo:5,questionIndex:0,maxScore:2,awardedScore:1,isComposition:false,
    referenceAnswer:'初具规模：蛛网已经成形。',studentAnswer:'逐渐成形'};
  const accepted={...base,basis:'学生答“逐渐成形”，符合语境，得1分。'};
  assert.equal(timedCorrectionScoreConflict(accepted),true);
  assert.equal(canMarkTimedCorrection(accepted),false);
  assert.equal(canMarkTimedCorrection({...accepted,basis:'学生答法缺少关键要点，得1分。'}),true);
  assert.equal(canMarkTimedCorrection({...base,studentAnswer:'无法辨认',awardedScore:0}),true);
  assert.equal(timedCorrectionScoreConflict({...base,
    basis:'学生答第一词与原意相符，给1分；第二词词义偏离，不得分。'}),false);
});

test('拼音代字只标局部，参考答案未确认汉字时不能生成红叉',async()=>{
  const row={question_number:'二-6(3)',student_answer:'去 bān 食物',
    reference_answer:'示例：蚂蚁钻进洞穴。',score_basis:'拼音代字，描写较简单',
    max_score:2,awarded_score:1,is_composition:false,needs_review:false};
  const mark={x:.35,y:.8,w:.03,h:.03,confidence:.9,correctAnswer:'搬'};
  assert.equal(timedCorrectionRejectionReason(mark,row),'answer_not_in_reference');
  const confirmed={...row,reference_answer:row.reference_answer+'；bān 应写作“搬”。'};
  const anchor=normalizeTimedCorrection(mark,confirmed);
  assert.deepEqual(anchor,{x:.35,y:.8,w:.03,h:.03,correctAnswer:'搬'});
  const image=await sharp({create:{width:1000,height:1000,channels:3,background:'#ffffff'}}).png().toBuffer();
  const output=await renderTimedMarkedImage(image,[{...confirmed,answer_anchor:[anchor]}]);
  const {data,info}=await sharp(output).removeAlpha().raw().toBuffer({resolveWithObject:true});
  const isRed=(x,y)=>{const i=(y*info.width+x)*3;return data[i]>120&&data[i]>data[i+1]*1.4&&data[i]>data[i+2]*1.4;};
  let near=0,far=0;
  // The partial glyph is now 90 px high, still centered on the original 30 px answer.
  for(let y=770;y<860;y++)for(let x=320;x<410;x++){
    if(!isRed(x,y))continue;
    if(x>=349&&x<=381)near++;
    if(x<327||x>403)far++;
  }
  assert.ok(near>30);
  assert.ok(far<=5,'三倍标记应以待订正字为中心');
});

test('评分依据明确写出拼音代字订正时可标局部，未获支持的订正仍拒绝',()=>{
  const row={sequenceNo:2,questionIndex:6,questionNumber:'二-6(3)',studentAnswer:'去 bān 食物',
    referenceAnswer:'示例：蚂蚁钻进洞穴。',basis:'“搬”用拼音bān代替，给1分。',
    maxScore:2,awardedScore:1,isComposition:false};
  const mark={x:.31,y:.73,w:.04,h:.03,confidence:.9,correctAnswer:'搬'};
  assert.equal(timedCorrectionRejectionReason(mark,row),null);
  assert.equal(normalizeTimedCorrection(mark,row).correctAnswer,'搬');
  assert.equal(timedCorrectionRejectionReason({...mark,correctAnswer:'班'},row),'answer_not_in_reference');
  assert.match(timedCorrectionGapSummary([row],[{sequenceNo:2,questionIndex:6,
    reasons:['answer_not_in_reference']}]),/第 2 页题 二-6\(3\).*订正依据未通过校验/);
});

test('原始 80 分标准保留原分值，作文固定 30 分且其他题按原权重换算为 70 分',()=>{
  const document={sourceFile:'标准.pdf',paperTitle:'试卷',totalScore:80,sections:[],unresolved:[],questions:[
    {number:'一-1',answer:'甲',analysis:'',criteria:'',maxScore:20,isComposition:false,category:'语言基础类'},
    {number:'二-1',answer:'乙',analysis:'',criteria:'',maxScore:30,isComposition:false,category:'阅读类'},
    {number:'五',answer:'开放作文',analysis:'',criteria:'按题意评分',maxScore:30,isComposition:true,category:'表达类'}]};
  const rubric=normalizeTimedRubric({version:1,documents:[document],issues:[]},[{fileName:'标准.pdf',text:'原文'}]);
  assert.equal(rubric.documents[0].normalization.rawTotal,80);
  assert.deepEqual(rubric.documents[0].questions.map(q=>[q.maxScore,q.normalizedMaxScore]),
    [[20,28],[30,42],[30,30]]);
  const rows=rubric.documents[0].questions.map((question,questionIndex)=>({sequenceNo:questionIndex+1,
    questionIndex:0,questionNumber:question.number,maxScore:question.maxScore,
    awardedScore:[10,30,15][questionIndex],isComposition:question.isComposition,needsReview:false}));
  assert.equal(applyTimedRubricWeights(rows,rubric,'试卷').applied,true);
  assert.deepEqual(rows.map(row=>row.awardedScore),[14,42,15]);
  assert.equal(rows.reduce((sum,row)=>sum+row.maxScore,0),100);
  assert.equal(rows.reduce((sum,row)=>sum+row.awardedScore,0),71);
  const analysis=buildTimedPaperAnalysis(rows);
  assert.ok(analysis.text.length>0&&analysis.text.length<=100);
  assert.match(analysis.text,/优势点.*薄弱点.*改进措施/s);
  assert.doesNotMatch(analysis.text,/作文/);
  assert.deepEqual(analysis.statistics.map(item=>item.category),
    ['语言基础类','阅读类','表达类','积累与拓展类']);
  assert.equal(analysis.statistics[0].wrong,1);
  assert.equal(analysis.statistics[3].mastery,'未设题');
});

test('Agent 将 94 分标准均衡补足为 100 分，原始分值可追溯',()=>{
  const questions=Array.from({length:6},(_,index)=>({number:`一-${index+1}`,
    answer:'参考答案',analysis:'',criteria:'原文分值',maxScore:index===0?14:10,
    adjustedMaxScore:index===0?15:11,isComposition:false,category:'语言基础类'}));
  questions.push({number:'五',answer:'作文题',analysis:'',criteria:'作文细则',maxScore:30,
    adjustedMaxScore:30,isComposition:true,category:'表达类'});
  const document={sourceFile:'标准.pdf',paperTitle:'试卷',totalScore:94,questions,
    sections:[],unresolved:[],adjustmentReason:'原始 94 分，作文 30 分；六道小题各加 1 分。'};
  const normalized=normalizeTimedRubric({version:1,documents:[document],issues:[]},
    [{fileName:'标准.pdf',text:'原文'}]).documents[0];
  assert.equal(normalized.normalization.method,'agent_balanced_adjustment');
  assert.equal(normalized.normalization.rawTotal,94);
  assert.equal(normalized.questions.reduce((sum,q)=>sum+q.normalizedMaxScore,0),100);
  assert.equal(normalized.questions.at(-1).normalizedMaxScore,30);
  assert.deepEqual(normalized.questions.slice(0,6).map(q=>q.normalizedMaxScore-q.maxScore),
    [1,1,1,1,1,1]);
});

test('原文明示 100 分但逐题原分合计 101 分时，保留原分并自动减去非作文 1 分',()=>{
  const doc={sourceFile:'标准.pdf',paperTitle:'试卷',totalScore:100,sections:[],
    adjustmentReason:'未调整',unresolved:['作文缺少专门评分细则'],questions:[
      {number:'一-1',answer:'甲',analysis:'',criteria:'',maxScore:61,adjustedMaxScore:61,
        isComposition:false,category:'语言基础类'},
      {number:'二-1',answer:'乙',analysis:'',criteria:'',maxScore:10,adjustedMaxScore:10,
        isComposition:false,category:'阅读类'},
      {number:'五',answer:'作文',analysis:'',criteria:'',maxScore:30,adjustedMaxScore:30,
        isComposition:true,category:'表达类'}]};
  const rubric=normalizeTimedRubric({version:1,documents:[doc],issues:[]},
    [{fileName:'标准.pdf',text:'原文'}]).documents[0];
  assert.equal(rubric.normalization.rawTotal,101);
  assert.equal(rubric.normalization.fullScore,100);
  assert.equal(rubric.questions[0].maxScore,61);
  assert.equal(rubric.questions[0].normalizedMaxScore,60);
  assert.equal(rubric.questions[2].normalizedMaxScore,30);
  assert.equal(rubric.unresolved.length,0);
  assert.match(rubric.resolvedWarnings.join('；'),/逐题合计 101 分/);
  assert.equal(resolvedTimedRubricScoreIssue('评分标准中逐题分值合计为101分，与整卷满分100分存在1分冲突；本次按标准中各题原始maxScore判分，不自行折算。',
    {weighted:true,fullScore:100}),true);
  assert.equal(resolvedTimedRubricScoreIssue('题号仍无法对应',
    {weighted:true,fullScore:100}),false);
});

test('Agent 调整方案未满足百分制或作文 30 分时由服务端生成百分制',()=>{
  const base={sourceFile:'标准.pdf',paperTitle:'试卷',totalScore:80,sections:[],unresolved:[],
    adjustmentReason:'调整',questions:[
      {number:'一-1',answer:'甲',analysis:'',criteria:'',maxScore:50,adjustedMaxScore:69,
        isComposition:false,category:'语言基础类'},
      {number:'五',answer:'作文',analysis:'',criteria:'',maxScore:30,adjustedMaxScore:31,
        isComposition:true,category:'表达类'}]};
  const rubric=normalizeTimedRubric({version:1,documents:[base],issues:[]},
    [{fileName:'标准.pdf',text:'原文'}]).documents[0];
  assert.equal(rubric.normalization.method,'server_balanced_adjustment');
  assert.deepEqual(rubric.questions.map(question=>question.normalizedMaxScore),[70,30]);
  assert.equal(rubric.unresolved.length,0);
});

test('原文总分与逐题分值冲突时不自动换算，也不编造试卷分析',()=>{
  const question={number:'一-1',answer:'甲',analysis:'',criteria:'',maxScore:20,
    isComposition:false,category:'语言基础类'};
  const rubric=normalizeTimedRubric({version:1,documents:[{sourceFile:'标准.pdf',paperTitle:'',
    totalScore:100,questions:[question,{...question,number:'五',maxScore:30,isComposition:true,
      category:'表达类'}],sections:[],unresolved:[]}],issues:[]},[{fileName:'标准.pdf',text:'原文'}]);
  assert.equal(rubric.documents[0].normalization,null);
  assert.match(rubric.documents[0].unresolved.join('；'),/原文总分 100 分与逐题合计 50 分不一致/);
  assert.equal(buildTimedPaperAnalysis([{category:null,maxScore:2,awardedScore:1,needsReview:false}]),null);
});
