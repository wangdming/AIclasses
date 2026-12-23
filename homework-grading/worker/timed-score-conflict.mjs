import {timedScoreAnswerMismatch} from '../server/src/timed-score.js';
import {timedCorrectionScoreConflict} from '../server/src/timed-answer-corrections.js';

import {timedQuestionKey as numberKey} from '../server/src/answer-ink.js';
const basisClaimsFullScore=candidate=>{
  const basis=String(candidate?.basis||'');
  if(candidate.awardedScore>=candidate.maxScore||
    /(?:只有|仅有|缺少|缺|未|没有|不符|错误|扣\s*\d|部分)/.test(basis))return false;
  const awarded=[...basis.matchAll(/(?:得|给|计)\s*(\d+(?:\.\d+)?)\s*分/g)]
    .map(match=>Number(match[1]));
  return awarded.includes(candidate.maxScore)||/得满分|给满分|应得满分/.test(basis);
};

// The original score is preserved unless an independently focused result
// resolves the score/basis contradiction and still matches the photographed row.
export function timedScoreConflictRetryRejection(candidate,row,question,siblings=[]){
  if(candidate?.sequenceNo!==row.sequenceNo||
    numberKey(candidate?.questionNumber)!==numberKey(row.questionNumber))
    return 'question_mismatch';
  if(candidate.maxScore!==row.maxScore||!Number.isFinite(candidate.awardedScore)||
    candidate.awardedScore<0||candidate.awardedScore>candidate.maxScore)
    return 'invalid_score';
  if(candidate.needsReview!==false)return 'needs_review';
  if(!String(candidate.basis||'').trim())return 'missing_basis';
  if(!String(candidate.studentAnswer||'').trim()||
    /^(?:未填写|未作答|无作答)$/.test(String(candidate.studentAnswer).trim()))
    return 'blank_answer';
  if(timedScoreAnswerMismatch(question,candidate,siblings))return 'answer_mismatch';
  if(timedCorrectionScoreConflict(candidate)||basisClaimsFullScore(candidate))
    return 'score_basis_conflict';
  return null;
}

export function acceptTimedScoreConflictRetry(candidate,row,question,siblings=[]){
  return timedScoreConflictRetryRejection(candidate,row,question,siblings)?null:
    {...candidate,sequenceNo:row.sequenceNo,questionIndex:row.questionIndex,
      questionNumber:row.questionNumber};
}

// A score whose transcribed answer belongs to another row cannot be published.
// A single-question retry may replace it only when the original recognized row
// and the new score agree; otherwise the existing completeness gate remains.
export function acceptTimedAnswerMismatchRetry(candidate,previous,question,siblings=[]){
  if(candidate?.sequenceNo!==previous?.sequenceNo||
    candidate?.questionIndex!==previous?.questionIndex||
    numberKey(candidate?.questionNumber)!==numberKey(previous?.questionNumber)||
    candidate?.maxScore!==previous?.maxScore||
    !Number.isFinite(candidate?.awardedScore)||candidate.awardedScore<0||
    candidate.awardedScore>candidate.maxScore||candidate.needsReview!==false||
    !String(candidate.basis||'').trim()||
    timedScoreAnswerMismatch(question,candidate,siblings)||
    timedCorrectionScoreConflict(candidate))return null;
  return candidate;
}
