import {timedQuestionKey} from './answer-ink.js';
// New providers report typed findings. Older prompts still supply prose. A
// negative statement must never be cleared just because its wording changed.
export const findingCodes=['example_only','section_missing','optional_detail','unreadable',
  'missing_answer','ambiguous_number','conflicting_score','unknown'];
export const hardEvidence=text=>{
  const s=String(text).normalize('NFKC').replace(/\s+/gu,'');
  return /(?:无法|不能|难以|未能|不[可易])(?:清楚|清晰|准确|完整)?(?:识读|识别|看清|判读|辨认|辨别|分辨|读出|辨清)|看不清|模糊不清|无法确定答案|答案(?:错误|矛盾|冲突)|题号(?:重复|冲突)/u.test(s)||
    /图表|表格|插图|原图|扫描|图示|题干|选项/u.test(s)&&/缺失|残缺|截断|不完整|不清晰|模糊|遮挡|缺页/u.test(s);
};

// A warning is eligible only after independent coverage and scale checks.
export const advisoryWithEvidence=s=>!hardEvidence(s)&&(
  /已用文字证据说明|已按细则处理|依据逐题分值核算|已依据原文答案串/.test(s)||
  /示例答案|仅给示例|评分细则|扣分点|给分细则/.test(s)&&/未列明|未明确列出|未提供专属|答案不唯一|只给示例/.test(s)||
  /插图|图示|图表/.test(s)&&/建议核对原图/.test(s)&&!/无法|冲突|不一致/.test(s)
);
export function classifyFindings(raw,questions,verified){
  if(raw===undefined)return {warnings:[],blocks:[]};
  if(!Array.isArray(raw)||raw.length>30)throw new Error('评分标准风险清单无效');
  const warnings=[],blocks=[];
  for(const item of raw){
    const code=item?.code,number=typeof item?.number==='string'?item.number.trim():'';
    const detail=typeof item?.detail==='string'?item.detail.trim():'';
    const checked=questions.filter(q=>q.number===number&&q.maxScore>0&&q.answer&&q.criteria);
    const prefix=timedQuestionKey(number);
    const typed=Object.hasOwn(item||{},'scope');
    const scoped=(code==='section_missing'||typed&&item.scope==='section')&&/^[一二三四五六七八九十]+(?:\([一二三四五六七八九十]+\))?$/.test(prefix)?
      questions.filter(q=>q.maxScore>0&&timedQuestionKey(q.number).startsWith(prefix)&&
        /^(?:\([一二三四五六七八九十]+\))?\d/.test(timedQuestionKey(q.number).slice(prefix.length))):[];
    const subtotal=scoped.reduce((n,q)=>n+q.maxScore,0);
    const claims=[...detail.matchAll(/(\d+(?:\.\d+)?)\s*分/g)];
    const noBreakdown=claims.length===1&&scoped.every(q=>/推定分值/.test(q.criteria))&&
      /^(?:仅|只)(?:给出|列出|标明)(?:大题|小节|分区)总分\d+(?:\.\d+)?分[,，]未(?:列出|说明|标注)每小题的?(?:具体)?分值[。.]?$/.test(detail.replace(/\s+/g,''));
    const section=scoped.length>1&&scoped.every(q=>q.answer&&q.criteria)&&
      (noBreakdown||/(?:未|没|缺|无).{0,10}(?:总分|合计|小计|分区分值)/u.test(detail))&&
      claims.every(m=>Math.abs(Number(m[1])-subtotal)<.001);
    let supported=section||!scoped.length&&checked.length===1;
    if(typed){
      const selected=item.scope==='question'?checked:item.scope==='section'?scoped:
        item.scope==='document'&&!number?questions.filter(q=>q.maxScore>0):[];
      const sum=selected.reduce((s,q)=>s+q.maxScore,0);
      const total=item.expectedTotal;
      supported=selected.length>0&&(item.scope!=='question'||selected.length===1)&&
        selected.every(q=>q.answer&&q.criteria&&q.maxScore>0)&&
        (total===null||Number.isFinite(total)&&Math.abs(total-sum)<.001)&&
        claims.every(m=>Math.abs(Number(m[1])-sum)<.001);
      if(code==='section_missing'&&/未(?:逐题|列|标|明).{0,8}(?:每|各|小题|单题).*分值|未分配|未细分/u.test(detail))
        supported=supported&&selected.every(q=>/推定|明示|印刷|题干|原文|底稿/.test(q.criteria));
    }
    const allow=verified&&detail.length>0&&detail.length<=200&&!hardEvidence(detail)&&
      supported&&['example_only','section_missing','optional_detail'].includes(code)&&
      !/冲突|答案缺失|缺少答案|无法判断|不一致|无依据|无法确定|不符|矛盾|分值错误|题号缺失|无法归属|无法计分|无法评分|答案不明|无法对应|证据不足/.test(detail);
    (allow?warnings:blocks).push((number?number.slice(0,40)+' ':'')+(detail.slice(0,200)||'待核对的评分依据'));
  }
  return {warnings,blocks};
}

