import {workspaceDb} from './workspace-db.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ownerSql={
  single_page:'SELECT h.created_by FROM grading_jobs j JOIN pages p ON p.id=j.page_id JOIN homeworks h ON h.id=p.homework_id WHERE j.id=$1',
  draft_import:'SELECT d.created_by FROM essay_import_jobs j JOIN essay_drafts d ON d.id=j.batch_id WHERE j.id=$1',
  draft_polish:'SELECT d.created_by FROM essay_draft_jobs j JOIN essay_drafts d ON d.id=j.draft_id WHERE j.id=$1',
  composition_import:'SELECT b.created_by FROM composition_import_jobs j JOIN composition_batches b ON b.id=j.batch_id WHERE j.id=$1',
  composition_score:'SELECT b.created_by FROM composition_grading_jobs j JOIN compositions c ON c.id=j.composition_id JOIN composition_batches b ON b.id=c.batch_id WHERE j.id=$1',
  timed_homework:'SELECT b.created_by FROM timed_homework_jobs j JOIN timed_homework_groups g ON g.id=j.group_id JOIN timed_homework_batches b ON b.id=g.batch_id WHERE j.id=$1',
  timed_grouping:'SELECT b.created_by FROM timed_homework_grouping_jobs j JOIN timed_homework_batches b ON b.id=j.batch_id WHERE j.id=$1',
  homework_design:'SELECT d.created_by FROM homework_design_jobs j JOIN homework_designs d ON d.id=j.design_id WHERE j.id=$1'
};

// A creator is recorded only when the original job and its class membership still agree.
export async function getUsageOwner(db,{jobKind,jobId,classId}){
  if(['student_profile','student_practice'].includes(jobKind)&&uuid.test(jobId||'')&&uuid.test(classId||'')){
    const table=jobKind==='student_profile'?'student_profile_jobs':'student_practice_jobs';
    return (await db.query(`SELECT j.requested_by AS user_id FROM ${table} j
      JOIN organization_users u ON u.id=j.requested_by AND u.organization_id=j.organization_id
      JOIN organization_classes c ON c.id=j.class_id AND c.organization_id=j.organization_id
      WHERE j.id=$1 AND j.class_id=$2`,[jobId,classId])).rows[0]?.user_id||null;
  }
  if(!uuid.test(jobId||'')||!uuid.test(classId||'')||!ownerSql[jobKind])return null;
  const sql=`SELECT owner.created_by AS user_id FROM (${ownerSql[jobKind]}) owner
    JOIN public.organization_users member ON member.id=owner.created_by
    JOIN public.organization_classes cls ON cls.id=$2 AND cls.organization_id=member.organization_id`;
  try{return (await workspaceDb(db,classId).query(sql,[jobId,classId])).rows[0]?.user_id||null;}
  catch(error){if(error.code==='42P01')return null;throw error;}
}
