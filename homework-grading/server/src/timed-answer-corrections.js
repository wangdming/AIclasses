import {timedNoVisibleAnswer} from './timed-score.js';
const absentStudentAnswer=/^(未填写|未作答|无作答)?[。.!！]?$/;
const correctionText=value=>String(value??'').trim()
  .replace(/^正确(?:答案|写法)?(?:是|为)?\s*[:：]\s*/,'')
  .replace(/^[“"']|[”"']$/g,'').trim();
const comparableCorrection=value=>correctionText(value).normalize('NFKC')
  .replace(/[\s\p{P}\p{S}]/gu,'');
function supportedCorrection(mark,row){
  const answer=correctionText(mark?.correctAnswer);
  const reference=String(row.referenceAnswer??row.reference_answer??'');
  const basis=String(row.basis??row.score_basis??'');
  if(!answer)return null;
  if(reference.includes(answer))return answer;
  const compact=comparableCorrection(answer);
  if(compact.length>=2&&comparableCorrection(reference).includes(compact))return answer;
  const escaped=answer.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const quoted=`[“"']${escaped}[”"']`;
  if(new RegExp(`${quoted}(?:.{0,16})(?:用拼音|拼音.{0,8}代替)`).test(basis)||
    new RegExp(`(?:应写作|应改为|正确写法(?:是|为))\\s*${quoted}`).test(basis))return answer;
  return null;
}

function normalizedTimedCoordinates(mark){
  const {x,y,w,h}=mark;
  if(![x,y,w,h].every(Number.isFinite)||x<0||y<0||w<=0||h<=0)return null;
  if(x+w<=1&&y+h<=1)return {x,y,w,h};
  // Vision may return percentages despite the 0–1 schema. Reject mixed units.
  if(x>1&&y>1&&x+w<=100&&y+h<=100&&w<=100&&h<=100){
    const fraction=value=>Number((value/100).toFixed(6));
    return {x:fraction(x),y:fraction(y),w:fraction(w),h:fraction(h)};
  }
  return null;
}

// q is the timed_homework_question_scores alias used by the list/search queries.
export const timedCorrectionMissingSql=`q.awarded_score<q.max_score AND NOT q.is_composition
  AND q.answer_anchor IS NULL AND q.sequence_no>0
  AND btrim(COALESCE(q.reference_answer,''))<>''
  AND btrim(COALESCE(q.student_answer,'')) !~ '^(未填写|未作答|无作答)?[。.!！]?$'`;

export function canMarkTimedCorrection(row){
  if(row?.missingPhoto||row?.sequenceNo===0||row?.sequence_no===0)return false;
  const max=Number(row?.maxScore??row?.max_score);
  const awarded=row?.awardedScore??row?.awarded_score;
  const reference=String(row?.referenceAnswer??row?.reference_answer??'').trim();
  const answer=String(row?.studentAnswer??row?.student_answer??'').trim();
  return !row?.isComposition&&!row?.is_composition&&!timedCorrectionScoreConflict(row)&&
    Number.isFinite(max)&&max>0&&
    awarded!==null&&awarded!==undefined&&Number.isFinite(Number(awarded))&&Number(awarded)<max&&
    !!reference&&!absentStudentAnswer.test(answer);
}

export function timedCorrectionScoreConflict(row){
  const max=Number(row?.maxScore??row?.max_score);
  const rawAwarded=row?.awardedScore??row?.awarded_score;
  const awarded=Number(rawAwarded);
  const basis=String(row?.basis??row?.score_basis??'');
  if(rawAwarded===null||rawAwarded===undefined||!Number.isFinite(max)||
    !Number.isFinite(awarded)||awarded>=max)return false;
  return /学生(?:作答|答|结合|解释|写出|所写|填写|选择|使用)/.test(basis)&&
    /(?:符合|正确|贴合|意思相符|不影响语义)/.test(basis)&&
    !/(?:错误|不准确|未|缺少|漏答|不足|不符|拼音|扣分|偏离|不得分|零分|0分)/.test(basis);
}

export function timedCorrectionRejectionReason(mark,row){
  if(!canMarkTimedCorrection(row))return 'not_eligible';
  if(!mark)return 'missing_mark';
  // Percent confidence must pass the same threshold as a fraction.
  const confidence=mark.confidence;
  if(!Number.isFinite(confidence)||confidence<.75||
    (confidence>1&&(confidence<75||confidence>100)))return 'low_confidence';
  if(!normalizedTimedCoordinates(mark))return 'invalid_coordinates';
  const answer=correctionText(mark.correctAnswer);
  if(!answer)return 'empty_correct_answer';
  if(answer.length>120)return 'correct_answer_too_long';
  if(/[\r\n]/.test(answer))return 'multiline_correct_answer';
  if(!supportedCorrection(mark,row))return 'answer_not_in_reference';
  return null;
}

export function normalizeTimedCorrection(mark,row){
  if(timedCorrectionRejectionReason(mark,row))return null;
  const {x,y,w,h}=normalizedTimedCoordinates(mark);
  const answer=supportedCorrection(mark,row);
  return {x,y,w,h,correctAnswer:answer};
}

export function timedCorrectionGapSummary(rows,diagnostics=[]){
  if(!rows.length)return null;
  const reasonLabel={answer_not_in_reference:'订正依据未通过校验',low_confidence:'位置置信度不足',
    invalid_coordinates:'位置坐标无效',empty_correct_answer:'缺少可信订正',
    correct_answer_too_long:'订正内容过长',multiline_correct_answer:'订正内容格式无效'};
  const details=rows.map(row=>{
    const found=diagnostics.find(item=>item.sequenceNo===row.sequenceNo&&
      item.questionIndex===row.questionIndex);
    const reasons=(found?.reasons||[]).map(code=>reasonLabel[code]||
      (String(code).startsWith('mark_service_')?'定位服务失败':'未找到可信位置'));
    const reason=reasons.length?[...new Set(reasons)].join('、'):'未找到可信位置';
    return `第 ${row.sequenceNo} 页题 ${row.questionNumber}（${reason}）`;
  });
  return `${rows.length} 处错题答案尚未生成可信红叉及旁批：${details.join('；')}`;
}


// A teacher can place an unreadable answer manually without requesting speculative geometry.
export function shouldLocateTimedError(row){
  return canMarkTimedCorrection(row)&&!timedNoVisibleAnswer(row.studentAnswer??row.student_answer);
}
