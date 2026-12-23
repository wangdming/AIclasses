import fs from 'node:fs/promises';
import crypto from 'node:crypto';

let inflightCalls=0;
export const timedInflightCalls=()=>inflightCalls;
export function beginTimedModelCall(){inflightCalls++;return ()=>{inflightCalls=Math.max(0,inflightCalls-1);};}

export async function timedWorkerResource(){
  let availableBytes=null;
  try{const mem=await fs.readFile('/proc/meminfo','utf8');
    const kb=Number(mem.match(/^MemAvailable:\s+(\d+) kB/m)?.[1]);
    if(Number.isFinite(kb))availableBytes=kb*1024;
  }catch{}
  return {rssBytes:process.memoryUsage().rss,availableBytes,inflightCalls};
}

export function timedPerformanceReporter({request,token,batchId,jobId,groupId=null,
  releaseHash}){
  const common={batchId,jobId,groupId,releaseHash};
  async function event(stage,phase,fields={}){
    if(!batchId)return false;
    try{
      await request('/timed-homework/worker/performance-events',token,{method:'POST',
        headers:{'Content-Type':'application/json'},timeoutMs:2000,maxAttempts:1,
        body:JSON.stringify({id:crypto.randomUUID(),...common,stage,phase,
          clientAt:new Date().toISOString(),...fields})});
      return true;
    }catch(error){console.error('限时作业性能事件提交失败：'+error.message);return false;}
  }
  async function span(stage,fields,run){
    const started=process.hrtime.bigint(),startedAt=new Date().toISOString();
    await event(stage,'start',fields);
    try{const result=await run();await event(stage,'end',{
      ...fields,status:'ok',clientAt:startedAt,clientFinishedAt:new Date().toISOString(),
      durationMs:Math.round(Number(process.hrtime.bigint()-started)/1e6)});return result;}
    catch(error){await event(stage,'end',{
      ...fields,status:'failed',errorCode:'other',clientAt:startedAt,
      clientFinishedAt:new Date().toISOString(),
      durationMs:Math.round(Number(process.hrtime.bigint()-started)/1e6)});throw error;}
  }
  return {event,span};
}
