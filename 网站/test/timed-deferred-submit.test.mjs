import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
const part=(start,end)=>{
  const from=source.indexOf(start),to=source.indexOf(end,from);
  assert.ok(from>=0&&to>from);
  return source.slice(from,to);
};
const code=part('  function preview(){','  function uploadPhoto(')+
  part('  async function upload(){','  const selectedDeleteButton=')+
  part("  $('timed-files').onchange=preview;","  if(!english)$('timed-template-submit').onclick=");

function fixture({convert,english=false}={}){
  const state={classId:'class',files:[],sourceFiles:[]},calls=[],elements={};
  const $=id=>elements[id]??={files:[],textContent:''};
  const select=(key,...files)=>{
    const element=$('timed-'+key);
    element.files=files.map(name=>({name,size:2000}));
    element.onchange();
  };
  const bindings={english,state,$,crypto,base:()=>'/timed-homework',storage:()=>'batch',
    localStorage:{getItem:()=>null,setItem(){},removeItem(){}},
    performanceEvent:async stage=>{calls.push(stage);},
    performanceSpan:async(stage,details,fn)=>fn(),
    busy:()=>{calls.push('busy');},idle(){calls.push("idle");},notice(){},refresh(){},
    sha:async file=>{calls.push('hash');return 'b'.repeat(64);},
    prepareTimedPdf:async (file,hash,onProgress)=>{
      calls.push('pdf:'+file.name);
      if(convert)return convert(onProgress);
      return {jobId:'job',files:[{size:1000,fileName:'one.jpg',sha256:'a'.repeat(64)}]};
    },
    api:async(path,method,body)=>{
      calls.push(path);
      if(path.endsWith('/batches'))return {id:'batch'};
      if(!method)return {id:'batch',groups:[]};
    },
    attachPdfPhotos:async()=>{calls.push('attach');},
    uploadPhotos:async()=>{calls.push('photos');},
    uploadReference:async(id,file)=>{calls.push(file.name);},
    uploadBlankPaper:async()=>{calls.push('blank');}};
  const prepare=new Function(...Object.keys(bindings),code+' return prepareSources;')(...Object.values(bindings));
  const button=$('timed-upload');
  select('files','作业.pdf');
  select('references','标准.pdf');
  if(!english)select('blank-paper','底稿.pdf');
  return {$,select,button,state,calls,prepare};
}

test('语文选齐后、替换文件时均不上传，点击时仅提交最新选择一次',async()=>{
  const {calls,button,select,$}=fixture();
  select('files','新作业.pdf');
  assert.deepEqual(calls,[]);
  assert.equal(button.disabled,false);
  const running=button.onclick();
  assert.equal(button.disabled,true);
  assert.equal($('timed-class').disabled,true);
  await button.onclick();
  await running;
  assert.deepEqual(calls.filter(c=>!['busy','hash'].includes(c)),[
    'teacher_submit','pdf:新作业.pdf','/timed-homework/batches','/timed-homework/batches/batch',
    'attach','photos','标准.pdf','blank','/timed-homework/batches/batch/analyze']);
  assert.equal(button.disabled,true);
  assert.equal($('timed-class').disabled,false);
});

test('语文缺底稿或文件不合规时不能提交',async()=>{
  const cn=fixture();
  cn.select('blank-paper');
  assert.equal(cn.button.disabled,true);
  await cn.button.onclick();
  cn.select('blank-paper','底稿.pdf');
  cn.select('files','无效.docx');
  assert.equal(cn.button.disabled,true);
  assert.deepEqual(cn.calls,[]);
});

test('转换失败后保留选择，用户再次点击才重试，失败时不建批',async()=>{
  let attempts=0;
  const {button,calls,$}=fixture({convert:async()=>{
    if(++attempts===1)throw new Error('转图失败');
    return {jobId:'full',files:[{size:1000,fileName:'one.jpg',sha256:'a'.repeat(64)}]};
  }});
  await button.onclick();
  assert.equal(attempts,1);
  assert.equal(button.disabled,false);
  assert.match($('timed-precheck').textContent,/转图失败/);
  assert.ok(!calls.some(s=>s.includes('/batches')));
  await button.onclick();
  assert.equal(attempts,2);
  assert.ok(calls.at(-1).endsWith('/analyze'));
});

