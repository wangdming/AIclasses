import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
test('英语入口共用整张上传、查看和教师核对，去除语文底稿及作文控件',async()=>{
  const read=name=>readFile(new URL('../src/grading/'+name,import.meta.url),'utf8');
  const html=await read('english-homework.html');
  assert.match(html,/data-homework-subject="english"/);
  for(const name of ['teacher-shell.js','timed-homework.js','timed-references','timed-files','timed-upload','timed-search-form','timed-image-dialog'])
    assert.ok(html.includes(name));
  assert.doesNotMatch(html,/功能重写中|timed-blank-paper|timed-essay-reference|timed-template-file/);
  assert.match(await read('teacher-shell.js'),/english-homework\.html/);
  assert.match(await read('timed-homework.js'),/'X-Homework-Subject':subject/);
});

const source=await readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
function node(tag,textContent='',className=''){
  let value="";
  return {get value(){return value;},set value(v){value=String(v);},tag,textContent,className,dataset:{},children:[],isConnected:true,
    append(...items){this.children.push(...items);},setAttribute(){},addEventListener(){}};
}
const all=element=>[element,...(element.children||[]).flatMap(all)];

test('英语首屏保留上传条件和筛选入口，按需展开说明、筛选和页码',async()=>{
  const html=await readFile(new URL('../src/grading/english-homework.html',import.meta.url),'utf8');
  for(const id of ['timed-files','timed-references'])
    assert.match(html,new RegExp('<input id="'+id+'"[^>]*required'));
  for(const id of ['timed-search-form','record-pages','timed-delete-selected'])
    assert.match(html,new RegExp('id="'+id+'"[^>]*hidden'));
  assert.match(html,/aria-controls="timed-search-form" aria-expanded="false"/);
  assert.match(html,/<summary>文件要求<\/summary>/);
  assert.match(html,/aria-controls="english-image-tools" aria-expanded="false"/);
});

test('按批审核重新核实当前批次，编辑筛选后仍能使用，迟到结果不能跨班开启审核',async()=>{
  const state={classId:'class1',searchTicket:Symbol()},calls=[],notes=[];
  const group={batchId:'abc',createdAt:'2026-12-11',paperTitle:'Unit 6'};
  const data={items:[group],batchReview:{batchId:'abc',pendingCount:2}};
  const code=source.slice(source.indexOf('  function englishBatchHeader('),source.indexOf('  async function refresh()'));
  const header=new Function('state','node','api','base','startManual','notice','reportError',code+'return englishBatchHeader;')(
    state,node,async path=>{assert.match(path,/search\?batchId=abc$/);return data;},()=>'/demo',
    id=>calls.push(id),note=>notes.push(note),error=>{throw error;});
  const action=summary=>all(header(group,summary)).find(n=>n.tag==='button');
  assert.equal(action({batchId:'abc',pendingCount:0}),undefined);
  assert.equal(action({batchId:'abc',pendingCount:0,resume:true}).textContent,'继续汇总');
  const review=action(null);
  state.searchTicket=Symbol();
  await review.onclick();assert.deepEqual(calls,['abc']);
  data.batchReview.batchId='other';await review.onclick();assert.equal(notes.length,1);
  data.batchReview.batchId='abc';
  const late=review.onclick();state.classId='class2';await late;
  await review.onclick();assert.deepEqual(calls,['abc']);assert.equal(review.disabled,false);
});

test('英语缺图保留待核，明确零分正常显示，修订与教师审定入口分开',()=>{
  const state={roster:[],batch:{id:'demo'},photoPages:new Map()};
  const report={englishVersion:'test',scoring:{fullScore:2,needsReview:true},
    pages:[{sequenceNo:1,questions:[{number:'1'}]}],
    questionScores:[{sequenceNo:1,questionIndex:0,questionNumber:'1',maxScore:1,awardedScore:0,
      studentAnswer:'B',referenceAnswer:'A',basis:'答案不符'},
    {sequenceNo:2,questionIndex:0,questionNumber:'2',maxScore:1,awardedScore:null,missingPhoto:true}]};
  const code=source.slice(source.indexOf('  function renderGroup(group)'),source.indexOf('  async function loadClass()'));
  const render=new Function('state','node','groupIdentity','visibleGroupingWarning','english','Option','displayBasis','correctness',
    code+'return renderGroup;')(state,node,()=>({}),()=>'',true,function(){},v=>v,()=> '错误');
  const controls=all(render({id:'g',groupNo:1,analysis:report,photos:[{sequenceNo:1}],questionScores:report.questionScores}));
  const labels=controls.map(c=>c.textContent).join(' ');
  assert.match(labels,/缺少照片，请核对 2/);
  assert.doesNotMatch(labels,/按未作答记 0 分|未提供照片的第/);
  assert.equal(controls.find(c=>c.className==='timed-score-editor').children[0].value,"0");
  assert.ok(controls.some(c=>c.tag==='details'&&c.className==='english-edit'&&!c.open));
  for(const text of ['保存核对','确认审定'])assert.ok(controls.some(c=>c.tag==='button'&&c.textContent===text));
});
