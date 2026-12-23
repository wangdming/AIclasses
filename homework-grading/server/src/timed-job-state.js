// A school lease is unique per workLane iteration and renewed without changing its ID.
export const claimLease=req=>req.get?.('x-worker-lease')??null;
const conflict=()=>{throw Object.assign(new Error('任务已结束或已重新领取'),{status:409});};
export async function checkTimedClaim(client,id,lease,grouping=false){
  const table=grouping?'timed_homework_grouping_jobs':'timed_homework_jobs';
  const {rows:[job]}=await client.query('SELECT * FROM '+table+
    ' WHERE id=$1 AND claim_lease_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE',[id,lease]);
  if(!job)conflict();
  return job;
}
export async function failTimedJob(db,id,lease,reason,grouping=false){
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const job=await checkTimedClaim(client,id,lease,grouping);
    if(['done','failed'].includes(job.status)){
      await client.query('COMMIT');
      return {ok:true,status:job.status,alreadyFinished:true};
    }
    if(job.status!=='processing')conflict();
    const batchId=grouping?job.batch_id:(await client.query(
      'SELECT batch_id FROM timed_homework_groups WHERE id=$1',[job.group_id])).rows[0]?.batch_id;
    const {rows:[batch]}=await client.query(
      'SELECT id,canonical_rubric,subject_code FROM timed_homework_batches WHERE id=$1 FOR UPDATE',[batchId]);
    if(!batch)conflict();
    const table=grouping?'timed_homework_grouping_jobs':'timed_homework_jobs';
    await client.query("UPDATE "+table+" SET status='failed',error_message=$2,completed_at=now() WHERE id=$1",[id,reason]);
    const changed=await client.query("UPDATE timed_homework_groups SET status='failed',error_message=$2 WHERE "+
      (grouping?'batch_id':'id')+"=$1 AND status='processing'",[grouping?batchId:job.group_id,reason]);
    if(!changed.rowCount)conflict();
    if(!grouping&&!batch.canonical_rubric&&(batch.subject_code==='english'||process.env.TIMED_RUBRIC_NORMALIZATION_ENABLED!=='false')){
      const message='评分标准提取失败，本批其他作业尚未开始批改';
      await client.query(`UPDATE timed_homework_jobs SET status='failed',error_message=$2,completed_at=now()
        WHERE group_id IN (SELECT id FROM timed_homework_groups WHERE batch_id=$1) AND status='queued'`,[batchId,message]);
      await client.query("UPDATE timed_homework_groups SET status='failed',error_message=$2 WHERE batch_id=$1 AND status='queued'",[batchId,message]);
    }
    await client.query(`UPDATE timed_homework_batches SET status='failed',updated_at=now() WHERE id=$1
      AND NOT EXISTS(SELECT 1 FROM timed_homework_groups WHERE batch_id=$1 AND status IN ('queued','processing'))`,[batchId]);
    await client.query('COMMIT');
    return {ok:true,status:'failed'};
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
  finally{await client.release();}
}

// The class scan and the claim must agree even before the first rubric is ready.
export const timedSubjectSql="(b.subject_code='chinese' OR (b.subject_code='english' AND b.manifest->0->>'englishVersion'='english-sheet-v1'))";
export function timedReadyCondition(){
  const gate=process.env.TIMED_RUBRIC_NORMALIZATION_ENABLED==='false'?
    "AND (b.subject_code='chinese' OR b.canonical_rubric IS NOT NULL OR g.group_no=1)":'AND (b.canonical_rubric IS NOT NULL OR g.group_no=1)';
  return `${timedSubjectSql} AND (j.status='queued' OR (j.status='processing' AND
    COALESCE(j.claimed_at,j.created_at)<now()-interval '20 minutes')) ${gate}`;
}