test('评分标准图片按文件名排序，混选文档在上传前拒绝',async()=>{
  const {select,button,calls,$,state}=fixture();
  const images=['标准-第10页.jpg','标准-第2页.jpg','标准-第1页.png'];
  select('references',...images);
  assert.deepEqual(state.referenceFiles.map(f=>f.name),images.slice().reverse());
  assert.match($('timed-progress').textContent,/3 张图片/);
  select('references',...images,'标准.pdf');
  assert.equal(button.disabled,true);
  assert.match($('timed-precheck').textContent,/不能混合选择/);
  assert.deepEqual(calls,[]);
});

test('点击后按服务端核验页序组成 42 份，缺一项时回到原分组流程',async()=>{
  const files=Array.from({length:84},(_,i)=>({number:i+1,verifiedGroupNo:Math.floor(i/2)+1,
    verifiedSequenceNo:i%2+1,size:10000,fileName:'page-'+(i+1)+'.jpg'}));
  const {state,prepare,calls}=fixture({convert:async()=>({jobId:'full',files})});
  assert.deepEqual(calls,[]);
  await prepare();
  assert.equal(state.files.length,84);
  for(const [i,item] of state.files.entries()){
    assert.equal(item.groupNo,Math.floor(i/2)+1);
    assert.equal(item.sequenceNo,i%2+1);
  }
  delete files[60].verifiedGroupNo;
  await prepare();
  assert.ok(state.files.every((item,i)=>item.groupNo===1&&item.sequenceNo===i+1));
});

test('转换期间进度显示在上传区，查询和审核可用，无提交蒙层，也不关闭已有审核',async()=>{
  let finish,started;
  const pending=new Promise(r=>{started=r;});
  const {$,state,button,calls}=fixture({convert:progress=>{
    progress(1,1,0,'upload','100% · 2 MiB/s');
    assert.match($('timed-progress').textContent,/100% · 2 MiB\/s/);
    progress(55,84,55,'server');
    started();
    return new Promise(resolve=>{finish=resolve;});
  }});
  const running=button.onclick();
  await pending;
  assert.match($('timed-progress').textContent,/55\/84 页，已生成 55 张.*保持本页打开/);
  assert.ok(!calls.includes('busy'));
  assert.equal(button.disabled,true);
  assert.equal($('timed-class').disabled,true);
  assert.ok(!$('timed-search-form').disabled);
  assert.ok(!$('timed-batch-review').disabled);
  state.searchTicket=Symbol();
  state.manual={batch:{id:'previous'}};
  $('timed-overlay-text').textContent='正在打开人工审核';
  await button.onclick();
  finish({jobId:'job',files:[{size:1000,fileName:'page.jpg',sha256:'a'.repeat(64)}]});
  await running;
  assert.equal(calls.filter(c=>c.endsWith('/analyze')).length,1);
  assert.ok(!calls.includes('busy')&&!calls.includes('idle'));
  assert.equal($('timed-overlay-text').textContent,'正在打开人工审核');
  assert.equal(state.manual.batch.id,'previous');
  assert.match($('timed-progress').textContent,/已提交/);
  assert.equal($('timed-class').disabled,false);
});

test('英语无底稿，按文件名提交两张标准且不传语文附件',async()=>{
  const {button,calls,select}=fixture({english:true});
  select('references','标准2.jpg','标准1.jpg');
  assert.equal(button.disabled,false);
  await button.onclick();
  assert.deepEqual(calls.slice(-3),['标准1.jpg','标准2.jpg','/timed-homework/batches/batch/analyze']);
  assert.ok(!calls.includes('blank'));
});
