// Called inside the same class transaction as the grading job. Lock the
// collection before reading sibling pages so simultaneous finishes serialize.
export async function syncCollectionGrading(client,pageId){
  const run=(await client.query(`SELECT r.id,r.class_homework_id
    FROM public.parent_homework_grading_runs r JOIN pages p ON p.homework_id=r.class_homework_id
    JOIN public.parent_homeworks h ON h.id=r.homework_id AND h.class_id=p.workspace_id
    WHERE p.id=$1 FOR UPDATE OF r`,[pageId])).rows[0];
  if(!run)return;
  const rows=(await client.query('SELECT status,error_message FROM pages WHERE homework_id=$1',[run.class_homework_id])).rows;
  const failed=rows.find(row=>row.status==='failed');
  const status=failed?'failed':rows.length&&rows.every(row=>row.status==='graded')?'ready':
    rows.some(row=>row.status==='graded')?'processing':'queued';
  await client.query('UPDATE public.parent_homework_grading_runs SET status=$2,error_message=$3 WHERE id=$1',
    [run.id,status,failed?failed.error_message||'批改失败':null]);
}
export async function failCollectionJob(db,jobId,error,collection){
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const job=(await client.query("UPDATE grading_jobs SET status='failed',error_message=$2,completed_at=now() WHERE id=$1 AND status='claimed' RETURNING *",[jobId,error])).rows[0];
    if(!job){await client.query('ROLLBACK');return false;}
    await client.query("UPDATE pages SET status='failed',error_message=$2 WHERE id=$1",[job.page_id,job.error_message]);
    if(collection)await syncCollectionGrading(client,job.page_id);
    await client.query('COMMIT');
    return true;
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
  finally{await client.release();}
}
