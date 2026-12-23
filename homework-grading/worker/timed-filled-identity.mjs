const number=value=>{
  const text=String(value??'').normalize('NFKC').trim();
  return /^\d{1,40}$/.test(text)?text.replace(/^0+(?=\d)/,''):'';
};

// The legacy printed form uses filled cells; other layouts take a separate guarded route.
export function resolveFilledIdentity(result,preprocessorCandidate){
  const filled=number(result?.region1?.filled);
  const selected=number(result?.region1?.selectedNumber);
  const source=result?.region1?.selectedSource;
  if(!filled||source!=='填涂'||selected!==filled)
    return {studentNumber:'',conflict:true,reason:'填涂栏学号未能完整、可靠地辨认，需教师核对原图'};
  const deterministic=number(preprocessorCandidate);
  if(deterministic&&deterministic!==filled)
    return {studentNumber:'',conflict:true,reason:'填涂栏两种读取结果不一致，需教师核对原图'};
  if(result?.region1?.uncertainty?.trim())
    return {studentNumber:'',conflict:true,reason:'填涂栏存在未解决的识别疑点，需教师核对原图'};
  return {studentNumber:filled,conflict:false,reason:'填涂栏学号已清晰识别，等待本班名册唯一匹配'};
}
