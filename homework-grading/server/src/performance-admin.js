import {capacitySnapshot,workerSettings} from './worker-capacity.js';
import crypto from 'node:crypto';

const ranges={hour:{seconds:3600,step:30},sixHours:{seconds:21600,step:120},day:{seconds:86400,step:300},week:{seconds:604800,step:1800}};
const expressions={
  rps:'sum(rate(grading_http_requests_total[5m]))',
  p95:'histogram_quantile(0.95, sum by (le) (rate(grading_http_request_duration_seconds_bucket[5m])))',
  errorRatio:'sum(rate(grading_http_requests_total{status_class="5xx"}[5m])) / clamp_min(sum(rate(grading_http_requests_total[5m])), 0.000001)',
  rejected:'sum(rate(grading_http_requests_total{status="429"}[5m]))',
  rss:'grading_process_resident_memory_bytes',
  cpu:'rate(grading_process_cpu_seconds_total[5m])',
  eventLoop:'grading_nodejs_eventloop_lag_seconds',
  pgWaiting:'grading_pg_pool_waiting',
  uploads:'grading_upload_active',
  hostCpu:'100 * (1 - avg(rate(node_cpu_seconds_total{job="host",mode="idle"}[5m])))',
  hostMemory:'100 * (1 - node_memory_MemAvailable_bytes{job="host"} / node_memory_MemTotal_bytes{job="host"})',
  hostReceive:'8 * rate(node_network_receive_bytes_total{job="host",device="eth0"}[5m]) / 1000000',
  hostTransmit:'8 * rate(node_network_transmit_bytes_total{job="host",device="eth0"}[5m]) / 1000000',
  hostDisk:'100 * (1 - node_filesystem_avail_bytes{job="host",mountpoint="/"} / node_filesystem_size_bytes{job="host",mountpoint="/"})',
  up:'up{job="grading_api"}',hostUp:'up{job="host"}'
};

export function validatePerformanceConfig(body){
  const globalLimit=body?.uploadGlobalLimit,perTeacherLimit=body?.uploadPerTeacherLimit,revision=body?.revision;
  if(!Number.isInteger(globalLimit)||globalLimit<1||globalLimit>4||!Number.isInteger(perTeacherLimit)||perTeacherLimit<1||perTeacherLimit>2||perTeacherLimit>globalLimit||!Number.isInteger(revision)||revision<1)
    throw Object.assign(new Error('上传并发范围为全站 1—4、每位教师 1—2，且每位教师不得超过全站'),{status:422});
  return {globalLimit,perTeacherLimit,revision};
}

export async function loadPerformanceConfig(db,admission,{emergencyDisabled=false}={}){
  await db.query('INSERT INTO performance_runtime_config(id) VALUES (1) ON CONFLICT (id) DO NOTHING');
  const {rows:[row]}=await db.query('SELECT * FROM performance_runtime_config WHERE id=1');
  if(!emergencyDisabled)admission.setLimits(row.upload_global_limit,row.upload_per_teacher_limit);
  db.setMaxConnections?.(row.db_pool_max);
  return row;
}

async function queryPrometheus(expression,range){
  const end=Math.floor(Date.now()/1000),start=end-range.seconds;
  const url=new URL('http://127.0.0.1:9090/api/v1/query_range');
  url.searchParams.set('query',expression);url.searchParams.set('start',start);url.searchParams.set('end',end);url.searchParams.set('step',range.step);
  const response=await fetch(url,{signal:AbortSignal.timeout(3500)});
  if(!response.ok)throw new Error('Prometheus query failed');
  const json=await response.json();
  if(json.status!=='success')throw new Error('Prometheus query failed');
  return (json.data?.result||[]).flatMap(item=>item.values||[]).map(([time,value])=>[Number(time),Number.isFinite(Number(value))?Number(value):null]);
}

