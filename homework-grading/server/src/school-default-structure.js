import crypto from 'node:crypto';

export const defaultSchoolGrades=Object.freeze(['一年级','二年级','三年级','四年级','五年级','六年级']);
export const defaultSchoolClasses=Object.freeze(['1班','2班','3班','4班','5班']);

// Run in the same transaction that creates the school. Both unique keys make retries safe.
export async function ensureDefaultSchoolStructure(client,organizationId,makeId=()=>crypto.randomUUID()){
  const gradeIds=defaultSchoolGrades.map(()=>makeId());
  const insertedGrades=await client.query(`INSERT INTO organization_grades(id,organization_id,name)
    SELECT item.id,$1,item.name FROM unnest($2::uuid[],$3::text[]) AS item(id,name)
    ON CONFLICT (organization_id,name) DO NOTHING RETURNING id`,[organizationId,gradeIds,defaultSchoolGrades]);
  const grades=(await client.query('SELECT id,name FROM organization_grades WHERE organization_id=$1 AND name=ANY($2::text[])',[organizationId,defaultSchoolGrades])).rows;
  if(grades.length!==defaultSchoolGrades.length)throw new Error('学校默认年级创建不完整');
  const gradeByName=new Map(grades.map(grade=>[grade.name,grade.id]));
  const classes=defaultSchoolGrades.flatMap(gradeName=>defaultSchoolClasses.map(name=>({id:makeId(),gradeId:gradeByName.get(gradeName),name})));
  const insertedClasses=await client.query(`INSERT INTO organization_classes(id,organization_id,grade_id,name)
    SELECT item.id,$1,item.grade_id,item.name FROM unnest($2::uuid[],$3::uuid[],$4::text[]) AS item(id,grade_id,name)
    ON CONFLICT (grade_id,name) DO NOTHING RETURNING id`,[organizationId,classes.map(item=>item.id),classes.map(item=>item.gradeId),classes.map(item=>item.name)]);
  return {createdGrades:insertedGrades.rowCount,createdClasses:insertedClasses.rowCount};
}
