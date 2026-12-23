import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('限时作业先由教师保存逐题核对，再明确审定',async()=>{
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const start=source.indexOf('  function renderGroup(group){'),end=source.indexOf('  async function loadClass()',start);
  assert.ok(start>=0&&end>start);
  const element=(tag,text='',className='')=>{let value='';return {tag,textContent:text,className,children:[],
    get value(){return value;},set value(next){value=String(next);},
    checked:false,disabled:false,open:false,dataset:{},classList:{toggle(){}},
    append(...children){this.children.push(...children);},setAttribute(){},addEventListener(){},
    insertBefore(child,before){this.children.splice(this.children.indexOf(before),0,child);}};};
  const node=element,groupId='22222222-2222-4222-8222-222222222222',calls=[];
  const report={pages:[{sequenceNo:1,questions:[{number:'一1',studentAnswer:'甲'}]}],
    questionScores:[{sequenceNo:1,questionIndex:0,questionNumber:'一1',studentAnswer:'甲',
      referenceAnswer:'甲',basis:'答对给2分',maxScore:2,awardedScore:2,needsReview:false,isComposition:false}],
    confirmedErrors:[],pendingItems:[],outputIssues:[],scoring:{fullScore:2,awardedScore:2,needsReview:false}};
  const group={id:groupId,groupNo:1,status:'ready',paperTitle:'单元练习',studentId:'student',
    identityDecision:{studentId:'student',number:'14',name:'示例学生'},analysis:report,
    photos:[1,2,3].map(sequenceNo=>({sequenceNo,fileName:'第'+sequenceNo+'页',imageUrl:'/image',markedImageUrl:'/marked'})),
    questionScores:report.questionScores};
  const state={openGroups:new Set(),photoPages:new Map(),roster:[{id:'student',number:'14',name:'示例学生'}],
    batch:{id:'batch',references:[{fileName:'评分标准.pdf'}]}};
  const renderGroup=new Function('node','state','groupIdentity','visibleGroupingWarning','status','correctness',
    'openImage','api','base','showBatch','notice','reportError','window','Option','english','displayBasis',source.slice(start,end)+'return renderGroup;')(
    node,state,g=>({studentId:g.studentId,number:'14',name:'示例学生'}),()=>'',value=>value,()=> '正确',
    ()=>{},async(path,method,body)=>{calls.push({path,method,body});return {ok:true};},()=>'/classes/demo/timed-homework',
    async()=>{},()=>{},()=>{},{confirm:()=>true},function(label,value){this.label=label;this.value=value;},false,value=>value);
  const card=renderGroup(group);
  const descendants=root=>[root,...(root?.children||[]).flatMap(descendants)];
  const controls=descendants(card);
  const navigation=controls.find(item=>item.tag==='nav');
  const pageSections=controls.filter(item=>item.tag==='section'&&item.className==='timed-page-result');
  assert.equal(pageSections.length,3);
  assert.equal(navigation.children[0].textContent,'上一页');
  assert.equal(navigation.children[1].textContent,'第 1 / 3 页');
  assert.equal(navigation.children[2].textContent,'下一页');
  assert.deepEqual(pageSections.map(item=>item.hidden),[false,true,true]);
  navigation.children[2].onclick();
  assert.deepEqual(pageSections.map(item=>item.hidden),[true,false,true]);
  navigation.children[3].value='3';navigation.children[4].onclick();
  assert.deepEqual(pageSections.map(item=>item.hidden),[true,true,false]);
  assert.equal(state.photoPages.get(groupId),2);
  assert.ok(controls.some(item=>item.textContent==='教师核对得分'),'翻页后逐题核对控件仍在同一 DOM 中');
  const unresolved=structuredClone(report);
  unresolved.questionScores[0].awardedScore=null;
  unresolved.questionScores[0].needsReview=true;
  unresolved.scoring={fullScore:2,awardedScore:null,provisionalScore:1,needsReview:true};
  const unresolvedControls=descendants(renderGroup({...group,id:'33333333-3333-4333-8333-333333333333',
    analysis:unresolved,questionScores:unresolved.questionScores,finalScore:null}));
  const unresolvedTotal=unresolvedControls.find(item=>item.tag==='label'&&item.textContent==='总分');
  assert.equal(unresolvedTotal?.children[0]?.value,'','有待核题时不能把暂算分显示为正式总分');
  assert.ok(unresolvedControls.some(item=>item.textContent==='暂算 1 / 100 分，逐题待核，尚非最终总分')===false,
    '只有可信的 100 分标准才能展示百分制暂算分');
  unresolved.scoring.fullScore=100;
  const percentControls=descendants(renderGroup({...group,id:'44444444-4444-4444-8444-444444444444',
    analysis:unresolved,questionScores:unresolved.questionScores,finalScore:null}));
  assert.ok(percentControls.some(item=>item.textContent==='暂算 1 / 100 分，逐题待核，尚非最终总分'));
  assert.ok(controls.some(item=>item.textContent==='参考答案：甲'));
  assert.ok(controls.some(item=>item.textContent==='评分依据：答对给2分'));
  const save=controls.find(item=>item.tag==='button'&&item.textContent==='保存逐题核对');
  const approve=controls.find(item=>item.tag==='button'&&item.textContent==='确认教师审定');
  assert.ok(save);assert.ok(approve);
  await save.onclick();
  assert.equal(calls[0].method,'PATCH');assert.match(calls[0].path,/\/review$/);
  assert.equal(calls[0].body.result.questionScores[0].awardedScore,2);
  await approve.onclick();
  assert.equal(calls[1].method,'POST');assert.match(calls[1].path,/\/approve$/);
});
