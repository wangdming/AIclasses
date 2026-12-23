import {aggregateDb} from './workspace-db.js';
import {timedReadyCondition,timedSubjectSql} from './timed-job-state.js';

// Read the authoritative job tables in one snapshot. No mirror/outbox to repair.
// Claim handlers still lock individual rows and verify leases.
const queues=[
  ['grading_jobs',15],['essay_import_jobs',20],['composition_import_jobs',20],
  ['composition_grading_jobs',20],['essay_draft_jobs',15],['homework_design_jobs',20],
  ['timed_blank_template_jobs',20,'processing']
];
export function pendingSql(){
  return [
    ...queues.map(([name,minutes,state='claimed'])=>`SELECT workspace_id AS id FROM workspace.${name}
      WHERE status='queued' OR (status='${state}' AND claimed_at<now()-interval '${minutes} minutes')`),
    `SELECT j.workspace_id FROM workspace.timed_homework_grouping_jobs j
      JOIN workspace.timed_homework_batches b ON b.workspace_id=j.workspace_id AND b.id=j.batch_id
      WHERE ${timedSubjectSql} AND (j.status='queued' OR (j.status='processing' AND
        COALESCE(j.claimed_at,j.created_at)<now()-interval '20 minutes'))`,
    `SELECT j.workspace_id FROM workspace.timed_homework_jobs j
      JOIN workspace.timed_homework_groups g ON g.workspace_id=j.workspace_id AND g.id=j.group_id
      JOIN workspace.timed_homework_batches b ON b.workspace_id=g.workspace_id AND b.id=g.batch_id
      WHERE ${timedReadyCondition()}`,
    ...['student_profile_jobs','student_practice_jobs'].map(name=>`SELECT class_id FROM public.${name}
      WHERE class_id=ANY($1::uuid[]) AND (status='queued' OR (status='processing' AND claimed_at<now()-interval '20 minutes'))`)
  ].join(' UNION ALL ');
}

export function createClassQueueScan(){
  let last=null;
  return async function scan(db,classes){
    if(!classes.length)return null;
    // Preserve the school utilization ordering. Rotate peers of equal priority.
    const ordered=classes.slice();
    const previous=ordered.findIndex(c=>c.id===last);
    if(previous>=0){
      const prior=ordered[previous],peer=c=>c.active_count*prior.max_concurrent===prior.active_count*c.max_concurrent;
      const start=ordered.findIndex(peer);
      const next=ordered.findIndex((c,i)=>i>previous&&!peer(c));
      const peers=ordered.splice(start,(next<0?ordered.length:next)-start);
      ordered.splice(start,0,...peers.slice(previous-start+1),...peers.slice(0,previous-start+1));
    }
    const ids=ordered.map(row=>row.id);
    const {rows}=await aggregateDb(db,ids).query('SELECT DISTINCT id FROM ('+pendingSql()+') candidates',[ids]);
    const ready=new Set(rows.map(row=>row.id));
    const winner=ids.find(id=>ready.has(id));
    if(winner)last=winner;
    return winner||null;
  };
}
