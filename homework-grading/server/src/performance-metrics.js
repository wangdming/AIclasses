import http from 'node:http';
import {Registry,Counter,Histogram,Gauge,collectDefaultMetrics} from '@prometheus-io/client';

// The scrape listener is loopback-only. No student, account or path value is a label.
export function createPerformanceMetrics({pool,admission,defaultMetrics=true}={}){
  const registry=new Registry();
  if(defaultMetrics)collectDefaultMetrics({register:registry,prefix:'grading_'});
  const requests=new Counter({name:'grading_http_requests_total',help:'Completed API requests',labelNames:['status','status_class'],registers:[registry]});
  requests.inc({status:'429',status_class:'4xx'},0);
  requests.inc({status:'500',status_class:'5xx'},0);
  const duration=new Histogram({name:'grading_http_request_duration_seconds',help:'API request duration in seconds',buckets:[.05,.1,.25,.5,1,2,5,10,30,120],registers:[registry]});
  const declaredBytes=new Counter({name:'grading_http_declared_request_bytes_total',help:'HTTP Content-Length bytes declared by clients; not verified received bytes',registers:[registry]});
  new Gauge({name:'grading_upload_active',help:'Active teacher multipart requests',registers:[registry],collect(){this.set(admission.snapshot().active);}});
  new Gauge({name:'grading_upload_limit',help:'Current API-process teacher upload limit',registers:[registry],collect(){this.set(admission.snapshot().globalLimit);}});
  new Gauge({name:'grading_pg_pool_waiting',help:'Requests waiting for a PostgreSQL pool connection',registers:[registry],collect(){this.set(pool.waitingCount);}});
  new Gauge({name:'grading_pg_pool_total',help:'Open PostgreSQL pool connections',registers:[registry],collect(){this.set(pool.totalCount);}});
  const middleware=(req,res,next)=>{
    const start=process.hrtime.bigint();let recorded=false;
    const record=()=>{
      if(recorded)return;recorded=true;
      requests.inc({status:String(res.statusCode),status_class:Math.floor(res.statusCode/100)+'xx'});
      duration.observe(Number(process.hrtime.bigint()-start)/1e9);
      const bytes=Number(req.get('content-length'));
      if(Number.isSafeInteger(bytes)&&bytes>=0)declaredBytes.inc(bytes);
    };
    res.once('finish',record);res.once('close',record);next();
  };
  const metrics=()=>registry.metrics();
  const listen=(port=8789)=>{
    const server=http.createServer(async(req,res)=>{
      if(req.url!=='/metrics'||req.method!=='GET'){res.writeHead(404).end();return;}
      try{res.writeHead(200,{'Content-Type':registry.contentType,'Cache-Control':'no-store'});res.end(await metrics());}
      catch{res.writeHead(503).end();}
    });
    server.listen(port,'127.0.0.1');
    return server;
  };
  return {middleware,metrics,listen};
}