// Same postcondition for the worker and the persisted worker endpoint.
export function rubricBlockers(rubric){
  const [doc]=rubric.documents;
  const issues=[...rubric.issues,...rubric.documents.flatMap(d=>d.unresolved)];
  if(rubric.documents.length!==1)issues.push('需要唯一一份可用评分标准');
  for(const item of doc.questions){
    if(item.maxScore==null)issues.push('题 '+item.number+' 未确定原始分值');
    if(item.maxScore>0&&(!item.answer||!item.criteria))issues.push('题 '+item.number+' 缺少可核对的答案或给分依据');
  }
  const total=doc.normalization?.fullScore;
  if(![70,100].includes(total)||doc.questions.some(q=>!Number.isFinite(q.normalizedMaxScore))||
     Math.abs(doc.questions.reduce((n,q)=>n+q.normalizedMaxScore,0)-total)>.001)
    issues.push('分制与逐题满分尚未核实');
  return [...new Set(issues)];
}

// Teacher PDFs sometimes place a standalone answer key before “解析”.
// Accept only a unique, numbered, unnested question with an immediately
// preceding mark count and an unambiguous sequence of short responses.
export function printedShortKeys(text){
  const counts=new Map(),keys=new Map();
  let major='',id='',previous='',section=false,child=false;
  for(const raw of String(text||'').split(/\r?\n/)){
    const line=raw.trim();
    if(!line)continue;
    const heading=/^([一二三四五六七八九十]+)、/.exec(line);
    const number=/^([1-9]\d?)[.．、]/.exec(line);
    if(heading){major=heading[1];section=false;id='';}
    else if(/^[（(][一二三四五六七八九十]+[）)]/.test(line)){section=true;id='';}
    else if(major&&!section&&number){
      id=major+'-'+number[1];child=false;
      counts.set(id,(counts.get(id)||0)+1);
    }else if(id&&/^[（(]\d+[）)]/.test(line))child=true;
    else if(id&&!child){
      const answer=/^(.{1,80}?)\s+(?:答案)?解析\s*[:：]/u.exec(line)?.[1];
      if(answer){
        const parts=answer.split(/\s+/u);
        const score=Number(/(?:^|[^.\d])([1-9]\d?)\s*分[。)）]?$/u.exec(previous)?.[1]);
        if(keys.has(id)||parts.length!==score||score<2||score>12||
           !parts.every(v=>/^(?:[\p{Script=Han}]{1,3}|\d{1,3}|[①-⑳√×])$/u.test(v))||
           !parts.some(v=>/^[①-⑳√×]$/u.test(v)))keys.set(id,null);
        else keys.set(id,{answer:parts.join(' '),score});
      }
    }
    previous=line;
  }
  return new Map([...keys].filter(([id,v])=>counts.get(id)===1&&v));
}

