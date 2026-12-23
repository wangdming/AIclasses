export function validateImportGroups(raw,pageCount){
  if(!Number.isInteger(pageCount)||pageCount<1||pageCount>150)throw new Error('照片数量无效');
  if(!Array.isArray(raw)||raw.length<1||raw.length>pageCount)throw new Error('作文分组数量无效');
  const seen=new Set();
  const groups=raw.map((item,index)=>{
    const pages=item?.pageIndices;
    if(!Array.isArray(pages)||pages.length<1||pages.length>8)throw new Error(`第 ${index+1} 组页数无效`);
    for(const number of pages){
      if(!Number.isInteger(number)||number<1||number>pageCount||seen.has(number))throw new Error('照片编号重复或超出范围');
      seen.add(number);
    }
    const confidence=Number(item.confidence);
    if(!Number.isFinite(confidence)||confidence<0||confidence>1)throw new Error('分组置信度无效');
    if(typeof item.isEssay!=='boolean')throw new Error('作文类别无效');
    const completion=String(item.completion??'');
    if(!['complete','incomplete','uncertain'].includes(completion))throw new Error('作文完整性判断无效');
    const studentName=String(item.studentName??'').trim().slice(0,40);
    const studentNumber=String(item.studentNumber??'').trim().slice(0,40);
    let failureReason=String(item.failureReason??'').trim().slice(0,300);
    const completionFailureReason=failureReason;
    if(item.isEssay&&completion!=='complete'&&!failureReason)throw new Error('缺页或无法判断时须给出原因');
    if(item.isEssay&&!studentName&&!studentNumber&&!failureReason.includes('姓名和学号'))failureReason=[failureReason,'学生姓名和学号均未识别，请核对照片。'].filter(Boolean).join(' ');
    if(!item.isEssay)failureReason=failureReason||'非作文材料，未润色。';
    return {
      pageIndices:pages,
      title:String(item.title??'').trim().slice(0,100),
      confidence,
      isEssay:item.isEssay,
      studentName,
      studentNumber,
      completion,
      completionFailureReason,
      failureReason,
      reason:String(item.reason??'').trim().slice(0,300),
      warning:String(item.warning??'').trim().slice(0,300)
    };
  });
  if(seen.size!==pageCount)throw new Error('有照片未分组');
  return groups;
}
