import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('限时作业查询收到已有作业后能渲染学号与列表行',async()=>{
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const start=source.indexOf('  function resetBatchReview(){');
  const end=source.indexOf('  async function deleteGroups',start);
  assert.ok(start>=0&&end>start);
  const elements=new Map();
  const element=()=>({value:'',disabled:false,children:[],classList:{toggle(){}},
    setAttribute(){},append(...children){this.children.push(...children);},replaceChildren(){this.children=[];}});
  const $=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
  const node=(tag,text='',className='')=>Object.assign(element(),{tag,textContent:text,className});
  const state={searchPage:1,searchTotal:0,searchPageSize:10,selectedBatches:new Set(),roster:[],poll:null,batch:null,detailGroupId:null};
  let data={page:1,pageSize:10,total:1,items:[{id:'group-1',batchId:'batch-1',groupNo:1,
    paperTitle:'限时作业',studentName:'示例学生',studentNumber:'25',createdAt:'2026-12-03T10:00:00Z',
    status:'ready',hasIncompleteResults:true,scoringState:'review'}]};
  $('timed-search-batch').value='11111111-1111-4111-8111-111111111111';
  let requestedPath='';
  let opened=null;
  const refresh=new Function('$','api','base','state','node','status','selectedDeleteButton','clearInterval','setInterval',
    'document','reportError','showBatch','deleteGroups','workLabel','english',source.slice(start,end)+' return refresh;')(
    $,async path=>{requestedPath=path;return data;},()=>'/classes/demo/timed-homework',state,node,value=>value,()=>{},()=>{},()=>0,
    {activeElement:null},()=>{},async(...args)=>{opened=args;},()=>{},'限时作业',false);
  await refresh();
  assert.match(requestedPath,/batchId=11111111-1111-4111-8111-111111111111/);
  const [header,row]=$('timed-batches').children;
  assert.equal(row.className,'timed-batch');
  assert.deepEqual(row.children[3].children.map(b=>b.textContent),['详情','试卷分析','删除']);
  assert.equal($('timed-batch-review').disabled,true);
  assert.equal(row.children[1].textContent,'1');
  assert.match(row.children[2].children[0].textContent,/学号 25/);
  assert.match(row.children[2].children[1].textContent,/自动评分存在缺口/);
  assert.equal(header.children[2].children[1].textContent,'batch-1');
  assert.equal(header.children[3].textContent,'查询本批');
  row.children[3].children[0].onclick();
  assert.deepEqual(opened,['batch-1',true,'group-1']);
  assert.equal($('timed-search-page-input').value,'1');
  assert.equal($('timed-search-page-input').max,'1');
  const first=data.items[0];
  data.items=[first,{...first,id:'group-2',groupNo:2},{...first,id:'group-3',batchId:'batch-2'}];
  await refresh();
  assert.deepEqual($('timed-batches').children.map(el=>el.className),
    ['batch-heading','timed-batch','timed-batch','batch-heading','timed-batch']);
  const actions=[];
  Object.assign($('timed-search-form'),{
    reset(){actions.push('clear');$('timed-search-batch').value='';},
    requestSubmit(){actions.push($('timed-search-batch').value);}
  });
  $('timed-search-batch').focus=()=>actions.push('focus');
  $('timed-batches').children[3].children[3].onclick();
  assert.deepEqual(actions,['clear','batch-2','focus']);
  state.searchPage=2;data={...data,items:[first],page:2,total:21};
  await refresh();
  assert.equal($('timed-batches').children[1].children[1].textContent,'11');
  state.submittedBatchId='batch-1';
  Object.assign(data.items[0],{status:'failed',groupingPending:true});
  await refresh();assert.match($('timed-progress').textContent,/尚未逐份批改/);
  state.submittedBatchId='batch-2';$('timed-progress').textContent='已选择新文件';
  await refresh();assert.equal($('timed-progress').textContent,'已选择新文件');
});

test('列表序号跨页连续，详情只加载点击的作业',async()=>{
  const html=await fs.readFile(new URL('../src/grading/timed-homework.html',import.meta.url),'utf8');
  assert.match(html,/<section id="timed-detail"[^>]* hidden>/);
  assert.match(html,/id="timed-detail-close"/);
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const begin=source.indexOf('  function renderScaleNotices(');
  const end=source.indexOf('  function groupIdentity(',begin);
  assert.ok(begin>=0&&end>begin);
  const elements=new Map();
  const el=()=>({hidden:true,children:[],append(...items){this.children.push(...items);},
    replaceChildren(){this.children=[];},scrollIntoView(){this.scrolled=true;}});
  const $=id=>{if(!elements.has(id))elements.set(id,el());return elements.get(id);};
  const node=(tag,text='',className='')=>({...el(),tag,textContent:text,className});
  const state={batch:null,detailGroupId:null,openGroups:new Set(),photoPages:new Map()};
  const groups=[{id:'first',groupNo:1,status:'ready'},{id:'second',groupNo:2,status:'ready'}];
  let requests=0;
  const showBatch=new Function('$','api','base','state','node','status','clearPrivateImages','renderGroup','english',
    source.slice(begin,end)+'return showBatch;')(
    $,async()=>{requests++;return {id:'batch',groups,createdAt:'2026-12-11T00:00:00Z',references:[]};},
    ()=>'/classes/demo/timed-homework',state,node,value=>value,()=>{},group=>({groupId:group.id}),false);
  await showBatch('batch');
  assert.equal(requests,0,'未点击列表详情时不请求批次');
  assert.equal($('timed-detail').hidden,true);
  await showBatch('batch',true,'second');
  assert.equal(requests,1);
  assert.equal($('timed-detail').hidden,false);
  assert.deepEqual($('timed-detail-body').children.map(item=>item.groupId).filter(Boolean),['second']);
  assert.equal(state.detailGroupId,'second');
  assert.equal($('timed-detail-title').textContent,'作业详情 · 第 2 组');
  await showBatch('batch',false);
  assert.deepEqual($('timed-detail-body').children.map(item=>item.groupId).filter(Boolean),['second']);
});

