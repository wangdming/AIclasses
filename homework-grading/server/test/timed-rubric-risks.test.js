import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTimedRubric} from '../src/timed-rubric.js';
const sample=()=>({version:1,issues:[],documents:[{sourceFile:'标准',totalScore:100,unresolved:[],
  questions:[['一-1',63],['三-2',3],['三-3',4],['五-1',30]].map(([number,maxScore],i)=>
    ({number,maxScore,answer:'例',criteria:'符合题意',category:i===3?'表达类':'阅读类',isComposition:i===3}))}]});
const check=x=>normalizeTimedRubric(x,[{fileName:'标准',text:'三、练习\n2.3分题目甲\n3.4分题目乙'}]);
test('危险提示不能因语序、位置、分数已满或与普通提醒合并而消失',()=>{
 for(const issue of ['图表无法辨认','无法辨认图表','看不清图表','图表看不清','图示内容缺失','作文缺少评分细则，原图无法识别','无法辨认扫描图片','尚有未解释的异常'])
 for(const global of [false,true]){
  const x=sample();(global?x.issues:x.documents[0].unresolved).push(issue);
  const r=check(x);assert.ok([...r.issues,...r.documents[0].unresolved].includes(issue),issue);
 }
});
test('结构化提示仅在关联题、答案、细则和分制齐备时作为提醒，未识别风险保留',()=>{
 for(const code of ['example_only','section_missing','missing_answer','unknown','unreadable','not_a_code']){
  const x=sample(),d=x.documents[0];d.findings=[{code,number:'三-2',detail:'原文只给示例'}];
  const doc=check(x).documents[0];
  assert.equal(doc.unresolved.length===0,['example_only','section_missing'].includes(code),code);
  if(!doc.unresolved.length)assert.ok(doc.resolvedWarnings.some(s=>s.includes('示例')));
 }
 for(const [number,detail,missing] of [['三-2','看不清原图',false],['三-88','只给示例',false],['三-2','只给示例',true]]){
  const x=sample(),d=x.documents[0];if(missing)d.questions[1].answer='';
  d.findings=[{code:'example_only',number,detail}];assert.ok(check(x).documents[0].unresolved.length);
 }
});
test('缺分、无来源和明示冲突不被提示或合计掩盖',()=>{
 const x=sample(),d=x.documents[0];d.questions[0].maxScore=null;
 d.findings=[{code:'section_missing',number:'一-1',detail:'没有总分'}];
 const doc=check(x).documents[0];assert.ok(doc.unresolved.length);assert.equal(doc.normalization,null);
});
import {rubricBlockers} from '../src/timed-rubric-findings.js';
test('持久化检查拒绝缺题依据、未给分与合计不符，保留正常的百分制',()=>{
 const r=check(sample());assert.deepEqual(rubricBlockers(r),[]);
 for(const bad of [{criteria:''},{answer:''},{maxScore:null},{normalizedMaxScore:62}]){
  const c=structuredClone(r);Object.assign(c.documents[0].questions[0],bad);
  assert.ok(rubricBlockers(c).length);
 }
});
test('大题总分未列的提醒只有在该分区已列齐、合计吻合时才可通过',()=>{
  for(const [number,detail,ok] of [['三','未明示总分，依据小题合计7分',true],
    ['三','未明示总分，依据小题合计8分',false],['六','未明示总分',false],['三','原文分值矛盾',false]]){
    const x=sample();x.documents[0].findings=[{number,code:'section_missing',detail}];
    assert.equal(!rubricBlockers(check(x)).length,ok);
  }
});
test('读取本卷多空短答案，不让通识推断替换教师明确的字、数字和带圈序号',()=>{
 for(const [number,answer] of [['三-3','舍；4；①；③'],['三、3','舍 6 ① ③']]){
  const x=sample();Object.assign(x.documents[0].questions[2],{number,answer,analysis:'部首为舍',criteria:'舍才给分'});
  const doc=normalizeTimedRubric(x,[{fileName:'标准',text:'三、测试\n2.3分概括\n3.查字典\n按顺序填空。4 分\n人 10 ① ③ 解析：例子。'}]).documents[0];
  assert.equal(doc.questions[2].answer,'人 10 ① ③');
  assert.doesNotMatch(doc.questions[2].analysis+doc.questions[2].criteria,/舍/);
  assert.equal(doc.questions[2].maxScore,4);
  assert.ok(doc.resolvedWarnings.some(w=>w.includes('短答案')));
 }
});
test('相同格式换卷仍按原文，分项、重号、分值歧义、正文和未标解析的普通段落不自动替换',()=>{
 const run=text=>normalizeTimedRubric(sample(),[{fileName:'标准',text}]).documents[0].questions[2].answer;
 const stem='三、测试\n3.填写表格。4 分\n';
 assert.equal(run(stem+'火 7 ② ④ 解析：例子。'),'火 7 ② ④');
 for(const text of [stem+'火 7 ② ④',stem+'例如 可以 写 这 解析：例子。',stem+'(1)说明\n火 7 ② ④ 解析：例子。',stem+'火 7 ② ④ 解析：例子。\n3.另一题',stem.replace('4 分','3 分')+'火 7 ② ④ 解析：例子。',stem+'火 7 ② ④ 解析：例子。\n水 4 ② ③ 解析：另一组。'])
  assert.equal(run(text),'例');
});
test('百炼完整总分说明和仅列分区总分时，逐题证据与声称的数值都须吻合',()=>{
  for(const root of [true,false])for(const [amount,group,allow] of [[100,7,true],[99,7,false],[100,9,false]]){
    const x=sample(),d=x.documents[0];d.totalScore=null;
    (root?x.issues:d.unresolved).push('原文未明示全卷总分，根据各题分值合计推定为'+amount+'分');
    d.findings=[{number:'三',code:'section_missing',detail:'仅给出小节总分'+group+'分，未列出每小题的具体分值'}];
    for(const q of d.questions)q.criteria='推定分值，依题量分配';
    assert.equal(!rubricBlockers(check(x)).length,allow);
  }
  for(const tail of ['但图表看不清','，答案无法确定','，分值不符','，缺少题号']){
    const x=sample();x.documents[0].unresolved=['原文未明示全卷总分，根据各题分值合计推定为100分'+tail];
    assert.ok(rubricBlockers(check(x)).length);
  }
});
test('仅作文题允许原文明确的略，不能据此判断学生空白',()=>{
  const x=sample(),q=x.documents[0].questions.at(-1);q.answer='';q.number='五';
  for(const text of ['五 略','五、习作 略','六 略','五 略有疑问','五 略\n五 另有说明']){
    const doc=normalizeTimedRubric(x,[{fileName:'标准',text}]).documents[0];
    assert.equal(doc.questions.at(-1).answer,['五 略','五、习作 略'].includes(text)?'略':'');
  }
});
test('结构化疑点在精确范围校验，数字、题号或风险不符一律拒绝',()=>{
  for(const [scope,number,expectedTotal,ok] of [['question','三-3',4,true],['question','三-3',3,false],
    ['section','三',7,true],['section','三',8,false],['document','',100,true],
    ['document','',99,false],['document','三',null,false],['section','八',null,false],['other','',null,false]]){
    const x=sample(),item={scope,number,expectedTotal,code:'optional_detail',detail:'答案明确，未列非必要细则'};
    x.documents[0].findings=[item];
    assert.equal(!rubricBlockers(check(x)).length,ok);
    for(const bad of [{code:'unknown'},{code:'unreadable'},{detail:'题号缺失'},{detail:'无法辨认图表'},{detail:'实际合计15分'}]){
      x.documents[0].findings=[{...item,...bad}];assert.ok(rubricBlockers(check(x)).length);
    }
  }
});
import {inlineSections} from '../src/timed-rubric-findings.js';
test('印刷小节仅一行时也应拒绝合并独立编号答案，不能靠总分放行',()=>{
 const text='四 （一）1.（1）√ （2）× 2.C\n3.200\n（二）1.词语 2.B 3.示例：一段话\n五 略';
 assert.deepEqual(inlineSections(text),['四(一)-1','四(一)-2','四(一)-3','四(二)-1','四(二)-2','四(二)-3']);
 const x=sample(),d=x.documents[0];d.sourceFile='评分标准图片合集 abc';
 d.questions[0].number='四（一）';d.questions[1].number='四（二）';
 const r=normalizeTimedRubric(x,[{fileName:d.sourceFile,text}]);
 assert.ok(rubricBlockers(r).some(x=>x.includes('独立编号')));
 assert.deepEqual(inlineSections('五（一）1.甲 3.乙\n五（二）(1)选择题 (2)其他\n'),[]);
 assert.deepEqual(inlineSections('五（一）1.甲 2.乙\n五（一）1.甲 2.乙'),[]);
});
import {activityWeights,applyActivityWeights} from '../src/timed-rubric-findings.js';
test('活动与大题数字不同，必须唯一且其他各题都有明示分，才用剩余分核对',()=>{
 const text='活动二：探秘共 12 分\n四 、读下面内容\n1.概括。3 分\n2.找依据。\n3.回答。\n(1)填字。2 分\n(2)每横线 1 分，共 4 分\n';
 assert.equal(activityWeights(text).get('四-2').residual,3);
 const rows=[['四-1',3],['四-2',5],['四-3(1)',2],['四-3(2)',4],['一',58],['五',30]].map(([number,maxScore])=>({number,maxScore,isComposition:number==='五'}));
 applyActivityWeights(text,rows,new Map(),[]);
 assert.equal(rows[1].maxScore,3);
 for(const bad of [text.replace('3 分',''),text+'五、另一大题',text.replace('2.找','4.找')])
   assert.equal(activityWeights(bad).size,0);
});
