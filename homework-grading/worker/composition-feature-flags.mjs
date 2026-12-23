const classIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function compositionScoreMarkEnabled(classId,env=process.env){
  if(env.COMPOSITION_SCORE_MARK_ENABLED==='0')return false;
  const allowlist=env.COMPOSITION_SCORE_MARK_CLASS_IDS?.trim();
  if(!allowlist)return true;
  const ids=allowlist.split(',').map(value=>value.trim()).filter(Boolean);
  if(!ids.every(value=>classIdPattern.test(value)))throw new Error('作文分数标记班级白名单格式无效');
  return ids.includes(classId);
}
