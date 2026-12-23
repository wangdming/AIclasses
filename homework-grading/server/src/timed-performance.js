const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const key=/^[a-z][a-z0-9_]{1,63}$/;
const sha=/^[a-f0-9]{64}$/;
const stages=new Set(['teacher_submit','pdf_conversion','file_upload','batch_create','batch_analyze',
  'grouping','homework_job','template_alignment','page_recognition','question_scoring',
  'reference_prepare','photo_download','rubric_prepare','score_reconciliation','answer_mark_location',
  'template_download','template_classify','template_render','template_lock_wait','opencv_classify',
  'model_call','marked_image','result_save','completeness_gate','worker_start',
  'worker_resource']);
const phases=new Set(['start','end','instant']);
const statuses=new Set(['ok','failed','cancelled','skipped','incomplete']);
const errorCodes=new Set(['auth','network','timeout','rate_limit','unsupported_model','invalid_output','invalid_image',
  'memory_pressure','disk_pressure','input_changed','cancelled','other']);
const optionalId=value=>value==null||uuid.test(value);
const optionalInt=(value,min=0,max=2147483647)=>value==null||Number.isInteger(value)&&value>=min&&value<=max;
const allowedFields=new Set(['id','traceId','batchId','jobId','groupId','callId','stage','phase','status',
  'taskKey','attemptNo','pageNo','fileIndex','itemCount','byteCount','durationMs',
  'rssBytes','availableBytes','inflightCalls','queueDepth',
  'errorCode','releaseHash','inputSha256','clientAt','clientFinishedAt']);

// This is deliberately a closed, text-free contract. Never accept student work,
// filenames, model responses or arbitrary diagnostic JSON from a browser/worker.
export function validateTimedPerformanceEvent(value){
  if(!value||typeof value!=='object'||!uuid.test(value.id)||
    Object.keys(value).some(field=>!allowedFields.has(field))||
    !optionalId(value.traceId)||!optionalId(value.batchId)||!optionalId(value.jobId)||
    !optionalId(value.groupId)||!optionalId(value.callId)||!stages.has(value.stage)||!phases.has(value.phase)||
    value.status!=null&&!statuses.has(value.status)||
    value.taskKey!=null&&!key.test(value.taskKey)||
    !optionalInt(value.attemptNo,1,1000)||!optionalInt(value.pageNo,1,2000)||
    !optionalInt(value.fileIndex,1,2000)||!optionalInt(value.itemCount,0,1000000)||
    !optionalInt(value.byteCount,0,1e12)||!optionalInt(value.rssBytes,0,1e12)||
    !optionalInt(value.availableBytes,0,1e12)||
    !optionalInt(value.inflightCalls,0,1000)||!optionalInt(value.queueDepth,0,1000000)||
    !optionalInt(value.durationMs,0,86400000)||
    value.errorCode!=null&&!errorCodes.has(value.errorCode)||
    value.releaseHash!=null&&!(typeof value.releaseHash==='string'&&/^[a-zA-Z0-9@._-]{1,100}$/.test(value.releaseHash))||
    value.inputSha256!=null&&!sha.test(value.inputSha256)||
    value.clientAt!=null&&!(typeof value.clientAt==='string'&&!Number.isNaN(Date.parse(value.clientAt))&&
      Math.abs(Date.now()-Date.parse(value.clientAt))<86400000)||
    value.clientFinishedAt!=null&&!(typeof value.clientFinishedAt==='string'&&
      !Number.isNaN(Date.parse(value.clientFinishedAt))&&
      Math.abs(Date.now()-Date.parse(value.clientFinishedAt))<86400000))
    throw Object.assign(new Error('性能事件格式无效'),{status:422});
  return value;
}

export async function recordTimedPerformanceEvent(db,value,{source,actorId=null}){
  const event=validateTimedPerformanceEvent(value);
  await db.query(`INSERT INTO timed_homework_performance_events
    (id,trace_id,batch_id,job_id,group_id,call_id,actor_id,source,stage,phase,status,
     task_key,attempt_no,page_no,file_index,item_count,byte_count,rss_bytes,available_bytes,
     inflight_calls,queue_depth,duration_ms,error_code,release_hash,input_sha256,client_at,client_finished_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
    ON CONFLICT DO NOTHING`,
  [event.id,event.traceId??null,event.batchId??null,event.jobId??null,
    event.groupId??null,event.callId??null,actorId,source,event.stage,event.phase,event.status??null,
    event.taskKey??null,event.attemptNo??null,event.pageNo??null,event.fileIndex??null,
    event.itemCount??null,event.byteCount??null,event.rssBytes??null,event.availableBytes??null,
    event.inflightCalls??null,event.queueDepth??null,event.durationMs??null,
    event.errorCode??null,event.releaseHash??null,event.inputSha256??null,event.clientAt??null,
    event.clientFinishedAt??null]);
}
