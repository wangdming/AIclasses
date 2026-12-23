import {workerSampler} from './worker-capacity.js';
import crypto from 'node:crypto';

const agentIdPattern=/^[a-z][a-z0-9_]{1,63}$/;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const errors=new Set(['auth','network','rate_limit','timeout','unsupported_model','invalid_output','other']);
const bad=(message,status=422)=>Object.assign(new Error(message),{status});
const rows=(db,sql,args=[])=>db.query(sql,args).then(result=>result.rows);

export function mountAgentControl(app,{db,isWorker}){
  const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
    if(!error.status)console.error('agent control route failed',error);
    res.status(error.status||500).json({error:error.status?error.message:'Agent 管理暂不可用'});
  });
  // The selected platform-admin role is already checked by the identity router.
  app.get('/api/v1/admin/ai/agents',wrap(async(_req,res)=>{
    const [config,catalog,validations,heartbeat]=await Promise.all([
      rows(db,'SELECT agent_id,revision,activated_at,updated_at FROM ai_agent_runtime_config WHERE id=1'),
      rows(db,'SELECT agent_id,display_name,provider,model_id,enabled,verified_at FROM ai_agent_catalog ORDER BY agent_id'),
      rows(db,'SELECT id,agent_id,status,error_code,created_at,completed_at FROM ai_agent_validation_jobs ORDER BY created_at DESC LIMIT 10'),
      rows(db,"SELECT agent_id,seen_at,seen_at>now()-interval '40 seconds' AS online FROM ai_agent_worker_heartbeat WHERE id=1")
    ]);
    res.json({config:config[0]||null,agents:catalog,validations,worker:heartbeat[0]||null});
  }));
  app.post('/api/v1/admin/ai/agents/selection',wrap(async(req,res)=>{
    const agentId=req.body?.agentId;
    if(typeof agentId!=='string'||!agentIdPattern.test(agentId))throw bad('Agent 标识无效');
    const [agent]=await rows(db,'SELECT agent_id FROM ai_agent_catalog WHERE agent_id=$1 AND enabled=true',[agentId]);
    if(!agent)throw bad('Agent 不可选',409);
    const [current]=await rows(db,'SELECT agent_id,activated_at FROM ai_agent_runtime_config WHERE id=1');
    if(current?.agent_id===agentId&&current.activated_at)return res.json({alreadyActive:true});
    const pending=await rows(db,"SELECT 1 FROM ai_agent_validation_jobs WHERE status IN ('queued','processing') LIMIT 1");
    if(pending.length)throw bad('已有 Agent 验证任务，请等待结果',409);
    const id=crypto.randomUUID();
    try{await db.query('INSERT INTO ai_agent_validation_jobs(id,agent_id,requested_by) VALUES($1,$2,$3)',
      [id,agentId,req.account.account_id]);}
    catch(error){if(error.code==='23505')throw bad('已有 Agent 验证任务，请等待结果',409);throw error;}
    res.status(202).json({validationId:id,status:'queued'});
  }));

  app.use('/api/v1/worker/agents',(req,res,next)=>isWorker(req)?next():
    res.status(403).json({error:'仅工作进程可访问'}));
  workerSampler(app,db,wrap);
  app.get('/api/v1/worker/agents/config',wrap(async(_req,res)=>{
    const [config]=await rows(db,'SELECT agent_id,revision,activated_at FROM ai_agent_runtime_config WHERE id=1');
    if(!config)throw bad('Agent 配置不存在',503);
    res.json({agentId:config.agent_id,revision:config.revision,ready:!!config.activated_at});
  }));
  app.post('/api/v1/worker/agents/heartbeat',wrap(async(req,res)=>{
    const agentId=req.body?.agentId;
    if(typeof agentId!=='string'||!agentIdPattern.test(agentId))throw bad('Agent 标识无效');
    const [config]=await rows(db,'SELECT agent_id FROM ai_agent_runtime_config WHERE id=1');
    if(agentId!==config?.agent_id)throw bad('Agent 配置已切换，请重新读取',409);
    await db.query(`INSERT INTO ai_agent_worker_heartbeat(id,agent_id,seen_at) VALUES(1,$1,now())
      ON CONFLICT(id) DO UPDATE SET agent_id=excluded.agent_id,seen_at=excluded.seen_at`,[agentId]);
    res.json({ok:true});
  }));
  app.get('/api/v1/worker/agents/validations/next',wrap(async(_req,res)=>{
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const job=(await client.query(`SELECT id,agent_id FROM ai_agent_validation_jobs
        WHERE status='queued' OR (status='processing' AND claimed_at<now()-interval '20 minutes')
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
      if(job)await client.query("UPDATE ai_agent_validation_jobs SET status='processing',claimed_at=now() WHERE id=$1",[job.id]);
      await client.query('COMMIT');
      res.json({job:job?{id:job.id,agentId:job.agent_id}:null});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.post('/api/v1/worker/agents/validations/:id/result',wrap(async(req,res)=>{
    if(!uuidPattern.test(req.params.id)||typeof req.body?.ok!=='boolean')throw bad('Agent 验证结果无效');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const [job]=(await client.query('SELECT * FROM ai_agent_validation_jobs WHERE id=$1 FOR UPDATE',[req.params.id])).rows;
      if(!job||job.status!=='processing')throw bad('Agent 验证任务状态无效',409);
      if(req.body.ok){
        const [before]=(await client.query('SELECT agent_id FROM ai_agent_runtime_config WHERE id=1 FOR UPDATE')).rows;
        await client.query(`UPDATE ai_agent_runtime_config SET agent_id=$1,revision=revision+1,
          activated_at=now(),updated_at=now(),updated_by=$2 WHERE id=1`,[job.agent_id,job.requested_by]);
        await client.query('UPDATE ai_agent_catalog SET verified_at=now() WHERE agent_id=$1',[job.agent_id]);
        await client.query(`INSERT INTO ai_agent_runtime_events
          (id,validation_job_id,old_agent_id,new_agent_id,requested_by) VALUES($1,$2,$3,$4,$5)`,
          [crypto.randomUUID(),job.id,before?.agent_id||null,job.agent_id,job.requested_by]);
      }
      await client.query("UPDATE ai_agent_validation_jobs SET status=$2,error_code=$3,completed_at=now() WHERE id=$1",
        [job.id,req.body.ok?'done':'failed',req.body.ok?null:errors.has(req.body.errorCode)?req.body.errorCode:'other']);
      await client.query('COMMIT');
      res.json({ok:true,activated:req.body.ok});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
}
