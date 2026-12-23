export const defaultTeacherTalkRatingItems=Object.freeze([
  ['academic','学习成绩'],
  ['attitude','学习态度'],
  ['discipline','遵守纪律'],
  ['health','身心健康'],
]);

// Call inside the teacher-membership creation transaction. An existing row,
// including a teacher-deleted default, must never be reset by this helper.
export async function ensureTeacherTalkRatingDefaults(client,teacherId){
  const keys=defaultTeacherTalkRatingItems.map(([key])=>key);
  const labels=defaultTeacherTalkRatingItems.map(([,label])=>label);
  const result=await client.query(`INSERT INTO public.teacher_talk_rating_items
    (key,created_by,label,active,deleted,builtin,sort_order)
    SELECT item.key,$1,item.label,true,false,true,item.sort_order
    FROM unnest($2::text[],$3::text[]) WITH ORDINALITY AS item(key,label,sort_order)
    WHERE EXISTS (SELECT 1 FROM public.organization_users WHERE id=$1 AND role='teacher')
    ON CONFLICT(created_by,key) DO NOTHING
    RETURNING key`,[teacherId,keys,labels]);
  return result.rowCount;
}
