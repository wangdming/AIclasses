import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {createConfigurableDbPool} from './configurable-db-pool.js';
import {mountAdmin} from './admin.js';
import {mountIdentity} from './identity.js';
import {mountLegacyRoutes} from './legacy-routes.js';
import {mountClassWorkspaces} from './class-workspaces.js';
import {mountParentHomework} from './parent-homework.js';
import {mountAiControl} from './ai-control.js';
import {mountAgentControl} from './agent-control.js';
import {createApiMetrics} from './api-metrics.js';
import {createUploadAdmission} from './upload-admission.js';
import {createPerformanceMetrics} from './performance-metrics.js';
import {loadPerformanceConfig} from './performance-admin.js';
import {verifyGlobalSchema} from './schema-control.js';
import {timedLargeJsonRequest} from './timed-grouping.js';

const app=express(), port=Number(process.env.PORT||8788);
const dataDir=process.env.DATA_DIR||path.resolve('runtime');
const imageDir=path.join(dataDir,'images');
const origin=process.env.PUBLIC_ORIGIN||'https://school.example.org';
const workerPassword=process.env.GRADING_WORKER_PASSWORD, adminPassword=process.env.GRADING_ADMIN_PASSWORD, secret=process.env.SESSION_SECRET;
if(!workerPassword||workerPassword.length<32||!adminPassword||adminPassword.length<24||!secret||secret.length<32||!process.env.DATABASE_URL) throw new Error('DATABASE_URL、GRADING_WORKER_PASSWORD、GRADING_ADMIN_PASSWORD、SESSION_SECRET 未安全配置');
await fs.mkdir(imageDir,{recursive:true,mode:0o700});
const db=createConfigurableDbPool({connectionString:process.env.DATABASE_URL});
await verifyGlobalSchema(db);
app.disable('x-powered-by');
const apiMetrics=createApiMetrics({pool:db});
const uploadLimit=Number(process.env.TEACHER_UPLOAD_LIMIT??2);
if(!Number.isInteger(uploadLimit)||uploadLimit<0||uploadLimit>20)throw new Error('TEACHER_UPLOAD_LIMIT 须在 0—20 之间');
const uploadAdmission=createUploadAdmission({globalLimit:uploadLimit});
await loadPerformanceConfig(db,uploadAdmission,{emergencyDisabled:uploadLimit===0});
const performanceMetrics=createPerformanceMetrics({pool:db,admission:uploadAdmission});
app.use(apiMetrics.middleware);
app.use(performanceMetrics.middleware);
app.use((req,res,next)=>{
  const started=process.hrtime.bigint();
  const supplied=req.get('x-request-id')||'';
  const requestId=/^[a-f0-9]{32}$/i.test(supplied)?supplied:crypto.randomBytes(16).toString('hex');
  let recorded=false;
  res.set('X-Request-ID',requestId);
  const record=outcome=>{
    if(recorded)return;recorded=true;
    const durationMs=Number(process.hrtime.bigint()-started)/1e6;
    if(durationMs<3000)return;
    const route=req.path.replace(/[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}/gi,':id');
    console.warn(JSON.stringify({event:'slow_api',requestId,method:req.method,route,status:res.statusCode,outcome,durationMs:Math.round(durationMs)}));
  };
  res.once('finish',()=>record('completed'));
  res.once('close',()=>record('closed'));
  next();
});
const timedLargeJson=express.json({limit:'3mb'});
app.use((req,res,next)=>timedLargeJsonRequest(req.method,req.path)?
  timedLargeJson(req,res,next):next());
app.use(express.json({limit:'256kb'}));
app.use((req,res,next)=>{res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});next();});
const sign=value=>crypto.createHmac('sha256',secret).update(value).digest('base64url');
const equal=(a,b)=>{const aa=Buffer.from(String(a)),bb=Buffer.from(String(b));return aa.length===bb.length&&crypto.timingSafeEqual(aa,bb);};
function authed(req) {
  const bearer=/^Bearer (.+)$/.exec(req.get('authorization')||'');
  if(bearer) {
    const [stamp,mac]=bearer[1].split('.');
    if(stamp&&mac&&equal(mac,sign('worker-v2:'+stamp))&&Date.now()<Number(stamp)&&Number(stamp)-Date.now()<8*86400000) return true;
  }
  return false;
}
app.post('/api/v1/login',(_req,res)=>res.status(410).json({error:'共享口令工作台已隔离归档，请使用学校账号登录'}));
app.post('/api/v1/mini-login',(_req,res)=>res.status(410).json({error:'旧小程序共享口令已停用，请使用手机号登录'}));
app.post('/api/v1/worker/login',(req,res)=>{
  if(!equal(req.body?.password||'',workerPassword))return res.status(401).json({error:'工作进程未授权'});
  const stamp=String(Date.now()+7*86400000);
  res.json({token:stamp+'.'+sign('worker-v2:'+stamp),expiresAt:Number(stamp)});
});
app.post('/api/v1/logout',(req,res)=>{res.set('Set-Cookie','grading_session=; HttpOnly; Secure; SameSite=Strict; Path=/grading-api/api/v1; Max-Age=0');res.json({ok:true});});
mountIdentity(app,{db,origin,adminPassword,uploadAdmission});
mountParentHomework(app,{db,dataDir,origin,uploadAdmission});
mountAdmin(app,{db,secret,adminPassword,origin,imageDir,uploadAdmission,emergencyUploadDisabled:uploadLimit===0});
mountAiControl(app,{db,isWorker:authed});
mountAgentControl(app,{db,isWorker:authed});
mountClassWorkspaces(app,{db,dataDir,secret,origin,isWorker:authed,uploadAdmission});
app.get('/api/v1/worker/metrics',(req,res)=>authed(req)?res.json({...apiMetrics.snapshot(),uploads:uploadAdmission.snapshot()}):res.status(403).json({error:'仅工作进程可访问'}));
app.use('/api/v1',(req,res,next)=>{
  if(!authed(req)) return res.status(401).json({error:'请先登录'});
  if(!(/^\/jobs\/(next|[a-f0-9-]{36}\/(result|fail))$|^\/draft-jobs\/(next|[a-f0-9-]{36}\/(result|fail))$|^\/draft-imports\/jobs\/(next|[a-f0-9-]{36}\/(checkpoint|heartbeat|result|fail))$|^\/homework-design-jobs\/(next|[a-f0-9-]{36}\/(result|fail))$|^\/(pages|draft-pages)\/[a-f0-9-]{36}\/image$/.test(req.path))) return res.status(403).json({error:'旧工作台已隔离归档'});
  if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!req.get('authorization')&&req.get('origin')!==origin) return res.status(403).json({error:'请求来源无效'});
  next();
});
await mountLegacyRoutes(app,{db,imageDir,dataDir,secret});
app.get('/health',(_req,res)=>res.json({ok:true}));
app.use((error,_req,res,_next)=>fail(res,error));
const server=app.listen(port,'127.0.0.1',()=>console.log(`grading API listening on 127.0.0.1:${port}`));
performanceMetrics.listen(Number(process.env.PROMETHEUS_METRICS_PORT||8789));
server.requestTimeout=600000;
server.headersTimeout=600000;
server.timeout=600000;
