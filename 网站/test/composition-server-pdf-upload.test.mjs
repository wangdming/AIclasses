import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const source=await fs.readFile(new URL('../src/grading/composition.js',import.meta.url),'utf8');
const start=source.indexOf('const hex=');
const end=source.indexOf('async function prepare(files)',start);
assert.ok(start>=0&&end>start);
const code=source.slice(start,end)+' return prepareServerCompositionPdf;';

test('作文 PDF 原件在服务端转图，同文件恢复不重复上传，改名另建任务',async()=>{
  const values=new Map(),calls=[];
  let nextId=0;
  const jobs=new Map();
  const feature={currentClassId:'test-class',base:async()=>'/api/v1/classes/test-class',
    headers:()=>({Authorization:'Bearer test'})};
  const localStorage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),
    removeItem:key=>values.delete(key)};
  const api=async(route,options={})=>{
    calls.push([options.method||'GET',route]);
    if(route==='/composition-imports/derived-pdf-conversions'&&options.method==='POST'){
      const id=`job-${++nextId}`;
      jobs.set(id,{id,status:'uploading',sourceSha256:JSON.parse(options.body).sha256,
        receivedChunks:[],chunkCount:1});
      return {id};
    }
    const id=route.split('/').at(-1);
    if(route.endsWith('/complete')){
      const job=jobs.get(route.split('/').at(-2));
      job.status='done';
      job.pages=[{fingerprint:'a'.repeat(40)}];
      return job;
    }
    return jobs.get(id);
  };
  const fetch=async(route,options)=>{
    calls.push([options.method,route]);
    const id=route.split('/').at(-3);
    jobs.get(id).receivedChunks=[0];
    return {ok:true};
  };
  const prepare=new Function('feature','localStorage','api','crypto','fetch','FormData',
    'setTimeout',code)(feature,localStorage,api,globalThis.crypto,fetch,FormData,callback=>callback());
  const makeFile=name=>Object.assign(new Blob([new Uint8Array(1000)],{type:'application/pdf'}),{name});
  const first=await prepare(makeFile('甲.pdf'));
  assert.deepEqual(first.prepared,[{fingerprint:'a'.repeat(40)}]);
  assert.equal(calls.filter(([method,route])=>method==='POST'&&route.endsWith('/chunks/0')).length,1);
  await prepare(makeFile('甲.pdf'));
  assert.equal(nextId,1);
  assert.equal(calls.filter(([method,route])=>method==='POST'&&route.endsWith('/chunks/0')).length,1);
  await prepare(makeFile('乙.pdf'));
  assert.equal(nextId,2);
});
