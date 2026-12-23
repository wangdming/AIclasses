import {monitorEventLoopDelay} from 'node:perf_hooks';

const buckets=[100,500,1000,2000,5000,30000,120000];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function metricRoute(path){
  return String(path||'/').split('/').map(segment=>
    uuid.test(segment)||/^\d+$/.test(segment)||/^[0-9a-f]{40,64}$/i.test(segment)?':id':
      segment.length>80?':value':segment).join('/');
}

export function createApiMetrics({clock=()=>process.hrtime.bigint(),pool=null,eventLoop=true}={}){
  const routes=new Map();
  const loop=eventLoop?monitorEventLoopDelay({resolution:20}):null;
  loop?.enable();
  const middleware=(req,res,next)=>{
    const start=clock();let recorded=false;
    const record=()=>{
      if(recorded)return;recorded=true;
      // Only framework route templates are allowed in metrics. Raw paths can
      // contain user-supplied text even when a request does not match a route.
      const template=typeof req.route?.path==='string'?metricRoute((req.baseUrl||'')+req.route.path):'unmatched';
      const key=req.method+' '+template;
      if(!routes.has(key)&&routes.size>=200)return;
      const item=routes.get(key)||{count:0,status:{},durationBuckets:Array(buckets.length+1).fill(0),declaredRequestBytes:0,responseBytes:0};
      const durationMs=Math.max(0,Number(clock()-start)/1e6);
      item.count++;
      const status=String(res.statusCode);item.status[status]=(item.status[status]||0)+1;
      const index=buckets.findIndex(bound=>durationMs<=bound);
      item.durationBuckets[index<0?buckets.length:index]++;
      const declared=Number(req.get('content-length'));
      if(Number.isSafeInteger(declared)&&declared>=0)item.declaredRequestBytes+=declared;
      const sent=Number(res.getHeader('content-length'));
      if(Number.isSafeInteger(sent)&&sent>=0)item.responseBytes+=sent;
      routes.set(key,item);
    };
    res.once('finish',record);res.once('close',record);next();
  };
  const snapshot=()=>({sinceProcessStart:true,bucketsMs:buckets,routes:Object.fromEntries(routes),
    process:{rssBytes:process.memoryUsage().rss,eventLoopP99Ms:loop?Math.round(loop.percentile(99)/1e6*100)/100:null,
      pgTotal:pool?.totalCount??null,pgIdle:pool?.idleCount??null,pgWaiting:pool?.waitingCount??null}});
  return {middleware,snapshot,close:()=>loop?.disable()};
}
