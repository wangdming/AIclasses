import {verifyGlobalSchema} from './schema-control.js';
import {workspaceDb} from './workspace-db.js';
import pg from 'pg';
import {summarizeTimedPerformance} from './timed-performance-report.js';

const id=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const [classId,batchId]=process.argv.slice(2);
if(!id.test(classId||'')||!id.test(batchId||'')||!process.env.DATABASE_URL)
  throw new Error('用法：DATABASE_URL=… node src/timed-performance-report-cli.js <classId> <batchId>');
const schema='workspace';
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
try{
  await verifyGlobalSchema(pool);
  const db=workspaceDb(pool,classId);
  const one=async(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  const batch=(await one(`SELECT id,performance_trace_id,created_at,status FROM "${schema}".timed_homework_batches WHERE id=$1`,[batchId]))[0];
  if(!batch)throw new Error('批次不存在');
  const [events,groupingJobs,jobs,groups,counts]=await Promise.all([
    one(`SELECT * FROM "${schema}".timed_homework_performance_events
      WHERE batch_id=$1 OR trace_id=$2 ORDER BY recorded_at`,[batchId,batch.performance_trace_id]),
    one(`SELECT id,created_at,claimed_at,completed_at,status FROM "${schema}".timed_homework_grouping_jobs WHERE batch_id=$1`,[batchId]),
    one(`SELECT j.id,j.created_at,j.claimed_at,j.completed_at,j.status FROM "${schema}".timed_homework_jobs j
      JOIN "${schema}".timed_homework_groups g ON g.id=j.group_id WHERE g.batch_id=$1`,[batchId]),
    one(`SELECT id,status FROM "${schema}".timed_homework_groups WHERE batch_id=$1`,[batchId]),
    one(`SELECT (SELECT count(*)::int FROM "${schema}".timed_homework_photos WHERE batch_id=$1) AS photos,
      (SELECT count(*)::int FROM "${schema}".timed_homework_question_scores q JOIN
        "${schema}".timed_homework_groups g ON g.id=q.group_id WHERE g.batch_id=$1) AS questions,
      (SELECT count(*)::int FROM "${schema}".timed_homework_question_scores q JOIN
        "${schema}".timed_homework_groups g ON g.id=q.group_id WHERE g.batch_id=$1 AND
        (q.max_score IS NULL OR q.awarded_score IS NULL)) AS missing`,[batchId])
  ]);
  const usage=await one(`SELECT id,job_id,task_key,attempt_no,status,input_tokens,cached_input_tokens,
    output_tokens,duration_ms,request_started_at,response_finished_at,created_at FROM public.ai_usage_records
    WHERE class_id=$1 AND job_id=ANY($2::uuid[]) ORDER BY created_at`,
  [classId,[...groupingJobs,...jobs].map(row=>row.id)]);
  console.log(JSON.stringify(summarizeTimedPerformance({batch,events,groupingJobs,jobs,usage,groups,
    photoCount:counts[0].photos,questionCount:counts[0].questions,
    missingScoreCount:counts[0].missing}),null,2));
}finally{await pool.end();}
