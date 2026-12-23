import test from 'node:test';
import assert from 'node:assert/strict';
import {omittedEssay,exemptEssay} from '../src/timed-essay-absence.js';
import {locationGaps} from '../src/timed-chinese-policy.js';
import {recordDecision,manualQueue,prepareDecisions} from '../src/timed-manual-review.js';
import {normalizeTimedScores} from '../src/timed-score.js';

const headingOnlyBlank='e'.repeat(64);
function fixture(){
  const blank={sha256:headingOnlyBlank,pageCount:2};
  const rubric={documents:[{questions:[{number:'五',maxScore:30,isComposition:true}]}]};
  const row={sequenceNo:2,questionIndex:0,questionNumber:'五',maxScore:30,awardedScore:0,isComposition:true,
    studentAnswer:'本页未见作文正文，未填写',needsReview:true,basis:'未写习作',marginalNotes:[]};
  const report={blankLayout:{complete:true,pages:[1,2].map(printedPage=>({printedPage,hasEssayBodySpace:false}))},templateAlignment:{sha256:headingOnlyBlank,pageMode:'whole-v1',templatePages:2,
    pages:[1,2].map(n=>({sequenceNo:n,printedPage:n,method:'verified_orb_sequence',inliers:180,
      coverage:.5,inlierRatio:.43,answerZones:n===2?{'五1':[{}]}:{}}))},
    pages:[{sequenceNo:1,printedPage:1,questions:[]},{sequenceNo:2,printedPage:2,
      questions:[{number:'五',prompt:'习作',printed:{kind:'essay',continuesNextSheet:false,headingOnly:true},studentAnswer:'未作答（本页未见）'}]}],
    questionScores:[row],locationGaps:[{sequenceNo:2,questionIndex:0,questionNumber:'五'}]};
  const group={id:'g',group_no:1,analysis:report,status:'ready'};
  return {group,report,row,blank,rubric,check:()=>omittedEssay(report,report.questionScores,blank,rubric,2)};
}
test('完整底稿只有习作题干，明确未交计零，保留满分，免作答定位和旁批',()=>{
  for(const awarded of [null,0]){
    const {report,check,row}=fixture();
    row.awardedScore=awarded;
    assert.equal(check(),row);
    const {items,summary}=normalizeTimedScores(report.pages,[row],{completePaper:true,hasReference:true,omitted:check()});
    assert.equal(exemptEssay(items[0]),true);
    assert.equal(summary.awardedScore,0);assert.equal(summary.fullScore,30);
    assert.equal(items[0].needsReview,false);
    assert.deepEqual(locationGaps(items,report,[],1),[]);
    assert.equal(exemptEssay({...items[0],awardedScore:1}),false);
    assert.equal(exemptEssay({...items[0],studentAnswer:'文字'}),false);
  }
});
test('缺页、未核版式、正文、歧义、重复、错位与非零分都不允许自动豁免',()=>{
  for(const change of [
    f=>f.blank.sha256='other',f=>f.report.blankLayout.pages[1].hasEssayBodySpace=true,f=>f.report.blankLayout.complete=false,
    f=>f.report.pages[0].unreadable=true,f=>f.report.pages.pop(),f=>f.report.missingPrintedPages=[3],
    f=>f.row.studentAnswer='作文正文有字',f=>f.row.basis='可能另纸提交',f=>f.row.awardedScore=3,
    f=>f.row.offTopic=true,f=>f.row.marginalNotes=[{}],f=>f.report.pages[1].questions[0].studentAnswer='正文',
    f=>f.report.questionScores.push({...f.row}),f=>f.row.questionNumber='四',f=>f.rubric.documents=[],
    f=>f.report.crossPageContinuations=[{sequenceNo:2}],f=>f.report.templateAlignment.pages[1].coverage=.1]){
    const f=fixture();change(f);assert.equal(f.check(),null,change.toString());
  }
  const {report,row}=fixture();row.essayOmitted=true;
  assert.equal(exemptEssay(normalizeTimedScores(report.pages,[row],{hasReference:true}).items[0]),false);
});
test('旧批次同题只问一次，人工确认保留历史，不接受错误分值或伪造免定位',()=>{
  for(const needsReview of [false,true]){
    const {group,row,report}=fixture();row.needsReview=needsReview;
    report.pages[0].unreadable=true;
    const {pending}=manualQueue([group]);
    assert.equal(pending.length,1);assert.equal(pending[0].canConfirmOmission,true);
    const body={...pending[0],text:'确认未交',score:0,essayOmitted:true};
    assert.throws(()=>recordDecision(group,{...body,score:3},'t'));
    report.manualAudit=recordDecision(group,body,'t');
    assert.equal(recordDecision(group,body,'t'),null);
    assert.equal(manualQueue([group]).pending.length,0);
    assert.ok(exemptEssay(prepareDecisions(group).questionScores[0]));
    assert.equal(row.essayOmitted,undefined);
  }
  const {group,row}=fixture();row.isComposition=false;
  const target=manualQueue([group]).pending.find(t=>!t.locationOnly);
  assert.throws(()=>recordDecision(group,{...target,text:'未交',score:0,essayOmitted:true},'t'));
});
test('有另纸提示、底稿仅作文题签，教师可以确认，机器不能据此免定位',()=>{
  const {report,group,check,row}=fixture();
  const q=report.pages[1].questions[0];
  q.printed.continuesNextSheet=true;
  report.pages[0].unreadable=true;
  q.studentAnswer='';row.studentAnswer='未填写；本页只见征稿题干，未见学生作文正文。';row.needsReview=false;
  assert.equal(check(),null);
  const [target]=manualQueue([group]).pending;
  assert.equal(target.canConfirmOmission,true);
  assert.ok(!target.locationOnly);
  report.manualAudit=recordDecision(group,{...target,text:'核实未另交',score:0,essayOmitted:true},'t');
  assert.equal(exemptEssay(prepareDecisions(group).questionScores[0]),true);
  assert.equal(row.essayOmitted,undefined);
  assert.equal(check(),null);
});
test('换纸可能性不能掩盖手写痕迹、正文区、缺页或遮挡',()=>{
  for(const change of [
    (q,p)=>q.studentAnswer='学生正文片段',(q,p)=>q.uncertainty='正文被截断',
    (q,p)=>q.uncertainty='作文处有笔迹',(q,p)=>p.missingPrintedPages=[2],
    (q,p)=>p.blankLayout.pages[1].hasEssayBodySpace=true,
    (q,p)=>q.printed.continuesNextSheet=undefined]){
    const {report,group,check}=fixture();
    const q=report.pages[1].questions[0];q.printed.continuesNextSheet=true;change(q,report);
    assert.equal(check(),null);
    assert.equal(manualQueue([group]).pending.some(t=>t.canConfirmOmission),false);
  }
});
test('仅见印刷横线的限定表述可供教师核实，不能泛匹配真实作答',()=>{
  for(const phrase of ['未填写（本页只见作文题干及要求，未见作文正文）',
    '未填写（本页只见“五 活动征稿”题干及习作要求，未见本页作文正文）。','未填写（本张只见“六 活动征稿”题干及印刷横线，未见习作正文）',
    '未填写。本页只见习作题干，未见作文正文或续写。','未填写（本页仅见第七题题干，未见习作正文）']){
    const {report,group,check,row}=fixture();
    report.pages[1].questions[0].printed.continuesNextSheet=true;
    row.studentAnswer=phrase;
    assert.equal(check(),null);
    assert.equal(manualQueue([group]).pending[0].canConfirmOmission,true);
    row.studentAnswer=phrase+'下方有手写内容';
    assert.equal(manualQueue([group]).pending.some(t=>t.canConfirmOmission),false);
  }
});

