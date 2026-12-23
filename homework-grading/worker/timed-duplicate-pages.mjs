const contentKey=value=>String(value||'').normalize('NFKC').toLowerCase()
  .replace(/[\s\p{P}\p{S}]/gu,'');
const questionKey=question=>{
  const key=contentKey(question?.prompt);
  return key.length>=12?key:null;
};
const numberKey=question=>String(question?.number||'').normalize('NFKC')
  .replace(/^[一二三四五六七八九十]\s*[-—]*/,'').replace(/[.．、\s]/g,'');
const nearIdenticalPrompt=(first,second)=>{
  const a=contentKey(first?.prompt),b=contentKey(second?.prompt);
  if(a.length<12||b.length<12||Math.abs(a.length-b.length)>Math.max(a.length,b.length)*.12)return false;
  if(a===b)return true;
  if(numberKey(first)!==numberKey(second)||Math.max(a.length,b.length)>500)return false;
  const row=Array.from({length:b.length+1},(_,index)=>index);
  for(let i=1;i<=a.length;i++){
    let previous=row[0];row[0]=i;
    for(let j=1;j<=b.length;j++){
      const above=row[j];
      row[j]=Math.min(row[j]+1,row[j-1]+1,previous+(a[i-1]===b[j-1]?0:1));
      previous=above;
    }
  }
  return row[b.length]<=Math.max(a.length,b.length)*.12;
};
const overlap=(first,second)=>{
  return (first?.questions||[]).filter(question=>(second?.questions||[]).some(other=>
    nearIdenticalPrompt(question,other))).length;
};

export function suspiciousTimedPagePairs(pages){
  const sorted=[...(pages||[])].sort((a,b)=>a.sequenceNo-b.sequenceNo),pairs=[];
  for(let index=0;index<sorted.length-1;index++){
    const first=sorted[index],second=sorted[index+1];
    if(second.sequenceNo!==first.sequenceNo+1)continue;
    const count=overlap(first,second);
    if(count>=2)pairs.push({first:first.sequenceNo,second:second.sequenceNo,count});
  }
  return pairs;
}

// A model can label the preceding reading-material page with the number of the
// first question on the next page. Require an earlier blank material row and a
// same-number real question on the immediately following page before removal.
export function pruneTimedMaterialPlaceholders(report){
  const pages=[...(report.pages||[])].sort((a,b)=>a.sequenceNo-b.sequenceNo);
  const isBlank=value=>/^(?:未填写|未作答|无作答)?$/.test(String(value||'').trim());
  const materialOnly=question=>{
    const prompt=String(question?.prompt||'');
    return /阅读材料|材料页|阅读文本|材料[一二三四五六七八九十\d]|文章/.test(prompt)&&
      isBlank(question.studentAnswer);
  };
  const removed=[];
  const updated=pages.map(page=>({...page,questions:(page.questions||[]).filter(question=>{
    if(!materialOnly(question))return true;
    const later=pages.find(other=>other.sequenceNo===page.sequenceNo+1);
    const continuation=(later?.questions||[]).some(other=>
      contentKey(other.number)===contentKey(question.number)&&
      !materialOnly(other));
    if(!continuation)return true;
    removed.push({sequenceNo:page.sequenceNo,questionNumber:question.number});
    return false;
  })}));
  const keep=item=>!removed.some(row=>row.sequenceNo===item.sequenceNo&&
    contentKey(row.questionNumber)===contentKey(item.questionNumber||item.number));
  return {...report,pages:updated,
    confirmedErrors:(report.confirmedErrors||[]).filter(keep),
    pendingItems:(report.pendingItems||[]).filter(keep),
    removedMaterialPlaceholders:removed};
}

// Re-read only the suspect earlier photo. An independent single-photo result must
// retain its unique visible questions and remove the cross-photo overlap.
export async function recoverTimedDuplicatePages(report,recognizePage){
  const pages=[...(report.pages||[])],recovered=[],unresolved=[],removed=[];
  for(const pair of suspiciousTimedPagePairs(pages)){
    const first=pages.find(page=>page.sequenceNo===pair.first);
    const second=pages.find(page=>page.sequenceNo===pair.second);
    const duplicated=question=>(second.questions||[]).some(other=>nearIdenticalPrompt(question,other));
    const unique=(first.questions||[]).filter(question=>!duplicated(question));
    let candidate=null;
    for(const variant of ['original','enhanced']){
      try{
        const result=await recognizePage({sequenceNo:pair.first,variant});
        if(result?.sequenceNo!==pair.first||!Array.isArray(result.questions)||!result.questions.length)continue;
        if(first.printedPage!==null&&result.printedPage!==null&&
          first.printedPage!==result.printedPage)continue;
        const retained=unique.every(question=>(result.questions||[]).some(other=>
          questionKey(question)&&questionKey(question)===questionKey(other)||
          numberKey(question)&&numberKey(question)===numberKey(other)));
        if(!retained||overlap(result,second)>=pair.count)continue;
        candidate=result;break;
      }catch{/* A failed verification never deletes recognized work. */}
    }
    if(!candidate){unresolved.push(pair);continue;}
    const kept=new Set(candidate.questions.map(question=>contentKey(question.number)));
    for(const question of first.questions||[])
      if(!kept.has(contentKey(question.number))&&duplicated(question))
        removed.push({sequenceNo:pair.first,number:contentKey(question.number)});
    pages[pages.indexOf(first)]={...candidate,sequenceNo:pair.first};
    recovered.push(pair);
  }
  const keepItem=item=>!removed.some(question=>item.sequenceNo===question.sequenceNo&&
    contentKey(item.questionNumber||item.number)===question.number);
  return {...report,pages,confirmedErrors:(report.confirmedErrors||[]).filter(keepItem),
    pendingItems:(report.pendingItems||[]).filter(keepItem),
    recoveredDuplicatePages:recovered,unresolvedDuplicatePages:unresolved};
}
