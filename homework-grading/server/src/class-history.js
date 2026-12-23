// Deletion must not depend on dashboard counters, or initialize a workspace.
import {setClass} from './workspace-db.js';

const workspaceTables=['homework_designs','homeworks','pages','composition_batches','compositions',
  'essay_drafts','talk_notes','teacher_talk_records','timed_homework_batches','timed_homework_groups'];
const publicTables=['teaching_cycles','parent_homeworks','student_profile_versions',
  'student_profile_jobs','student_practice_versions','student_practice_jobs'];
const blocked=(message)=>{throw Object.assign(new Error(message),{status:409});};
export async function assertNoClassHistory(client,org,classId){
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(classId))
    blocked('未能核实班级历史，请保留名册');
  const id=classId.toLowerCase();
  const locked=await client.query('SELECT id FROM organization_classes WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,id]);
  if(!locked.rows.length)blocked('班级已变动，请刷新');
  const occupied=await client.query('SELECT '+publicTables.map(table=>
    'EXISTS (SELECT 1 FROM public.'+table+' WHERE organization_id=$1 AND class_id=$2)').join(' OR ')+' AS occupied',[org,id]);
  if(occupied.rows[0].occupied)blocked('班级已有教学记录，请保留名册');
  // The parent row lock conflicts with the FK check of a concurrent writer.
  await setClass(client,id);
  const tables=workspaceTables.map(table=>'workspace.'+table);
  const result=await client.query('SELECT '+tables.map(table=>'EXISTS (SELECT 1 FROM '+table+')').join(' OR ')+' AS occupied');
  if(result.rows[0].occupied)blocked('班级已有作业、作文或谈话记录，请保留名册');
}
