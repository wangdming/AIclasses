import crypto from 'node:crypto';
import {getUsageDimensions} from './usage-dimensions.js';
import {getUsageOwner} from './usage-ownership.js';
import {getUserFeatureUsage,parseUserFeatureFilter} from './usage-user-features.js';

const modelIdPattern=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const taskKeyPattern=/^[a-z][a-z0-9_]{1,63}$/;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const efforts=new Set(['none','minimal','low','medium','high','xhigh','max']);
const jobKinds=new Set(['single_page','draft_import','draft_polish','composition_import','composition_score','timed_grouping','timed_homework','timed_blank_template','homework_design','student_profile','student_practice','model_probe']);
const errorCodes=new Set(['auth','network','rate_limit','timeout','unsupported_model','invalid_output','other']);
const bad=(message,status=422)=>Object.assign(new Error(message),{status});
const rows=(db,sql,args=[])=>db.query(sql,args).then(result=>result.rows);
const integer=(value,max=2147483647)=>Number.isInteger(value)&&value>=0&&value<=max;
const safeError=value=>errorCodes.has(value)?value:'other';

export function normalizeCatalog(models){
  if(!Array.isArray(models)||models.length<1||models.length>2000)throw bad('模型目录数量无效');
  const seen=new Set();
  return models.map(item=>{
    if(!item||typeof item!=='object'||typeof item.id!=='string'||!modelIdPattern.test(item.id)||
      typeof item.owned_by!=='string'||item.owned_by.length>128||
      item.created!=null&&!integer(item.created,9999999999)||seen.has(item.id))throw bad('模型目录内容无效');
    seen.add(item.id);
    return {id:item.id,ownedBy:item.owned_by,created:item.created??null};
  });
}

export function validateUsage(data){
  if(!data||typeof data.id!=='string'||!uuidPattern.test(data.id)||!jobKinds.has(data.jobKind)||
    data.jobId!=null&&!uuidPattern.test(data.jobId)||
    data.classId!=null&&!uuidPattern.test(data.classId)||
    typeof data.modelId!=='string'||!modelIdPattern.test(data.modelId)||data.agentId!=null&&(!modelIdPattern.test(data.agentId))||!efforts.has(data.reasoningEffort)||
    !['completed','failed'].includes(data.status)||!integer(data.durationMs)||
    !['inputTokens','cachedInputTokens','outputTokens'].every(key=>data[key]==null||integer(data[key]))||
    data.taskKey!=null&&!taskKeyPattern.test(data.taskKey)||
    data.attemptNo!=null&&(!integer(data.attemptNo,1000)||data.attemptNo<1)||
    data.promptHash!=null&&!/^[a-f0-9]{64}$/.test(data.promptHash)||
    data.workerVersion!=null&&!(typeof data.workerVersion==='string'&&/^[a-zA-Z0-9@._-]{1,100}$/.test(data.workerVersion))||
    data.requestStartedAt!=null&&Number.isNaN(Date.parse(data.requestStartedAt))||
    data.responseFinishedAt!=null&&Number.isNaN(Date.parse(data.responseFinishedAt))||
    data.imageCount!=null&&!integer(data.imageCount,100)||
    data.imageBytes!=null&&!integer(data.imageBytes,2500000000))
    throw bad('用量记录格式无效');
  return {...data,errorCode:data.status==='failed'?safeError(data.errorCode):null};
}

