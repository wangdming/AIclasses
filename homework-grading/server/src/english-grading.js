import {validAnchor} from './answer-ink.js';
import {canMarkTimedCorrection} from './timed-answer-corrections.js';

const invalid=message=>{throw Object.assign(new Error(message),{status:422});};
const clean=v=>typeof v==='string'?v.trim():'';
const cents=v=>Math.round(v*100);
const points=v=>Number.isFinite(v)&&v>0&&v<=1000&&cents(v)/100===v;
const sum=values=>values.reduce((n,v)=>n+cents(v),0)/100;
const key=v=>clean(v).normalize('NFKC').replace(/\s+/g,'');
const kinds=['choice','order','fill','writing','example'];
export const englishVersion='english-sheet-v1';

// Keep image-key evidence separate from the student's printed paper. Missing or
// conflicting transcriptions must never be filled with the pupil's response.
export function englishRubric(raw,references){
  if(!raw?.sections?.length||!Array.isArray(raw.sections)||!points(raw.fullScore)||
    !Number.isInteger(raw.sheets)||raw.sheets<1||raw.sheets>12)invalid('英语卷面总分或张数不完整');
  const images=references.filter(r=>r.mime_type?.startsWith('image/'));
  const keys=new Map(),rules=references.filter(r=>!images.includes(r)).map(r=>r.extracted_text||'');
  for(const image of images){
    let data;
    try{data=JSON.parse(image.extracted_text);}catch{invalid('英语标准图片识读版本不匹配');}
    if(!Array.isArray(data.answers))invalid('英语标准逐题答案缺失');
    rules.push(clean(data.notes));
    for(const item of data.answers){
      const id=key(item.number);
      if(!id||keys.has(id))invalid('英语标准题号缺失或重复，请核对图片顺序');
      keys.set(id,item);
    }
  }
  const seen=new Set(),questions=[],sections=[];
  let prior=0;
  for(const section of raw.sections){
    if(!points(section.total)||!Array.isArray(section.items)||!section.items.length)
      invalid('英语大题缺小题或分值');
    const criteria=clean(section.criteria);
    if(criteria&&!rules.some(text=>text.includes(criteria)))invalid('英语评分细则无法在教师标准中核实');
    const items=section.items.map(item=>{
      const number=key(item.number),sheet=item.sheet;
      if(!number||number.length>48||seen.has(number)||!kinds.includes(item.kind)||
         !Number.isInteger(sheet)||sheet<1||sheet<prior||sheet>raw.sheets||
         !clean(item.stem)||!Number.isInteger(item.slots)||item.slots<1||item.slots>30)
        invalid('英语题号、题干、题型、题序或作答张号无效');
      seen.add(number);prior=sheet;
      const source=keys.get(number),example=item.kind==='example',writing=item.kind==='writing';
      if(example&&item.maxScore!==0||!example&&item.maxScore!==null&&!points(item.maxScore))
        invalid('英语小题分值无效');
      const answer=example||writing?'':images.length?
        (source?.clear===true?clean(source.answer):''):clean(item.answer);
      const doubtful=!example&&!writing&&(!answer||!item.clear||
        (images.length?answer!==clean(item.answer):!references.some(r=>r.extracted_text?.includes(answer))));
      return {number,sheet,kind:item.kind,stem:clean(item.stem).slice(0,400),slots:item.slots,
        referenceAnswer:answer,uncertain:!!doubtful,maxScore:item.maxScore,adjustedMaxScore:item.maxScore,
        section:sections.length};
    });
    const unknown=items.filter(q=>q.maxScore===null);
    const left=cents(section.total)-items.reduce((n,q)=>n+cents(q.maxScore??0),0);
    if(unknown.length){
      const count=unknown.reduce((n,q)=>n+q.slots,0);
      if(left<=0||left%count)invalid('英语大题余分无法按作答空数精确分配，请补充分值');
      for(const q of unknown)q.adjustedMaxScore=left/count*q.slots/100;
    }else if(left!==0)invalid('英语小题满分与本大题合计不符');
    sections.push({title:clean(section.title),total:section.total,criteria});
    questions.push(...items);
  }
  if([...keys.keys()].some(id=>!seen.has(id)))invalid('卷面漏掉了教师标准中的题号');
  if(sum(sections.map(s=>s.total))!==raw.fullScore)invalid('英语大题合计与原卷总分不符');
  if(questions.length>300)invalid('单卷题量超过限制');
  // Detect interior holes as well as dropped rows at a section boundary.
  const numeric=questions.filter(q=>/^\d+$/.test(q.number));
  if(numeric.some((q,i)=>i&&Number(q.number)!==Number(numeric[i-1].number)+1))
    invalid('英语连续题号有遗漏或错序');
  return {version:englishVersion,title:clean(raw.title).slice(0,160),sheets:raw.sheets,
    fullScore:raw.fullScore,sections,questions,sources:references.map(r=>r.sha256)};
}

export function englishObjective(q,answer){
  const value=clean(answer).normalize('NFKC'),expected=q.referenceAnswer.normalize('NFKC');
  if(!expected||q.uncertain||!value)return null;
  if(q.kind==='choice'&&/^[a-z]$/i.test(expected)&&/^[a-z]$/i.test(value))
    return expected.toUpperCase()===value.toUpperCase()?q.adjustedMaxScore:0;
  if(q.kind==='order'&&/^\d+$/.test(expected)&&/^\d+$/.test(value))
    return expected===value?q.adjustedMaxScore:0;
  if(q.kind==='fill'&&value===expected)return q.adjustedMaxScore;
  return null;
}

