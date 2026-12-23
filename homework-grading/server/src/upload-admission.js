// Bounds Multer memory storage and image processing in the current API process.
// A shared quota is required before adding a second API process.
export function createUploadAdmission({globalLimit=2,perTeacherLimit=1}={}){
  const active=new Map();let total=0;
  const setLimits=(nextGlobal,nextPerTeacher)=>{
    if(!Number.isInteger(nextGlobal)||nextGlobal<1||nextGlobal>4||!Number.isInteger(nextPerTeacher)||nextPerTeacher<1||nextPerTeacher>2||nextPerTeacher>nextGlobal)throw new Error('上传并发设置无效');
    globalLimit=nextGlobal;perTeacherLimit=nextPerTeacher;
  };
  const acquire=(req,res,teacherId)=>{
    if(globalLimit===0||req.get('x-wswy-transfer')!=='commit'&&!/^multipart\/form-data(?:;|$)/i.test(req.get('content-type')||''))return true;
    if(!teacherId)throw new Error('上传准入缺少教师身份');
    if(total>=globalLimit||(active.get(teacherId)||0)>=perTeacherLimit){
      res.set('Retry-After','3');
      res.status(429).json({error:'当前上传任务较多，请稍后重试'});
      return false;
    }
    total++;active.set(teacherId,(active.get(teacherId)||0)+1);
    let released=false;
    const release=()=>{
      if(released)return;released=true;total--;
      const remaining=active.get(teacherId)-1;
      if(remaining)active.set(teacherId,remaining);else active.delete(teacherId);
    };
    res.once('finish',release);res.once('close',release);
    return true;
  };
  return {acquire,setLimits,snapshot:()=>({active:total,teachers:active.size,globalLimit,perTeacherLimit})};
}