import {essayMode,declaredOmission,checkEssaySubmission} from '../src/timed-essay-absence.js';
test('本批未交声明要求同版、末页、无正文、唯一作文且无冲突',()=>{
  const {report,blank,rubric,row}=fixture(),check=mode=>declaredOmission(mode,report,blank,rubric,2);
  const q=report.pages[1].questions[0];q.printed.continuesNextSheet=true;
  assert.equal(check('none'),row);
  for(const mode of ['auto','included','partial'])assert.equal(check(mode),null);
  assert.throws(()=>essayMode('fake','chinese'));
  assert.equal(essayMode('none','english'),'auto');
  q.studentAnswer='正文第一行';assert.equal(check('none'),null);
  q.studentAnswer='';report.blankLayout.pages[0].hasEssayBodySpace=true;assert.equal(check('none'),null);
  const conflict={...row,awardedScore:22,needsReview:false};
  checkEssaySubmission([conflict],'none');assert.ok(conflict.needsReview);assert.equal(conflict.awardedScore,22);
});

test('无定位缺口也可核实纯题签。另有正文、已交声明、缺失证据不能批量跳过',()=>{
  const {group,row,report}=fixture();
  row.needsReview=false;report.locationGaps=[];
  for(const text of ['未填写（本页只见习作题干，未见手写作文正文）','未填写（本页只见作文题干，未见正文）。']){
    row.studentAnswer=text;
    assert.equal(manualQueue([group]).pending[0].canConfirmOmission,true);
    row.studentAnswer+='另有正文';assert.equal(manualQueue([group]).pending.length,0);
  }
  row.studentAnswer='未填写';report.essaySubmission='included';
  assert.equal(manualQueue([group]).pending[0].individualOnly,true);
  report.pages.at(-1).questions[0].studentAnswer='正文片段';
  assert.equal(manualQueue([group]).pending.length,0);
});
test('仅题签的描述变体和可能后续页分别进入批量和单份，不推断已确认',()=>{
 const {report,group,row,check}=fixture(),q=report.pages[1].questions[0];
 q.studentAnswer='未填写（本页题目下未见手写作文）';
 assert.equal(manualQueue([group]).pending[0].individualOnly,false);
 row.studentAnswer='未填写（本页仅见第五题题干，其下未见作文正文或方格；无法确认是否有后续页。）';
 const t=manualQueue([group]).pending[0];
 assert(t.canConfirmOmission&&t.individualOnly&&!t.requiresPlacement);
 assert.equal(check(),null);
 q.studentAnswer+='另有正文';assert(!manualQueue([group]).pending.some(t=>t.canConfirmOmission));
});
test('仅题签的未填写说明交由教师确认，涉及后续页须单独核对',()=>{
  for(const text of ['未填写；本页只见习作题干，未见作文正文或正文书写区。',
    '未填写（本页只见“征稿”习作要求，未见手写作文正文）','未填写（本页未见明确作文正文）',
    '未填写（本页只有习作题干，未见作文正文）','未填写；本页只见活动征稿题干，未见作文正文',
    '未填写（本页未见作答）','未填写独立习作正文']){
    const {group,row,check}=fixture();
    row.studentAnswer=text;
    const task=manualQueue([group]).pending[0];
    assert(task.canConfirmOmission&&!task.requiresPlacement);
    assert.equal(check(),null);
    for(const extra of ['另有手写正文','已交另纸','遮挡','疑似正文']){
      row.studentAnswer=text+extra;
      assert(!manualQueue([group]).pending.some(t=>t.canConfirmOmission));
    }
  }
  const {group,row,check}=fixture();
  row.studentAnswer='未填写（本页第五题题干下未见习作正文；是否另有后续作文页无法确认）';
  const task=manualQueue([group]).pending[0];
  assert(task.individualOnly&&task.canConfirmOmission);
  assert.equal(check(),null);
});