export function applyPrintedShortKeys(source,questions,notices){
  for(const [id,key] of printedShortKeys(source)){
    const matched=questions.filter(q=>timedQuestionKey(q.number)===timedQuestionKey(id));
    const q=matched[0];
    if(matched.length!==1||q.isComposition||q.maxScore!==key.score)continue;
    const compact=v=>v.replace(/[\s、，,;；]+/gu,'');
    if(compact(q.answer)===compact(key.answer)){
      q.answer=key.answer;
      continue;
    }
    q.answer=key.answer;
    q.analysis='';
    q.criteria='按教师提供的短答案顺序逐空核对，保留原题分值及明确给分细则。';
    notices.push('题 '+id+' 多空短答案已按教师标准解析前的独立原文校正');
  }
}

// Match the entire arithmetic statement. An extra qualification, a partial
// sum or a different scale must not be accepted from a phrase alone.
export function verifiedTotalNote(note,questions){
  const text=note.normalize('NFKC').replace(/\s+/gu,'');
  const m=/^(?:文档|原文|试卷|评分标准)?(?:未明示|未标明|未标注|未写明|没有标明)(?:全卷|整卷|试卷)?总分[,。;]?(?:已)?(?:根据|按|依据)(?:各题|各小题|逐题)(?:分值|满分|分数)?(?:合计|加总|相加|求和)(?:推定|推算|计算|确定|核算)?(?:为|得)?(\d+(?:\.\d+)?)分[。.]?$/u.exec(text);
  return !!m&&questions.every(q=>Number.isFinite(q.maxScore)&&(!q.maxScore||q.answer&&q.criteria))&&
    Math.abs(Number(m[1])-questions.reduce((n,q)=>n+q.maxScore,0))<.001;
}

export function completeEssayOmission(text,questions,notices){
  const essays=questions.filter(q=>q.isComposition&&q.maxScore>0);
  if(essays.length!==1||essays[0].answer)return;
  const q=essays[0],major=/^([一二三四五六七八九十]+)(?:1)?$/.exec(timedQuestionKey(q.number))?.[1];
  if(!major||questions.some(v=>v!==q&&timedQuestionKey(v.number).startsWith(major)))return;
  const lines=text.normalize('NFKC').split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  const line=lines.at(-1);
  if(!line||lines.filter(s=>s.startsWith(major)).length!==1||
     !new RegExp('^'+major+'(?:[、.:]|\\s)\\s*(?:习作|作文)?[：:]?\\s*略[。.]?$').test(line))return;
  q.answer='略';
  q.criteria='教师标准本题标明略，按题干要求和适用的学校或年级作文评分标准核对正文。';
  notices.push('题 '+q.number+' 已按教师标准末行补回作文参考答案标记，学生提交状态单独核验');
}

// The OCR text of a multi-section answer sheet can put several independent
// answers on a single line. Circled digits, nested (1) and decimals in prose
// do not establish a section. Only accept unbroken runs starting at one.
export function inlineSections(text){
  const runs=new Map(),seen=new Set();
  let major='',current='',lines=[];
  const finish=()=>{
    if(!current)return;
    if(seen.has(current)){runs.delete(current);return;}
    seen.add(current);
    const ids=[...lines.join('\n').matchAll(/(?:^|\s)([1-9]\d?)\s*[.、](?=\s*\S)/gu)].map(m=>Number(m[1]));
    if(ids.length>=2&&ids.every((v,i)=>v===i+1))runs.set(current,ids.map(n=>current+'-'+n));
  };
  for(const raw of String(text||'').normalize('NFKC').split(/\r?\n/)){
    const line=raw.trim();
    const m=/^([一二三四五六七八九十]+)?\s*\(([一二三四五六七八九十]+)\)\s*(?=1\s*[.、])/.exec(line);
    if(m&&(m[1]||major)){
      finish();major=m[1]||major;current=major+'('+m[2]+')';
      lines=[line.slice(m[0].length)];
    }else if(/^【图片第|^[一二三四五六七八九十]+(?:[、.\s]|\d)/.test(line)){
      finish();current='';major='';
    }else if(current)lines.push(line);
  }
  finish();
  return [...runs.values()].flat();
}
export function inlineCoverage(text,questions){
  const known=questions.filter(q=>q.maxScore>0).map(q=>timedQuestionKey(q.number));
  const missing=inlineSections(text).filter(number=>{
    const key=timedQuestionKey(number);
    return !known.some(k=>k===key||k.startsWith(key+'('));
  });
  return missing.length?['教师标准小节中存在独立编号，需分别列出每项答案和分值，缺 '+missing.join('、')]:[];
}

