const number=value=>{
  const text=String(value??'').normalize('NFKC').trim();
  return /^\d{1,40}$/.test(text)?text.replace(/^0+(?=\d)/,''):'';
};

export function validHandwrittenField(result){
  const box=result?.box;
  return result?.layout==='handwritten'&&result?.fillAreaVisible===false&&
    result?.labelVisible===true&&!!number(result?.studentNumber)&&
    !String(result?.uncertainty||'').trim()&&box&&
    ['x','y','w','h'].every(key=>Number.isFinite(box[key]))&&
    box.x>=0&&box.y>=0&&box.y<=0.44&&box.w>=0.08&&box.h>=0.015&&
    box.x+box.w<=1&&box.y+box.h<=0.5;
}

export function resolveHandwrittenIdentity(first,second){
  if(!validHandwrittenField(first))return {studentNumber:'',conflict:true,
    reason:first?.layout==='filled'?'检测到填涂区，但无法可靠读取其学号，需教师核对原图':
      '无法明确确认无填涂区且手写学号完整清晰，需教师核对原图'};
  const original=number(first.studentNumber),verified=number(second?.studentNumber);
  if(!second?.labelVisible||!verified||String(second?.uncertainty||'').trim()||verified!==original)
    return {studentNumber:'',conflict:true,reason:'手写学号两次读取不一致或存在疑点，需教师核对原图'};
  return {studentNumber:original,conflict:false,reason:'无填涂区；两次读取姓名学号填写区的学号一致'};
}