export function englishTotal(rows,fullScore){
  return rows.length&&rows.every(r=>Number.isFinite(r.awardedScore)&&Number.isFinite(r.maxScore)&&
    r.awardedScore>=0&&r.awardedScore<=r.maxScore)&&sum(rows.map(r=>r.maxScore))===fullScore?
    sum(rows.map(r=>r.awardedScore)):null;
}
export function englishIssues(rows){
  return rows.flatMap(r=>{
    if(!r.openResponse&&!clean(r.referenceAnswer))return ['题 '+r.questionNumber+' 缺少参考答案'];
    if(!clean(r.basis)||!clean(r.studentAnswer))return ['题 '+r.questionNumber+' 缺少作答状态或评分依据'];
    if(r.studentAnswer==='未能确认作答')return ['题 '+r.questionNumber+' 请先核实实际作答'];
    return [];
  });
}

// Rebuild every score from the server's immutable rubric, including absent
// observations. The worker cannot choose the denominator or send a grand total.
export function normalizeEnglishReport(report,rubric,manifest,groupNo){
  if(rubric?.version!==englishVersion||!Array.isArray(report.observations))invalid('英语标准版本或识读结果无效');
  const count=manifest.filter(p=>p.groupNo===groupNo).length;
  if(!count||report.pages.length!==count||report.pages.some((p,i)=>p.sequenceNo!==i+1))
    invalid('英语原图和识读张数或顺序不符');
  const pages=report.pages.map(p=>({sequenceNo:p.sequenceNo,unreadable:p.unreadable===true,questions:[]}));
  const items=[],regions=new Map();
  for(const q of rubric.questions){
    if(q.kind==='example')continue;
    const page=pages[q.sheet-1]||pages.at(-1),sequenceNo=page.sequenceNo,questionIndex=page.questions.length;
    const matches=report.observations.filter(o=>o.number===q.number);
    const o=matches.length===1&&matches[0].sheet===q.sheet&&q.sheet===sequenceNo?matches[0]:null;
    const writing=q.kind==='writing',answer=clean(o?.answer),maxScore=q.adjustedMaxScore;
    const reliable=count===rubric.sheets&&!page.unreadable;
    const blank=reliable&&o?.state==='blank'&&!answer,visible=o?.state==='answered'&&!!answer;
    const studentAnswer=blank?'未填写':answer||'未能确认作答';
    let awardedScore=null,basis='',needsReview=q.maxScore===null||writing||q.uncertain||!reliable;
    if(blank){awardedScore=0;basis='作答区完整可见，未填写。';}
    else if(visible&&(writing||q.referenceAnswer&&!q.uncertain)){
      awardedScore=englishObjective(q,answer);
      if(awardedScore!==null)basis=awardedScore===maxScore?'与教师答案一致。':'与教师答案不符。';
      else{
        const score=o.score;
        if(score?.number===q.number&&score.answer===answer&&score.maxScore===maxScore&&
          (points(score.awardedScore)||score.awardedScore===0)&&score.awardedScore<=maxScore&&clean(score.basis)){
          awardedScore=score.awardedScore;basis=clean(score.basis);needsReview||=score.review!==false;
        }
      }
    }
    if(awardedScore===null){needsReview=true;basis=q.uncertain?'教师标准答案待核对。':
      !visible?'核对题号、作答区域及涂改。':'未取得可靠评分，请核对原图。';}
    if(q.sheet>count)basis='缺少第 '+q.sheet+' 张原图，请核实是否另交或漏扫。';
    if(q.maxScore===null)basis+=' 题分按本大题余分和作答空数建议，请核对。';
    const row={sequenceNo,questionIndex,questionNumber:q.number,prompt:q.stem,studentAnswer,
      referenceAnswer:q.referenceAnswer,rawMaxScore:q.maxScore,maxScore,awardedScore,basis,needsReview,
      section:q.section,...(q.sheet>count?{missingPhoto:true,expectedSheet:q.sheet}:{}),openResponse:writing,isComposition:false,marginalNotes:[],sourceType:'uploaded_reference'};
    if(reliable&&(visible||blank)&&!writing&&validAnchor(o.region)&&Number.isFinite(o.region.confidence)&&
       o.region.w*o.region.h<=.2&&o.region.h<=.55){
      const {x,y,w,h,confidence}=o.region;
      const id=[sequenceNo,x,y,w,h].join('/');
      if(regions.has(id))delete regions.get(id).answerRegion;
      else{row.answerRegion={x,y,w,h,confidence};regions.set(id,row);}
    }
    page.questions.push({number:q.number,prompt:q.stem,studentAnswer});
    items.push(row);
  }
  report.answerMarks=[];
  for(const r of items)if(canMarkTimedCorrection(r)&&r.answerRegion&&r.referenceAnswer.length<=120&&
    !/[\r\n]/.test(r.referenceAnswer))report.answerMarks.push({sequenceNo:r.sequenceNo,
      questionIndex:r.questionIndex,...r.answerRegion,correctAnswer:r.referenceAnswer});
  report.pages=pages;report.paperTitle=rubric.title;report.englishVersion=englishVersion;
  report.englishSections=rubric.sections;
  // Only the teacher can bind an English paper to a roster entry.
  report.identity={...report.identity,reason:report.identity?.reason||'请核对原卷并选择学生'};
  for(const field of ['filledStudentNumber','handwrittenStudentNumber'])
    if(!clean(report.identity[field]))delete report.identity[field];
  report.scoringIssues=count===rubric.sheets?[]:['张数与标准不一致，请核对缺页或混页'];
  if(count!==rubric.sheets)for(const p of pages)p.unreadable=true;
  const provisionalScore=englishTotal(items,rubric.fullScore);
  return {items,issues:report.scoringIssues,summary:{sourceType:'uploaded_reference',fullScore:rubric.fullScore,
    provisionalScore,awardedScore:null,needsReview:items.some(r=>r.needsReview)||!!report.scoringIssues.length}};
}