export function mountPerformanceAdmin(app,{db,admission,emergencyDisabled=false}={}){
  const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
    if(!error.status)console.error('performance admin failed',error.message);
    res.status(error.status||503).json({error:error.status?error.message:'监控数据暂不可用'});
  });
  workerSettings(app,db,wrap);
  app.get('/api/v1/admin/performance',wrap(async(req,res)=>{
    const range=ranges[req.query.range||'day'];
    if(!range)throw Object.assign(new Error('时间范围无效'),{status:422});
    const [{rows:[config]},{rows:[worker]}]=await Promise.all([
      db.query('SELECT worker_lanes,upload_global_limit,upload_per_teacher_limit,db_pool_max,revision,updated_at FROM performance_runtime_config WHERE id=1'),
      db.query('SELECT seen_at FROM ai_agent_worker_heartbeat WHERE id=1')
    ]);
    const series={};let failed=0;
    const entries=Object.entries(expressions);
    for(let i=0;i<entries.length;i+=5){
      const settled=await Promise.allSettled(entries.slice(i,i+5).map(async([key,expression])=>[key,await queryPrometheus(expression,range)]));
      for(const outcome of settled){if(outcome.status==='fulfilled'){const [key,points]=outcome.value;series[key]=points;}else failed++;}
    }
    const monitoring=failed===entries.length?'unavailable':failed?'partial':!series.up?.some(([,value])=>value===1)||!series.hostUp?.some(([,value])=>value===1)?'stale':'online';
    const capacity=await capacitySnapshot(db).catch(()=>({live:null,forecast:[]}));
    res.json({capacity:{...capacity,target:config.worker_lanes??capacity.live?.lanes??null},monitoring,range:req.query.range||'day',series,
      config:{uploadGlobalLimit:config.upload_global_limit,uploadPerTeacherLimit:config.upload_per_teacher_limit,dbPoolMax:config.db_pool_max,revision:config.revision,updatedAt:config.updated_at,emergencyDisabled},
      live:admission.snapshot(),workerSeenAt:worker?.seen_at||null,
      dbPool:{active:db.activeCount,total:db.totalCount,idle:db.idleCount,waiting:db.waitingCount},
      fixed:{agentConcurrency:capacity.live?.fresh?capacity.live.lanes:null,imageRenderConcurrency:1},asOf:new Date().toISOString()});
  }));
  app.put('/api/v1/admin/performance/config',wrap(async(req,res)=>{
    if(emergencyDisabled)throw Object.assign(new Error('服务端应急开关已关闭上传准入，请先恢复服务配置'),{status:409});
    const {globalLimit,perTeacherLimit,revision}=validatePerformanceConfig(req.body);
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const {rows:[before]}=await client.query('SELECT upload_global_limit,upload_per_teacher_limit,revision FROM performance_runtime_config WHERE id=1 FOR UPDATE');
      if(before.revision!==revision)throw Object.assign(new Error('设置已被其他管理员更新，请刷新后重试'),{status:409});
      const {rows:[after]}=await client.query(`UPDATE performance_runtime_config SET upload_global_limit=$1,upload_per_teacher_limit=$2,revision=revision+1,updated_at=now() WHERE id=1 RETURNING upload_global_limit,upload_per_teacher_limit,revision,updated_at`,[globalLimit,perTeacherLimit]);
      await client.query('INSERT INTO performance_config_events(id,actor_id,before_state,after_state) VALUES ($1,$2,$3,$4)',[crypto.randomUUID(),req.account.account_id,JSON.stringify(before),JSON.stringify(after)]);
      await client.query('COMMIT');
      admission.setLimits(after.upload_global_limit,after.upload_per_teacher_limit);
      res.json({ok:true,config:{uploadGlobalLimit:after.upload_global_limit,uploadPerTeacherLimit:after.upload_per_teacher_limit,revision:after.revision,updatedAt:after.updated_at}});
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }));
  app.put('/api/v1/admin/performance/db-pool',wrap(async(req,res)=>{
    const max=Number(req.body?.dbPoolMax),revision=Number(req.body?.revision);
    if(!Number.isInteger(max)||max<1||max>50||!Number.isInteger(revision)||revision<1)
      throw Object.assign(new Error('数据库连接池上限须为 1—50 的整数'),{status:422});
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const {rows:[before]}=await client.query('SELECT db_pool_max,revision FROM performance_runtime_config WHERE id=1 FOR UPDATE');
      if(before.revision!==revision)throw Object.assign(new Error('设置已被其他管理员更新，请刷新后重试'),{status:409});
      const {rows:[after]}=await client.query('UPDATE performance_runtime_config SET db_pool_max=$1,revision=revision+1,updated_at=now() WHERE id=1 RETURNING db_pool_max,revision,updated_at',[max]);
      await client.query('INSERT INTO performance_config_events(id,actor_id,before_state,after_state) VALUES ($1,$2,$3,$4)',[crypto.randomUUID(),req.account.account_id,JSON.stringify(before),JSON.stringify(after)]);
      await client.query('COMMIT');
      db.setMaxConnections(max);
      res.json({ok:true,config:{dbPoolMax:max,revision:after.revision,updatedAt:after.updated_at}});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
}
