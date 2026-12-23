import fs from 'node:fs/promises';
import path from 'node:path';
import {freemem} from 'node:os';
import {readFileSync} from 'node:fs';

export function pdfAvailableMemory(read=readFileSync){
  if(process.platform!=='linux'&&read===readFileSync)return freemem();
  try{
    const kb=Number(/^MemAvailable:\s+(\d+) kB/m.exec(read('/proc/meminfo','utf8'))?.[1]);
    if(Number.isFinite(kb))return kb*1024;
  }catch{}
  return freemem();
}

// The on-disk job is authoritative. The queue only holds paths and loaders.
export function pdfExecutor({available=pdfAvailableMemory,minimum=0,retryMs=5000}={}){
  const pending=new Map();
  let active=null,wake;
  async function run(){
    if(active||!pending.size)return;
    if(available()<minimum){
      if(!wake){wake=setTimeout(()=>{wake=null;void run();},retryMs);wake.unref();}
      return;
    }
    const [key,fn]=pending.entries().next().value;
    pending.delete(key);active=key;
    try{await fn();}
    catch(error){console.error('PDF job pending recovery',error.code||'unknown');}
    finally{active=null;setImmediate(run);}
  }
  return {enqueue(key,fn){
    if(active===key||pending.has(key))return false;
    pending.set(key,fn);setImmediate(run);return true;
  },has:key=>active===key||pending.has(key)};
}
export const queue=pdfExecutor({minimum:512*1024**2});
const scanners=new Map();
export function recoverPdfJobs(dataDir,kind,handler,lifetimeMs){
  const base=path.join(dataDir,'class-images');
  let state=scanners.get(base);
  if(!state){
    const handlers=new Map();
    let scanning=false;
    const scan=async()=>{
      if(scanning)return;
      scanning=true;
      try{
        for(const classId of await fs.readdir(base).catch(()=>[])){
          if(!/^[0-9a-f-]{36}$/i.test(classId))continue;
          const dir=path.join(base,classId);
          for(const name of await fs.readdir(dir).catch(()=>[])){
            const file=path.join(dir,name);
            if(queue.has(file))continue;
            if(/^(?:timed|composition)-pdf-chunk-[0-9a-f-]{36}\.bin$|^mini-pdf-source-[0-9a-f-]{36}\.pdf$/.test(name)){
              const stat=await fs.stat(file).catch(()=>null);
              if(stat&&Date.now()-stat.mtimeMs>3600000)await fs.unlink(file).catch(()=>{});
              continue;
            }
            const kind=/^\.(timed|composition|mini)-pdf-[0-9a-f-]{36}$/.exec(name)?.[1];
            const config=handlers.get(kind);
            if(!config)continue;
            const job=await readJob(file).catch(()=>null);
            if(!job||queue.has(file))continue;
            if(Date.now()-job.createdAt>config.lifetimeMs){
              await fs.rm(file,{recursive:true,force:true}).catch(()=>{});
            }else if(['queued','processing'].includes(job.status)||job.cleanupPending)enqueuePdf(file,config.handler);
          }
        }
      }finally{scanning=false;}
    };
    const timer=setInterval(scan,300000);timer.unref();
    state={handlers,scan};scanners.set(base,state);
  }
  if(state.handlers.has(kind))return;
  state.handlers.set(kind,{handler,lifetimeMs});
  setImmediate(state.scan);
}
async function readJob(dir){
  const job=JSON.parse(await fs.readFile(path.join(dir,'job.json'),'utf8'));
  if(job.dir!==dir||job.source!==path.join(dir,'source.pdf'))throw Error('转换路径无效');
  return job;
}
export function enqueuePdf(dir,handler){
  return queue.enqueue(dir,async()=>{
    const job=await readJob(dir);
    if(job.outputReady&&(job.status==='processing'||job.cleanupPending))await finalizePdf(job);
    else if(['queued','processing'].includes(job.status))await handler(job);
  });
}

export function submitPdf(job,kind){
  const handlers=scanners.get(path.dirname(path.dirname(job.dir)))?.handlers;
  const fn=handlers?.get(kind)?.handler;
  if(fn)enqueuePdf(job.dir,fn);
}

// Commit the rendered page list before discarding a temporary source. A
// restart between cleanup and the final rename resumes without re-rendering.
async function saveProgress(job){
  const file=path.join(job.dir,'job.json');
  await fs.writeFile(file+'.complete',JSON.stringify(job),{mode:0o600});
  await fs.rename(file+'.complete',file);
}
export async function finalizePdf(job,{remove=fs.rm,save=saveProgress}={}){
  if(!job.outputReady){
    await save({...job,status:'processing',outputReady:true});
    job.outputReady=true;
  }
  let cleanupPending=false;
  for(const [file,options] of [[path.join(job.dir,'work'),{recursive:true,force:true}],[job.source,{force:true}]]){
    try{await remove(file,options);}
    catch{cleanupPending=true;}
  }
  // Failure here must leave the durable checkpoint, never enter conversion
  // failure cleanup and never remove the page files.
  try{
    await save({...job,status:'done',cleanupPending});
    Object.assign(job,{status:'done',cleanupPending});
  }catch(error){
    console.error('PDF completion pending recovery',error.code||'unknown');
  }
}
