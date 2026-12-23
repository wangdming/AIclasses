import {observedNumber} from './student-number.js';

export const normalizeIdentity=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,'');
const clean=normalizeIdentity;

export function matchRosterStudent(roster,{studentName='',studentNumber=''},{strictPair=false}={}){
  const name=clean(studentName),number=observedNumber(studentNumber);
  if(!name&&!number)return {status:'needs_identity',reason:'照片中未识别到姓名和学号，请手动输入其中一项'};
  const byName=name?roster.filter(row=>clean(row.display_name)===name):[];
  const byNumber=number?roster.filter(row=>observedNumber(row.student_number)===number):[];
  if(number){
    if(byNumber.length===1){
      if(strictPair&&name&&clean(byNumber[0].display_name)!==name)return {status:'needs_identity',reason:'填写的姓名与学号不属于同一名册学生'};
      return {status:'matched',student:byNumber[0],source:'number',nameConflict:!!name&&clean(byNumber[0].display_name)!==name};
    }
    return {status:'needs_identity',reason:byNumber.length>1?'名册中学号重复，请联系管理员':'识别到的学号不在当前班级名册中，请核对学号'};
  }
  if(byName.length===1)return {status:'matched',student:byName[0],source:'name'};
  return {status:'needs_identity',reason:byName.length>1?'名册中有同名学生，请填写学号':'识别到的姓名不在当前班级名册中，请核对姓名'};
}

// Corrections are scoped to one class workspace. Never infer an identity from a blank OCR result
// or from multiple teacher-confirmed mappings for the same mistaken value.
export function resolveRosterIdentity(roster,input,corrections=[]){
  const direct=matchRosterStudent(roster,input);
  const name=clean(input.studentName),number=clean(input.studentNumber);
  if(!name&&!number)return direct;
  if(direct.status==='matched'&&direct.source==='number')return direct;
  const candidates=corrections.filter(row=>number?row.normalized_detected_number===number:row.normalized_detected_name===name);
  const students=[...new Set(candidates.map(row=>row.student_id))];
  if(direct.status==='matched'){
    if(students.some(studentId=>studentId!==direct.student.id))return {status:'needs_identity',reason:'姓名识别与历史纠正记录冲突，请填写学号核对'};
    return direct;
  }
  if(students.length!==1)return students.length?{status:'needs_identity',reason:'历史纠正记录对应多名学生，请填写学号核对'}:direct;
  const student=roster.find(row=>row.id===students[0]);
  return student?{status:'matched',student,source:'correction',correctionIds:candidates.filter(row=>row.student_id===student.id).map(row=>row.id)}:direct;
}

export function mergeDraftJobStatuses(groups,rows){
  const byId=new Map(rows.map(row=>[row.draft_id,row]));
  return groups.map(group=>{
    const row=byId.get(group.draftId);
    return {...group,processingStatus:row?.status==='claimed'?'processing':row?.status||group.processingStatus,processingError:row?.status==='failed'?row.error_message:null,processedAt:row?.completed_at||null};
  });
}