// Infer one unnamed weight only if *every* other point can be read directly,
// not from the model's proposed distribution. An activity total applies only
// if the activity actually contains one and only one major section.
export function activityWeights(source){
  const result=new Map();
  const sections=String(source||'').normalize('NFKC').split(/(?=^活动[一二三四五六七八九十]+\s*:)/m);
  for(const text of sections){
    const top=/^活动[一二三四五六七八九十]+\s*:[^\n]{1,60}共\s*(\d+)\s*分\s*\n([一二三四五六七八九十]+)\s*、/.exec(text);
    if(!top||text.match(/^[一二三四五六七八九十]+\s*、/gm)?.length!==1||/^[（(][一二三四五六七八九十]+[）)]/m.test(text))continue;
    const blocks=text.split(/(?=^\s*\d+[.、])/m).filter(v=>/^\s*\d+[.、]/.test(v));
    if(blocks.length<3||blocks.some((v,i)=>Number(/^\s*(\d+)/.exec(v)[1])!==i+1))continue;
    const parts=[];
    for(const [i,block] of blocks.entries()){
      const children=block.split(/(?=^\(\d+\))/m).filter(v=>/^\(\d+\)/.test(v));
      const sub=children.length>=2&&children.every((v,j)=>v.startsWith('('+(j+1)+')')&&/\d+\s*分/.test(v));
      for(const [j,v] of (sub?children:[block]).entries()){
        const claims=[...v.matchAll(/(?:[。!?)]|共)\s*(\d+)\s*分(?=\s|$)/g)];
        const all=[...v.matchAll(/(\d+)\s*分/g)];
        const points=claims.length===1&&all.length===1?Number(claims[0][1]):
          claims.length===1&&/每(?:横线|空)\s*\d+\s*分,共\s*\d+\s*分/.test(v)&&all.length===2?Number(claims[0][1]):null;
        parts.push({number:top[2]+'-'+(i+1)+(sub?'('+(j+1)+')':''),points,unknown:all.length===0});
      }
    }
    const gap=parts.filter(v=>v.unknown);
    if(gap.length!==1||parts.some(v=>!v.unknown&&!v.points))continue;
    const residual=Number(top[1])-parts.reduce((s,v)=>s+(v.points||0),0);
    if(residual>0&&residual<Number(top[1]))result.set(gap[0].number,{total:Number(top[1]),parts,residual});
  }
  return result;
}
export function applyActivityWeights(source,questions,kept,notices){
  for(const [number,{parts,residual,total}] of activityWeights(source)){
    const rows=questions.filter(q=>q.number.startsWith(number.split('-')[0])&&q.maxScore>0);
    if(rows.length!==parts.length||!parts.every(p=>rows.some(q=>q.number===p.number&&
      (p.unknown||q.maxScore===p.points)&&!kept.has(q.number)&&!q.isComposition)))continue;
    const row=rows.find(q=>q.number===number);
    if(row.maxScore===residual)continue;
    const sum=questions.reduce((s,q)=>s+(q===row?residual:q.maxScore),0);
    if(sum!==100||questions.some(q=>q.maxScore==null)||questions.filter(q=>q.isComposition&&q.maxScore===30).length!==1)continue;
    const reason='推定分值，按原文活动总分'+total+'分减去其他明示分值，剩余'+residual+'分。';
    notices.push('题 '+number+' '+reason);
    const specific=String(row.criteria||'').split(/[。；]/).filter(v=>v.trim()&&!/分|满分|分值|每空|推定/.test(v));
    row.criteria=reason+(specific.length?specific.join('；'):'按教师标准列出的作答要求逐项核对。');
    row.maxScore=residual;
    for(const q of questions)q.adjustedMaxScore=q.maxScore;
  }
}
