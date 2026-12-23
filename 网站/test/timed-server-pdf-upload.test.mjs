import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
const start=source.indexOf('  const pdfStorage='),end=source.indexOf('  async function privateImage(',start);
assert.ok(start>=0&&end>start);
const code=source.slice(start,end)+' return prepareTimedPdf;';
const hash='a'.repeat(64),jobId='123e4567-e89b-42d3-a456-426614174000';

function fixture({subject="english",faults=[],count=1,done=[],failComplete=false,chunkBytes}={}){
  let clock=0;const waits=[];
  const values=new Map(),calls=[];let polls=0,completed=false;
  const state={classId:'123e4567-e89b-42d3-a456-426614174001'};
  const localStorage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),
    removeItem:key=>values.delete(key)};
  const api=async(route,method='GET',body)=>{calls.push([method,route,body]);
    if(method==='POST'&&route.endsWith('/derived-pdf-conversions'))return {id:jobId,status:'uploading'};
    if(method==='POST'&&route.endsWith('/complete')){completed=true;if(failComplete)throw new TypeError("network");return {id:jobId,status:'queued'};}
    if(!completed)return {id:jobId,status:'uploading',sourceSha256:hash,chunkCount:count,chunkBytes,receivedChunks:[...done]};
    polls++;
    return polls===1?{id:jobId,status:'processing',sourceSha256:hash,sourcePages:3,progress:1,outputPages:2}:
      {id:jobId,status:'done',sourceSha256:hash,sourcePages:3,progress:3,outputPages:5,
        pages:[{fileName:'作业-第001页.jpg',size:500,sha256:'b'.repeat(64),sourcePage:1,regionIndex:1}]};};
  class XHR{
    upload={};
    open(method,route){this.route=route;}
    getResponseHeader(){return null;}
    send(form){
      const index=Number(this.route.split('/').pop()),fault=faults.shift();
      calls.push(['POST',this.route,form.get('file').size]);
      clock+=1000;this.upload.onprogress({lengthComputable:true,total:2,loaded:1});
      if(fault==='lost'){done.push(index);return this.onerror();}
      if(fault==='offline')return this.onerror();
      if(fault==='abort')return this.onabort();
      this.status=fault?.status||200;
      this.responseText=fault?.body??JSON.stringify({index});
      if(!fault)done.push(index);
      this.onload();
    }
  }
  const prepare=new Function('state','root','base','subject','localStorage','api',
    'requestHeaders','XMLHttpRequest','FormData','setTimeout','sha','performance',code)(state,'/grading-api/api/v1',
    ()=>'/classes/'+state.classId+'/timed-homework',subject,localStorage,api,()=>({}),XHR,
    FormData,(callback,ms)=>{waits.push(ms);callback();},async()=> 'c'.repeat(64),{now:()=>clock});
  return {prepare,calls,values,waits};
}

test('PDF 原件只上传一次，转换在服务端轮询，重选同文件可恢复',async()=>{
  const {prepare,calls}=fixture(),file=new File([new Uint8Array(1000)],'作业.pdf',
    {type:'application/pdf'});
  const progress=[];
  const first=await prepare(file,hash,(...args)=>progress.push(args),()=>true);
  assert.equal(first.jobId,jobId);assert.equal(first.files.length,1);
  assert.equal(calls.filter(call=>call[0]==='POST'&&call[1].endsWith('/derived-pdf-conversions')).length,1);
  assert.equal(calls.filter(call=>call[0]==='POST'&&call[1].endsWith('/chunks/0')).length,1);
  assert.equal(calls.filter(call=>call[0]==='GET').length,3);
  assert.ok(progress.some(call=>call[3]==='server'));
  await prepare(file,hash,()=>{},()=>true);
  assert.equal(calls.filter(call=>call[0]==='POST'&&call[1].endsWith('/derived-pdf-conversions')).length,1);
});

test('连续选择相同 PDF 时两份衍生照片分别挂入批次',async()=>{
  const start=source.indexOf('  async function attachPdfPhotos(');
  const end=source.indexOf('  async function uploadReference(',start);
  assert.ok(start>=0&&end>start);
  const state={files:[
    {pdfJobId:jobId,pdfSourceIndex:0,sequenceNo:1,groupNo:1},
    {pdfJobId:jobId,pdfSourceIndex:0,sequenceNo:2,groupNo:1},
    {pdfJobId:jobId,pdfSourceIndex:1,sequenceNo:3,groupNo:1},
    {pdfJobId:jobId,pdfSourceIndex:1,sequenceNo:4,groupNo:1}
  ]};
  const calls=[],progress={textContent:''};
  const attach=new Function('state','api','base','$',source.slice(start,end)+
    ' return attachPdfPhotos;')(state,async(_route,_method,body)=>{calls.push(body);},
    ()=>'/timed-homework',()=>progress);
  const complete=new Set();
  await attach({id:'batch-a'},complete);
  assert.deepEqual(calls,[
    {batchId:'batch-a',firstSequenceNo:1},
    {batchId:'batch-a',firstSequenceNo:3}
  ]);
  assert.equal(complete.size,4);
});

const mib=1024*1024,sourceFile=new File([new Uint8Array(2*mib+71)],'试卷.pdf');
const blocks=calls=>calls.filter(x=>x[1].includes('/chunks/'));
test('语文按 1 MiB 续传，网关 400 复查，回执丢失不重发，完成不重复提交',async()=>{
  const {prepare,calls,waits}=fixture({subject:'chinese',chunkBytes:mib,count:3,done:[0],
    faults:[{status:400,body:''},'lost'],failComplete:true});
  const log=[];
  await prepare(sourceFile,hash,(...args)=>log.push(args[4]));
  assert.equal(calls[0][2].chunkBytes,mib);
  assert.deepEqual(blocks(calls).map(x=>[x[1].slice(-1),x[2]]),[['1',mib],['1',mib],['2',71]]);
  assert.deepEqual(waits.slice(0,2),[1000,2000]);
  assert.equal(calls.filter(x=>x[1].endsWith('/complete')).length,1);
  assert.ok(log.some(x=>/74\.9%.*KiB\/s.*预计剩余 2 秒/.test(x)));
  assert.ok(log.some(x=>/100%.*校验原件/.test(x)));
});
test('六次重试后停止并保留会话，重选原件不会创建重复会话',async()=>{
  const {prepare,calls,waits,values}=fixture({faults:Array(7).fill('offline')});
  await assert.rejects(prepare(sourceFile,hash,()=>{}),/保留成功分块/);
  assert.deepEqual(waits,[1000,2000,4000,8000,16000,30000]);
  assert.equal(blocks(calls).length,7);
  assert.equal(values.size,1);
  await prepare(sourceFile,hash,()=>{});
  assert.equal(calls.filter(x=>x[0]==='POST'&&x[1].endsWith('/derived-pdf-conversions')).length,1);
});
test('结构化错误、权限失败和主动取消不盲重试',async()=>{
  for(const fault of [{status:400,body:'{"error":"校验错误"}'},{status:401},{status:422},'abort']){
    const {prepare,calls}=fixture({faults:[fault]});
    await assert.rejects(prepare(sourceFile,hash,()=>{}));
    assert.equal(blocks(calls).length,1);
  }
});
test('旧版语文未提供分块大小时按 8 MiB 兼容',async()=>{
  const {prepare,calls,values}=fixture({subject:'chinese'});
  await prepare(sourceFile,hash,()=>{});
  assert.equal(blocks(calls)[0][2],sourceFile.size);
  assert.equal(values.size,1);
});
