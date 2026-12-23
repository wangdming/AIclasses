// A visible running grade must not promote a paper to reviewed or change an export.
import {englishTotal,englishVersion} from './english-grading.js';
import {timedQuestionKey} from './answer-ink.js';
const cents=value=>Math.round(value*100);
export function calculatedTotal(rows,expected){
  if(!Array.isArray(rows)||!rows.length||!Number.isFinite(expected)||expected<=0||expected>100)return null;
  const seen=new Set(),labels=new Set();
  let earned=0,max=0,essay=0;
  for(const r of rows){
    const id=r.sequenceNo+':'+r.questionIndex;
    if(seen.has(id)||!Number.isFinite(r.maxScore)||r.maxScore<0||
      !Number.isFinite(r.awardedScore)||r.awardedScore<0||r.awardedScore>r.maxScore)return null;
    seen.add(id);
    const label=timedQuestionKey(r.questionNumber);
    if(r.maxScore>0){
      if(!label||labels.has(label))return null;
      labels.add(label);
    }
    if(r.isComposition)essay+=cents(r.maxScore);
    max+=cents(r.maxScore);earned+=cents(r.awardedScore);
  }
  if(max!==cents(expected)||essay>3000||max-essay>7000||earned>max)return null;
  return earned/100;
}
export function workingPaper(g){
  const current=g.edited_result||g.analysis;
  if(!current?.questionScores?.length)return {report:current,total:g.final_score??null};
  const audit=g.analysis?.manualAudit;
  const pending=audit&&!((g.edited_result?.manualAudit?.appliedAt)&&
    (g.edited_result.manualAudit.round??1)===(audit.round??1));
  const decisions=pending?audit.tasks.filter(t=>t.decision?.source==='teacher'):[];
  const rows=decisions.length?current.questionScores.map(row=>{
    const t=decisions.find(t=>t.sequenceNo===row.sequenceNo&&t.questionIndex===row.questionIndex&&
      t.questionNumber===row.questionNumber&&t.maxScore===row.maxScore);
    if(!t)return row;
    const d=t.decision;
    return {...row,awardedScore:d.score,basis:d.text,needsReview:false,
      ...(d.score===row.maxScore?{answerAnchor:null}:{}),
      ...(d.essayOmitted?{essayOmitted:true,studentAnswer:'未填写',marginalNotes:[],answerAnchor:null,answerRegion:null}:{})};
  }):current.questionScores;
  const total=(current.englishVersion===englishVersion?englishTotal:calculatedTotal)(rows,current.scoring?.fullScore);
  if(!decisions.length)return {report:current,total:g.final_score??total};
  return {report:{...current,questionScores:rows,scoring:{...current.scoring,needsReview:true,
    awardedScore:null,provisionalScore:total}},total,staged:true};
}