export function mountAiControl(app,{db,isWorker}){
  const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
    if(!error.status)console.error('ai control route failed',error);
    res.status(error.status||500).json({error:error.status?error.message:'AI 管理暂不可用'});
  });
  // /api/v1/admin has already checked the selected platform-admin role and request origin.
  app.get('/api/v1/admin/ai/overview',wrap(async(_req,res)=>{
    const [config,models,sync,pending]=await Promise.all([
      rows(db,'SELECT model_id,reasoning_effort,revision,updated_at FROM ai_runtime_config WHERE id=1'),
      rows(db,'SELECT id,owned_by,api_created_at,available,last_seen_at,verified_at FROM ai_model_catalog ORDER BY available DESC,id LIMIT 2000'),
      rows(db,'SELECT status,item_count,error_code,created_at FROM ai_model_sync_runs ORDER BY created_at DESC LIMIT 1'),
      rows(db,"SELECT id,model_id,reasoning_effort,status,error_code,created_at,completed_at FROM ai_model_validation_jobs ORDER BY created_at DESC LIMIT 10")
    ]);
    res.json({config:config[0],models,sync:sync[0]||null,validations:pending});
  }));
  app.get('/api/v1/admin/ai/usage',wrap(async(req,res)=>{
    const days=Number(req.query.days||30);
    if(!Number.isInteger(days)||days<1||days>90)throw bad('用量日期范围须为 1 至 90 天');
    const [totals,daily]=await Promise.all([
      rows(db,`SELECT count(*)::int AS requests,count(*) FILTER(WHERE status='completed')::int AS completed,
        count(*) FILTER(WHERE status='failed')::int AS failed,
        sum(input_tokens)::bigint AS input_tokens,
        sum(cached_input_tokens)::bigint AS cached_input_tokens,
        sum(output_tokens)::bigint AS output_tokens,
        sum(duration_ms)::bigint AS duration_ms,
        count(*) FILTER(WHERE input_tokens IS NULL OR output_tokens IS NULL)::int AS missing_token_records
        FROM ai_usage_records WHERE created_at>=now()-$1::int*interval '1 day'`,[days]),
      rows(db,`SELECT (created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,model_id,job_kind,
        count(*)::int AS requests,count(*) FILTER(WHERE status='failed')::int AS failed,
        sum(input_tokens)::bigint AS input_tokens,
        sum(cached_input_tokens)::bigint AS cached_input_tokens,
        sum(output_tokens)::bigint AS output_tokens,
        sum(duration_ms)::bigint AS duration_ms,
        count(*) FILTER(WHERE input_tokens IS NULL OR output_tokens IS NULL)::int AS missing_token_records
        FROM ai_usage_records WHERE created_at>=now()-$1::int*interval '1 day'
        GROUP BY day,model_id,job_kind ORDER BY day DESC,model_id,job_kind LIMIT 500`,[days])
    ]);
    res.json({days,totals:totals[0],daily,asOf:new Date().toISOString(),scope:'this_application'});
  }));
  app.get('/api/v1/admin/ai/usage-dimensions',wrap(async(req,res)=>{
    const days=Number(req.query.days||30);
    if(!Number.isInteger(days)||days<1||days>90)throw bad('用量日期范围须为 1 至 90 天');
    res.json({days,dimensions:await getUsageDimensions(db,days),asOf:new Date().toISOString(),note:'仅在打开页面时只读聚合；旧任务缺创建者或 Agent 标识时归入未归属，不推断到某位教师。'});
  }));
  app.get('/api/v1/admin/ai/usage-user-features',wrap(async(req,res)=>{
    const filter=parseUserFeatureFilter(req.query);
    res.json(await getUserFeatureUsage(db,filter));
  }));
  app.post('/api/v1/admin/ai/model-selection',wrap(async(req,res)=>{
    const modelId=req.body?.modelId,reasoningEffort=req.body?.reasoningEffort;
    if(typeof modelId!=='string'||!modelIdPattern.test(modelId)||!efforts.has(reasoningEffort))throw bad('模型或推理强度无效');
    const current=(await rows(db,'SELECT model_id,reasoning_effort FROM ai_runtime_config WHERE id=1'))[0];
    if(current?.model_id===modelId&&current?.reasoning_effort===reasoningEffort)return res.json({alreadyActive:true});
    if(modelId!==current?.model_id&&!(await rows(db,'SELECT 1 FROM ai_model_catalog WHERE id=$1 AND available=true',[modelId])).length)
      throw bad('该模型不在最近成功同步的可用目录中',409);
    const pending=(await rows(db,"SELECT 1 FROM ai_model_validation_jobs WHERE status IN ('queued','processing') LIMIT 1"));
    if(pending.length)throw bad('已有模型验证任务，请等待结果',409);
    const id=crypto.randomUUID();
    try{await db.query('INSERT INTO ai_model_validation_jobs(id,model_id,reasoning_effort,requested_by) VALUES($1,$2,$3,$4)',
      [id,modelId,reasoningEffort,req.account.account_id]);}
    catch(error){if(error.code==='23505')throw bad('已有模型验证任务，请等待结果',409);throw error;}
    res.status(202).json({validationId:id,status:'queued'});
  }));

  app.use('/api/v1/worker/ai', (req,res,next)=>isWorker(req)?next():res.status(403).json({error:'仅工作进程可访问'}));
  app.get('/api/v1/worker/ai/config',wrap(async(_req,res)=>{
    const [config]=await rows(db,'SELECT model_id,reasoning_effort,revision FROM ai_runtime_config WHERE id=1');
    if(!config)throw bad('模型配置不存在',503);
    res.json({modelId:config.model_id,reasoningEffort:config.reasoning_effort,revision:config.revision});
  }));
  app.get('/api/v1/worker/ai/prompts/:taskKey',wrap(async(req,res)=>{
    const taskKey=req.params.taskKey;
    if(!taskKeyPattern.test(taskKey))throw bad('任务标识无效');
    const [prompt]=await rows(db,`SELECT v.task_key,v.version,v.title,v.prompt_text,v.sha256,
      v.validation_status,v.output_contract,b.revision
      FROM ai_prompt_bindings b JOIN ai_prompt_versions v ON v.id=b.prompt_id
      WHERE b.task_key=$1`,[taskKey]);
    if(!prompt)throw bad('任务提示词未配置',404);
    res.json({taskKey:prompt.task_key,version:prompt.version,title:prompt.title,
      text:prompt.prompt_text,sha256:prompt.sha256,validationStatus:prompt.validation_status,
      outputContract:prompt.output_contract,revision:prompt.revision});
  }));
  app.post('/api/v1/worker/ai/catalog',wrap(async(req,res)=>{
    const models=normalizeCatalog(req.body?.models),client=await db.connect();
    try{
      await client.query('BEGIN');
      await client.query('UPDATE ai_model_catalog SET available=false');
      for(const item of models)await client.query(`INSERT INTO ai_model_catalog(id,owned_by,api_created_at,available)
        VALUES($1,$2,$3,true) ON CONFLICT(id) DO UPDATE SET owned_by=excluded.owned_by,
        api_created_at=excluded.api_created_at,available=true,last_seen_at=now()`,
        [item.id,item.ownedBy,item.created]);
      await client.query("INSERT INTO ai_model_sync_runs(id,status,item_count) VALUES($1,'ok',$2)",[crypto.randomUUID(),models.length]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    res.json({ok:true,count:models.length});
  }));
  app.post('/api/v1/worker/ai/catalog-failure',wrap(async(req,res)=>{
    await db.query("INSERT INTO ai_model_sync_runs(id,status,error_code) VALUES($1,'failed',$2)",
      [crypto.randomUUID(),safeError(req.body?.errorCode)]);
    res.json({ok:true});
  }));
  app.get('/api/v1/worker/ai/validations/next',wrap(async(_req,res)=>{
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const job=(await client.query(`SELECT id,model_id,reasoning_effort FROM ai_model_validation_jobs
        WHERE status='queued' OR (status='processing' AND claimed_at<now()-interval '20 minutes')
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
      if(job)await client.query("UPDATE ai_model_validation_jobs SET status='processing',claimed_at=now() WHERE id=$1",[job.id]);
      await client.query('COMMIT');
      res.json({job:job?{id:job.id,modelId:job.model_id,reasoningEffort:job.reasoning_effort}:null});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.post('/api/v1/worker/ai/validations/:id/result',wrap(async(req,res)=>{
    if(!uuidPattern.test(req.params.id)||typeof req.body?.ok!=='boolean')throw bad('模型验证结果无效');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const job=(await client.query('SELECT * FROM ai_model_validation_jobs WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
      if(!job||job.status!=='processing')throw bad('模型验证任务状态无效',409);
      if(req.body.ok){
        const before=(await client.query('SELECT model_id,reasoning_effort FROM ai_runtime_config WHERE id=1 FOR UPDATE')).rows[0];
        await client.query(`UPDATE ai_runtime_config SET model_id=$1,reasoning_effort=$2,revision=revision+1,
          updated_at=now(),updated_by=$3 WHERE id=1`,[job.model_id,job.reasoning_effort,job.requested_by]);
        await client.query(`INSERT INTO ai_runtime_config_events(id,validation_job_id,old_model_id,new_model_id,
          old_reasoning_effort,new_reasoning_effort,requested_by) VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [crypto.randomUUID(),job.id,before.model_id,job.model_id,before.reasoning_effort,job.reasoning_effort,job.requested_by]);
        await client.query('UPDATE ai_model_catalog SET verified_at=now() WHERE id=$1',[job.model_id]);
      }
      await client.query("UPDATE ai_model_validation_jobs SET status=$2,error_code=$3,completed_at=now() WHERE id=$1",
        [job.id,req.body.ok?'done':'failed',req.body.ok?null:safeError(req.body.errorCode)]);
      await client.query('COMMIT');
      res.json({ok:true,activated:req.body.ok});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.post('/api/v1/worker/ai/usage',wrap(async(req,res)=>{
    const u=validateUsage(req.body);
    const userId=await getUsageOwner(db,u);
    await db.query(`INSERT INTO ai_usage_records(id,job_kind,job_id,class_id,user_id,model_id,agent_id,reasoning_effort,status,
      input_tokens,cached_input_tokens,output_tokens,duration_ms,error_code,task_key,attempt_no,prompt_hash,
      worker_version,request_started_at,response_finished_at,image_count,image_bytes)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
      ON CONFLICT(id) DO NOTHING`,
      [u.id,u.jobKind,u.jobId||null,u.classId||null,userId,u.modelId,u.agentId||null,u.reasoningEffort,u.status,
        u.inputTokens??null,u.cachedInputTokens??null,u.outputTokens??null,u.durationMs,u.errorCode,
        u.taskKey??null,u.attemptNo??null,u.promptHash??null,u.workerVersion??null,
        u.requestStartedAt??null,u.responseFinishedAt??null,u.imageCount??null,u.imageBytes??null]);
    res.json({ok:true});
  }));
}
