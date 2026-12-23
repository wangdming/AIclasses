import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extractTimedRubric,rubricProtocol,transcribeReference} from '../timed-rubric-review.mjs';
const basePrompt={sha256:'a'.repeat(64),text:'从上传文件读取',
  outputContract:JSON.parse(await readFile(new URL('../timed-rubric-v5.schema.json',import.meta.url)))};
const sample=()=>({version:1,issues:[],documents:[{sourceFile:'标准',totalScore:100,unresolved:[],findings:[],
  questions:[['一-1',68],['一-2',2],['五',30]].map(([number,maxScore],i)=>({number,maxScore,
    adjustedMaxScore:maxScore,answer:i===1?'乙':'例',criteria:'符合题意',category:i===2?'表达类':'阅读类',isComposition:i===2}))}]});
const options={job:{references:[{fileName:'标准',text:'一-1 例\n一-2 乙 2分\n五 例'}]},basePrompt,agentId:'qwen38_flash',log:()=>{}};
test('千问按栏序转写，拒绝倒序，不修改其他模型结构',async()=>{
 const read=columns=>transcribeReference({...options,index:0,count:1,runTask:async input=>{
   assert.ok(input.pageProtocol.outputContract.properties.columns);return {columns,uncertain:false};
 }});
 const pair=[{column:1,text:'题干起点并跨栏往'},{column:2,text:'来时间'}];
 assert.equal((await read(pair)).text,'题干起点并跨栏往\n来时间');
 await assert.rejects(read(pair.reverse()),/栏序/);
 assert.equal(rubricProtocol(basePrompt,'doubao_seed_evolving'),basePrompt);
 const protocol=rubricProtocol(basePrompt,options.agentId);
 assert.ok(protocol.outputContract.properties.documents.items.required.includes('findings'));
 assert.ok(!basePrompt.outputContract.properties.documents.items.required.includes('findings'));
 assert.notEqual(protocol.sha256,basePrompt.sha256);
});
test('标准通过不复查，失败只做一次带原文依据的补查，不覆盖既有分数',async()=>{
 for(const missing of [true,false]){
  const doc=sample();if(missing)doc.documents[0].questions[1].answer='';
  let calls=0;
  const {normalized}=await extractTimedRubric({...options,runTask:async input=>{
    if(++calls===1)return doc;
    assert.equal(input.focusedName,'timed_rubric_patch');
    assert.deepEqual(input.pageProtocol.outputContract.properties.items.items.properties.number.enum,['一-2']);
    return {items:[{number:'一-2',answer:'乙',maxScore:80,criteria:'篡改',evidence:'一-2 乙 2分'}]};
  }});
  assert.equal(calls,missing?2:1);assert.deepEqual(normalized,sample());
 }
});
test('补查不接受错题号、引用别题、虚构证据和重复项，不继续循环',async()=>{
 for(const change of [{number:'一-1'},{evidence:'一-1 例',answer:'例'},{evidence:'虚构'}, {answer:'甲'}, {duplicate:true}]){
  const doc=sample();doc.documents[0].questions[1].answer='';let calls=0;
  const row={number:'一-2',answer:'乙',evidence:'一-2 乙 2分',...change};
  await assert.rejects(extractTimedRubric({...options,runTask:async()=>++calls===1?doc:{items:change.duplicate?[row,row]:[row]}}),/复核后/);
  assert.equal(calls,2);
 }
});
test('认证失败直接抛出，结构错误只重核一次，不输出标准文字到日志',async()=>{
 for(const auth of [true,false]){
  let calls=0;const logs=[];
  await assert.rejects(extractTimedRubric({...options,log:v=>logs.push(v),runTask:async()=>{
    calls++;if(auth)throw Error('auth');return {};
  }}),auth?/auth/:/复核后/);
  assert.equal(calls,auth?1:2);assert.ok(!logs.join().includes('乙'));
 }
});
test('千问无并列自由文本疑点通道，旧模型保留原结构',()=>{
  const p=rubricProtocol({...basePrompt,text:'unresolved 和 issues'},options.agentId);
  const d=p.outputContract.properties.documents.items;
  assert.equal(d.properties.unresolved,undefined);assert.ok(!d.required.includes('unresolved'));
  assert.equal(p.outputContract.properties.issues,undefined);assert.ok(!p.outputContract.required.includes('issues'));
  assert.deepEqual(d.properties.findings.items.required,['number','code','scope','expectedTotal','detail']);
  assert.doesNotMatch(p.text,/unresolved|issues/);
  assert.ok(basePrompt.outputContract.properties.issues);
});
import {printedParts,restorePrintedParts} from '../timed-rubric-review.mjs';
test('明确分项内的多个横线保留每空依据，总分不变且不重计，分值冲突不合并',()=>{
 const t='六、写作\n2.改写句子\n(1)第一项共2分\n(2)每横线2分，共6分\n示例：青山绿水风景好。';
 const parts=printedParts(t,[{runs:[{text:'青山绿水风景好'}]}]);
 assert.equal(parts.get('六-2(2)').highlight,'青山绿水风景好');
 assert.equal(parts.get('六-2(1)').highlight,undefined);
 const data={documents:[{questions:[1,2,3].map(i=>({number:'六-2(2)-'+i,maxScore:2,adjustedMaxScore:2,answer:'示例'+i,analysis:'说明',criteria:'按原文'}))}]};
 const [q]=restorePrintedParts(data,parts).documents[0].questions;
 assert.equal(q.number,'六-2(2)');assert.equal(q.maxScore,6);assert.match(q.answer,/示例3/);
 data.documents[0].questions[1].maxScore=1;
 assert.deepEqual(restorePrintedParts(data,parts),data);
});
import {verifySectionMarks} from '../timed-rubric-review.mjs';
test('区分分区算术误报和真实分值冲突。须盲读每道原始分值及总分，其他风险不能清除',async()=>{
 const d=sample();
 const f={number:'一',scope:'section',expectedTotal:70,code:'conflicting_score',detail:'第一大题标题写明70分，但其下小题明确分值合计仅68分。'};
 d.documents[0].findings=[f,{...f,code:'unknown'},{...f,detail:'答案缺失，合计不符'}];
 for(const [total,points,complete,ok] of [[70,2,true,true],[70,1,true,false],[71,2,true,false],[70,2,false,false],[70,null,true,false]]){
   const run=()=>verifySectionMarks(d,['test'],async input=>{
     assert.doesNotMatch(input.suffix,/68|70|合计/);
     return {sections:[{section:'一',total,complete,items:[{number:'一-1',points:68},{number:'一-2',points}]}]};
   },basePrompt);
   if(complete&&points!==null&&total!==68+points){
     await assert.rejects(run(),/印刷小题合计/);continue;
   }
   const next=await run();
   assert.equal(next.documents[0].findings[0].code==='optional_detail',ok);
   assert.deepEqual(next.documents[0].findings.slice(1),d.documents[0].findings.slice(1));
 }
});
test('算术冲突先盲查再决定是否整卷重读，缺合计字段、异体编号和换序均可核对',async()=>{
 for(const number of ['第一大题','1','一、','']){
  let calls=0;
  const d=sample();
  d.documents[0].findings=[{scope:'section',number,code:'conflicting_score',expectedTotal:null,detail:'小题之和与第1大题总分不符'}];
  const {diagnosis}=await extractTimedRubric({...options,templateImages:['blank'],runTask:async input=>{
    if(++calls===1)return d;
    assert.equal(input.focusedName,'timed_section_marks');
    assert.doesNotMatch(input.suffix,/68|70|不符/);
    return {sections:[{section:'一',total:70,complete:true,items:[{number:'一-1',points:68},{number:'一-2',points:2}]}]};
  }});
  assert.equal(calls,2);assert.ok(diagnosis.complete);
 }
});
test('无效范围、题号歧义、不同来源分制、分值互换不作为算术误报',async()=>{
 for(const change of [{number:'二'},{scope:'document'},{expectedTotal:71},{detail:'教师标准与第一大题总分冲突'},
  {detail:'小题分值互换，合计一致'},{detail:'第一大题和第二大题总分不符'}]){
  const d=sample();
  d.documents[0].findings=[{scope:'section',number:'一',code:'conflicting_score',expectedTotal:70,detail:'第一大题总分不符',...change}];
  assert.equal(await verifySectionMarks(d,['test'],()=>assert.fail(),basePrompt),d);
 }
});
import {numberedRuns,checkedLedger,usePrintedMarks} from '../timed-rubric-review.mjs';
test('图片答案仅从连续的同层题号建立分区，排除断号、嵌入数字及重复',()=>{
 const g=numberedRuns('四 1.甲 2.乙 3.③、⑤\n五 1.D 2.B 3.A\n六 1.甲 3.乙\n七 1.甲 2.乙\n七 1.丙 2.丁\n八 （一）1.甲 2.乙\n（二）1.丙 2.丁');
 assert.deepEqual([...g.keys()],['四','五','八(一)','八(二)']);
 assert.equal(g.get('五').letters,true);
 assert.equal(g.get('四').letters,false);
 assert.equal(numberedRuns('二 1.甲 2.乙\n二（一）1.蓝 2.青').size,0);
});
test('独立印刷清单要求标题、小题顺序、分值和提取完整性一致。缺明细只允许唯一余分或同组选择均分',()=>{
 const g=numberedRuns('六 1.A 2.B 3.C\n七 1.词 2.句');
 const rows=[...g].map(([section,{items}])=>({section,total:9,complete:true,items:items.map(v=>({...v,points:null}))}));
 assert.deepEqual(checkedLedger(g,rows).map(f=>f.items.map(v=>v.points)),[[3,3,3]]);
 rows[1].items[0].points=5;
 assert.deepEqual(checkedLedger(g,rows).map(f=>f.items.map(v=>v.points)),[[3,3,3],[5,4]]);
 for(const change of [r=>r.complete=false,r=>r.section='八',r=>r.items.reverse(),r=>r.items[1].points=5,r=>r.total=null]){
   const copy=structuredClone(rows);change(copy[1]);assert.equal(checkedLedger(g,copy).length,1);
 }
 rows[0].total=10;
 assert.equal(checkedLedger(g,rows).length,1);
});
test('只补缺失原分，不改已有值，不错填跨题、作文或风险结论',()=>{
 const facts=[{section:'一',items:[{number:'一-1',points:68,source:'印刷'},{number:'一-2',points:2,source:'推定分值'}]}];
 const data=sample(),d=data.documents[0];
 d.findings=[{code:'unknown'}];
 d.questions[1].maxScore=d.questions[1].adjustedMaxScore=null;
 const result=usePrintedMarks(data,facts).documents[0];
 assert.equal(result.questions[1].maxScore,2);
 assert.match(result.questions[1].criteria,/推定分值/);
 assert.deepEqual(result.findings,d.findings);
 assert.deepEqual(result.questions[2],d.questions[2]);
 assert.equal(d.questions[1].maxScore,null);
 for(const change of [r=>r[0].maxScore=67,r=>r[1].number='二-2',r=>r[1].isComposition=true,r=>r[1].answer='']){
   const copy=structuredClone(data);change(copy.documents[0].questions);
   assert.deepEqual(usePrintedMarks(copy,facts),copy);
 }
});
test('只有缺少分值的图片题号清单才增加一次底稿核算，未知结果不注入',async()=>{
 for(const condition of ['无分值','已有2分','非图片','非千问','无效输出']){
  const doc=sample(),fileName=condition==='非图片'?'标准':'评分标准图片合集 测试';
  doc.documents[0].sourceFile=fileName;
  const qs=doc.documents[0].questions;
  qs[0].maxScore=qs[0].adjustedMaxScore=64;
  qs.splice(2,0,{...qs[1],number:'二-1',answer:'C'},{...qs[1],number:'二-2',answer:'D'});
  const job={references:[{fileName,text:'一 1.甲 2.乙\n二 1.C 2.D\n五 略\n'+condition}]};
  let count=0;
  const runTask=async request=>{
    count++;
    if(request.focusedName){
      assert.equal(request.focusedName,'timed_section_marks');
      assert.doesNotMatch(request.suffix,/无分值|甲|乙|\.C/);
      if(condition==='无效输出')throw Object.assign(Error(),{code:'invalid_output'});
      return {sections:JSON.parse(request.suffix).map(({section,numbers})=>({section,total:section==='一'?66:4,complete:true,
         items:numbers.map((number,i)=>({number,points:section==='一'?[64,2][i]:null}))}))};
    }
    assert.equal(request.suffix.includes('程序逐项核算'),condition==='无分值');
    return doc;
  };
  await extractTimedRubric({...options,agentId:condition==='非千问'?'doubao_seed_evolving':options.agentId,job,templateImages:['blank'],runTask});
  assert.equal(count,['无分值','无效输出'].includes(condition)?2:1);
 }
});
import {diagramKeys,restoreDiagramKeys} from '../timed-rubric-review.mjs';
const chart='【第 2 页】\n二、阅读\n4. 梳理故事的时间、地点、人物，完成下图。5 分\n时间：早上\n地点：科技馆\n5. 3分 抄录诗句';
const runs=[{page:2,runs:[{text:'时间：早上地点：科技馆',before:'完成下图。5分'}]}];
test('已印内容和下一题诗句不能拼入本题给分依据，按本题连续两行教师标注恢复',()=>{
 const keys=diagramKeys(chart,runs);
 assert.deepEqual([...keys.keys()],['二-4']);
 const q={number:'二、4',maxScore:5,answer:'时间：早上 地点：科技馆 人物：下一题诗句',analysis:'续答',criteria:'三项都要填'};
 const raw={documents:[{questions:[q,{number:'二-5',answer:'诗句'}],findings:[{code:'unknown'}]}]};
 const doc=restoreDiagramKeys(raw,keys).documents[0];
 assert.equal(doc.questions[0].answer,'时间:早上；地点:科技馆');
 assert.doesNotMatch(JSON.stringify(doc.questions[0]),/诗句|人物|续答|三项/);
 assert.deepEqual(doc.findings,raw.documents[0].findings);
 assert.deepEqual(doc.questions[1],raw.documents[0].questions[1]);
 assert.match(q.answer,/诗句/);
 for(const changed of [{maxScore:4},{isComposition:true},{number:'二-4(1)'}]){
   const bad={documents:[{questions:[{...q,...changed}]}]};
   assert.deepEqual(restoreDiagramKeys(bad,keys),bad);
 }
});
test('无明确标签、证据与页不符、答案截断或题号不唯一时不接管图表',()=>{
 for(const s of [chart.replace('时间、地点','时间'),chart.replace('5. 3分','6. 2分'),
   chart.replace('2 页','3 页'),chart.replace('5. 3分','人物：小王\n5. 3分'),chart+'\n4. 另一道题',
   chart.replace('完成下图','照样子写'),chart.replace('地点：科技馆','地点：公园')])
   assert.equal(diagramKeys(s,runs).size,0);
 assert.equal(diagramKeys(chart,[]).size,0);
});
test('红字图表纠偏不改变原有 PDF 解析请求或其他题目',async()=>{
 const d=sample(),text=chart.replace('二、','一、').replace('4. 梳理','1. 梳理').replace('5. 3分','2. 3分').replace('5 分','68 分');
 const h=structuredClone(runs);h[0].runs[0].before='完成下图。68分';
 let count=0;
 const job={references:[{fileName:'标准',text}],referenceHighlights:h};
 const result=await extractTimedRubric({...options,job,runTask:async input=>{
  count++;assert.ok(!input.suffix.includes('"labels"'));return d;
 }});
 assert.equal(count,1);assert.equal(result.normalized.documents[0].questions[0].answer,'时间:早上；地点:科技馆');
 assert.deepEqual(result.normalized.documents[0].questions.slice(1),d.documents[0].questions.slice(1));
});
import {isolateDiagramFields,diagramInstructions,reviewDiagramScores} from '../timed-rubric-review.mjs';
test('从评分输入中分离预填栏，保留原始转写和存疑证据。未核实的普通题不变',()=>{
 const standard=restoreDiagramKeys({documents:[{questions:[{number:'二-4',maxScore:5}]}]},diagramKeys(chart,runs));
 const q={number:'二4',prompt:'概括时间、地点、人物，完成下图。',studentAnswer:'时间：早晨；地点：公园；人物：原来印好的文字'};
 for(const change of [{},{studentAnswer:'人物：好好；地点：新村；时间：傍晚'},{uncertainty:'涂改'},{answerEvidence:{source:'conflict'}},
   {studentAnswer:'时间： ；地点：村里；人物：好好'},{studentAnswer:'时间：早晨；地点：公园'}]){
   const item={...q,...change};
   const checks=isolateDiagramFields({pages:[{sequenceNo:3,questions:[item]}]},standard);
   assert.equal(checks.length,1);
   if(!Object.keys(change).length){
     assert.ok(checks[0].filtered);assert.equal(checks[0].originalAnswer,q.studentAnswer);
     assert.equal(item.studentAnswer,'时间：早晨；地点：公园');
     assert.doesNotMatch(diagramInstructions(checks,3),/原来印好的/);
     assert.equal(diagramInstructions(checks,2),'');
   }else assert.deepEqual(item,{...q,...change});
 }
 assert.deepEqual(isolateDiagramFields({pages:[{questions:[q]}]},null),[]);
});
test('误评预填栏保留得分转待核，明确排除此项不额外拦截',()=>{
 const check={sequenceNo:1,questionIndex:0,number:'二4',labels:['时间','地点'],extra:'人物'};
 for(const [basis,review] of [['人物为印刷内容，不计分。',false],['人物项不得分。',true],['人物写错，扣1分',true],['按时间地点计分',false]]){
   const row={...check,questionNumber:'二-4',basis,awardedScore:3,needsReview:false};
   reviewDiagramScores([check],[row]);
   assert.equal(row.needsReview,review);assert.equal(row.awardedScore,3);
 }
});
import {checkPrintedScale} from '../timed-rubric-review.mjs';
test('带方框大题号、跨行答案、跨行小节必须等价，不能把多行解读成少题',()=>{
 const text='[一] 1.左\n右 2.乙\n［二］1.A 2.B\n3.C\n【三】 1.甲\n示例\n2.乙\n3.①甲②乙\n[四] (一)1.甲 2.乙\n3.200\n(二)1.甲\n2.乙\n[五] 略';
 const groups=numberedRuns(text);
 assert.deepEqual([...groups.values()].map(g=>g.items.length),[2,3,3,3,2]);
 assert.equal(groups.get('二').letters,true);
 assert.equal(groups.get('一').items[1].number,'一-2');
});
test('对照印刷分区总分，不能让全卷换算掩盖错误，保持总分相符的题内互换提醒原策略',()=>{
 const data=sample(),qs=data.documents[0].questions;
 const ledger=[{section:'一',total:70,items:[{number:'一-1'},{number:'一-2'}]}];
 assert.deepEqual(checkPrintedScale(data,ledger,''),[]);
 qs[0].maxScore=2;qs[1].maxScore=68;
 assert.deepEqual(checkPrintedScale(data,ledger,''),[]);
 qs[1].maxScore=56;qs[1].criteria='按空数推定分值';
 assert.equal(checkPrintedScale(data,ledger,'').length,2);
 assert.equal(checkPrintedScale(data,[],'').length,1);
 qs[1].number='二-2';qs[1].maxScore=68;
 assert.equal(checkPrintedScale(data,ledger,'').length,1);
});
import {partCoverage} from '../timed-rubric-review.mjs';
test('教师有明确分项且模型逐项给出答案、评分细则时，恢复不等权项，拒绝漏项、错序、改分和重复计分',()=>{
 const parts=new Map([['二-8(1)',{score:2}],['二-8(2)',{score:6,unit:2}]]);
 const q={number:'二8',maxScore:8,adjustedMaxScore:8,answer:'（1） C B (2) 说明理由',criteria:'分项(1)原文明确2分；(2)每横线2分共6分。',isComposition:false};
 const restore=(change={},other=[])=>restorePrintedParts({documents:[{questions:[{...q,...change},...other]}]},parts);
 const ok=restore();
 assert.deepEqual(ok.documents[0].questions.map(x=>[x.number,x.answer,x.maxScore]),[['二-8(1)','C B',2],['二-8(2)','说明理由',6]]);
 assert.deepEqual(partCoverage(ok,parts),[]);
 const summed=restore({criteria:'分项(1)原文明确2分；分项(2)每横线2分共6分。合计8分。'});
 assert.deepEqual(summed,ok);
 assert.equal(partCoverage(restore({criteria:q.criteria+'合计9分。'}),parts).length,1);
 for(const change of [{answer:'(1)甲'},{answer:'(2)甲(1)乙'},{answer:'甲乙'},{maxScore:9},{adjustedMaxScore:7},
   {criteria:'(1)6分(2)2分'},{answer:'(1)甲(2)乙(2)丙'},{isComposition:true}]){
   const out=restore(change);assert.equal(out.documents[0].questions.length,1);
   assert.equal(partCoverage(out,parts).length,1);
 }
 assert.equal(partCoverage(restore({},[{...q,number:'二-8(1)'}]),parts).length,1);
});
