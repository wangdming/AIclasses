export const SIXTH_GRADE_COMPOSITION_RUBRIC=Object.freeze({
  id:'grade6-composition-40',version:'2026-11-24',gradeLevel:'六年级',total:40,
  dimensions:Object.freeze({content:16,structure:8,language:12,handwriting:4})
});
export const FOURTH_GRADE_COMPOSITION_RUBRIC=Object.freeze({
  ...SIXTH_GRADE_COMPOSITION_RUBRIC,
  id:'grade4-composition-40',version:'2026-12-01',gradeLevel:'四年级'
});

export function compositionRubricForGrade(grade){
  const normalized=String(grade||'').replace(/\s/g,'');
  if(/^(?:小学)?(?:四|4)年级$/.test(normalized))return FOURTH_GRADE_COMPOSITION_RUBRIC;
  if(/^(?:小学)?(?:六|6)年级$/.test(normalized))return SIXTH_GRADE_COMPOSITION_RUBRIC;
  return null;
}

export function normalizeCompositionScore(score,rubric){
  if(!rubric||!score)return null;
  const values={};
  for(const [key,max] of Object.entries(rubric.dimensions)){
    if(!Number.isInteger(score[key])||score[key]<0||score[key]>max)return null;
    values[key]=score[key];
  }
  const total=Object.values(values).reduce((sum,value)=>sum+value,0);
  if(score.total!==undefined&&score.total!==total)return null;
  return {...values,total,band:total>=36?'一等':total>=30?'二等':total>=24?'三等':total>=18?'四等':'五等'};
}