test('查询页号可跳转且按接口页大小判断下一页',async()=>{
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const start=source.indexOf("  $('timed-search-prev').onclick=");
  const end=source.indexOf("  $('timed-delete-selected').onclick=",start);
  assert.ok(start>=0&&end>start);
  const elements=new Map();
  const $=id=>{if(!elements.has(id))elements.set(id,{value:'',click(){this.onclick();}});return elements.get(id);};
  const state={searchPage:1,searchPageSize:20,searchTotal:45};
  let refreshes=0,warning='';
  new Function('$','state','refresh','reportError','notice',source.slice(start,end))(
    $,state,async()=>{refreshes++;},()=>{},text=>{warning=text;});
  $('timed-search-next').onclick();
  assert.equal(state.searchPage,2);
  $('timed-search-page-input').value='3';$('timed-search-jump').onclick();
  assert.equal(state.searchPage,3);
  $('timed-search-page-input').value='4';$('timed-search-jump').onclick();
  assert.equal(state.searchPage,3);
  assert.equal($('timed-search-page-input').value,'3');
  assert.match(warning,/1 至 3/);
  assert.equal(refreshes,2);
});

test('批次入口仅完整命中且有待审题时可用，编辑和过期响应清除授权状态',async()=>{
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const elements=new Map(),state={},started=[];
  const $=id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);};
  const batchId='11111111-1111-4111-abcd-111111111111';
  const actions=new Function('$','state','startManual','reportError',source.slice(
    source.indexOf('  function resetBatchReview(){'),source.indexOf('  async function refresh(){'))+
    'return {resetBatchReview,updateBatchReview};')($,state,id=>started.push(id),assert.fail);
  const button=$('timed-batch-review'),resume=$('timed-resume-review');
  const data={items:[{batchId,scoringState:'complete'}],batchReview:{batchId,pendingCount:2}};
  const ticket=actions.resetBatchReview();
  assert.equal(button.disabled,true);
  for(const [response,id] of [[data,null],[data,'other'],[{...data,items:[]},batchId],
    [{...data,batchReview:null},batchId],[{...data,batchReview:{batchId,pendingCount:0}},batchId]]){
    actions.updateBatchReview(response,id,ticket);
    assert.equal(button.disabled,true);
  }
  $('timed-search-batch').value=batchId.toUpperCase();
  actions.updateBatchReview(data,batchId.toUpperCase(),ticket);
  assert.equal(button.disabled,false);
  await button.onclick();
  assert.deepEqual(started,[batchId]);
  const fresh=actions.resetBatchReview();
  actions.updateBatchReview(data,batchId,ticket);
  assert.equal(button.disabled,true);
  actions.updateBatchReview({...data,batchReview:{batchId,pendingCount:0,resume:true}},batchId,fresh);
  assert.equal(button.disabled,true);
  assert.equal(resume.hidden,false);
  const html=await fs.readFile(new URL('../src/grading/timed-homework.html',import.meta.url),'utf8');
  assert.match(html,/>查询<\/button><button id="timed-batch-review"[^>]*disabled[^>]*>人工审核<\/button>/);
});

test('教师记录分值疑点只发送标准序号和题号，重读详情显示证据',async()=>{
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const fragment=source.slice(source.indexOf('  function renderScaleNotices('),source.indexOf('  async function showBatch('));
  const calls=[],node=(tag,text='')=>({tag,text,children:[],append(...items){this.children.push(...items);},
    setAttribute(){},replaceChildren(){this.children=[];}});
  const note={source:'teacher',message:'满分疑似互换'};
  const render=new Function('api','base','node',fragment+' return renderScaleNotices;')(
    async(...args)=>{calls.push(args);return {notices:[note]};},()=>'/classes/demo/timed-homework',node);
  const batch={id:'one',canonicalRubric:{documents:[{questions:[{number:'三2',maxScore:4},
    {number:'三3',maxScore:3},{number:'五',maxScore:30,isComposition:true}]}]}};
  const body=node('div');
  render(body,batch);
  const [a,b,submit]=body.children[1].children[2].children;
  assert.equal(a.children.length,3);
  assert.equal(submit.disabled,true);
  a.value=b.value='三2';a.onchange();assert.equal(submit.disabled,true);
  b.value='三3';b.onchange();assert.equal(submit.disabled,false);
  await submit.onclick();
  assert.deepEqual(calls,[['/classes/demo/timed-homework/batches/one/scale-notices','POST',
    {documentIndex:0,numbers:['三2','三3']}]]);
  assert.equal(body.children[0].children[0].text,note.message);
  assert.equal(submit.disabled,true);
});

test('批改与账号页面的静态控件标识唯一，展开按钮指向有效区域',async()=>{
  const dir=new URL('../src/grading/',import.meta.url);
  for(const name of (await fs.readdir(dir)).filter(name=>name.endsWith('.html'))){
    const html=await fs.readFile(new URL(name,dir),'utf8');
    const ids=new Set();
    for(const [,id] of html.matchAll(/\sid=["']([^"']+)["']/g)){
      assert.ok(!ids.has(id),name+' 重复 id '+id);
      ids.add(id);
    }
    for(const [,target] of html.matchAll(/\saria-controls=["']([^"']+)["']/g))
      for(const id of target.split(/\s+/))assert.ok(ids.has(id),name+' 缺少控件 '+id);
  }
});
