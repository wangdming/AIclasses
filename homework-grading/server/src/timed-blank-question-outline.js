import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const compact=value=>String(value||'').normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu,'');
const sectionChars='一二三四五六七八九十';
const key=value=>compact(value);
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];

// PDF text is printed evidence. A question number is trusted only when it sits
// on the repeated left margin and exists in the uploaded scoring standard.
export function timedQuestionOutlineFromTextPages(textPages,rubric){
  const documents=rubric?.documents||[];
  if(documents.length!==1||!Array.isArray(textPages)||!textPages.length)return null;
  const rubricKeys=new Set(documents[0].questions.filter(q=>q.maxScore>0).map(q=>key(q.number)));
  const essays=documents[0].questions.filter(q=>q.isComposition&&q.maxScore>0);
  const numberXs=textPages.flatMap(items=>items.filter(item=>/^\d{1,2}[.．、]$/.test(
    String(item.str||'').trim())).map(item=>Number(item.x)).filter(Number.isFinite));
  if(numberXs.length<3)return null;
  const buckets=new Map();
  for(const x of numberXs){const bucket=Math.round(x/8);buckets.set(bucket,(buckets.get(bucket)||0)+1);}
  const [dominant,count]=[...buckets].sort((a,b)=>b[1]-a[1])[0];
  if(count<3||count<numberXs.length*.45)return null;
  const left=median(numberXs.filter(x=>Math.abs(x-dominant*8)<=5));
  const pages=[];let section='';
  for(const [pageIndex,items] of textPages.entries()){
    const rows=[];
    for(const item of items.filter(item=>Number.isFinite(item.x)&&Number.isFinite(item.y))){
      const row=rows.find(row=>Math.abs(row.y-item.y)<=2);
      if(row)row.items.push(item);
      else rows.push({y:item.y,items:[item]});
    }
    rows.sort((a,b)=>b.y-a.y);
    const entries=[];let parent=null;
    for(const row of rows){
      row.items.sort((a,b)=>a.x-b.x);
      const first=row.items.find(item=>Math.abs(item.x-left)<=6);
      if(!first)continue;
      const start=row.items.indexOf(first);
      const head=row.items.slice(start).filter(item=>item.x-first.x<95)
        .map(item=>String(item.str||'')).join('').trim();
      const major=new RegExp('^(['+sectionChars+'])[\\s、.．]*[、.．]').exec(head);
      if(major){
        section=major[1];parent=null;
        if(essays.length===1&&key(essays[0].number).startsWith(section))
          entries.push({number:essays[0].number,major:section,root:null,part:null,
            prompt:'',kind:'composition',pdfX:first.x,pdfY:row.y});
        continue;
      }
      const root=/^(\d{1,2})\s*[.．、]/.exec(head);
      if(root&&section){
        const value=Number(root[1]);parent=value;
        const stem=section+value;
        if(rubricKeys.has(stem)||[...rubricKeys].some(k=>k.startsWith(stem)&&k.length>stem.length))
          entries.push({number:section+'-'+value,major:section,root:value,part:null,
            prompt:head.slice(root[0].length),kind:'question',pdfX:first.x,pdfY:row.y});
        continue;
      }
      const child=/^[（(]\s*(\d{1,2})\s*[）)]/.exec(head);
      if(child&&section&&parent!==null){
        const part=Number(child[1]),stem=section+parent;
        if(rubricKeys.has(stem)||rubricKeys.has(stem+part))
          entries.push({number:section+'-'+parent+'('+part+')',major:section,root:parent,
            part,prompt:head.slice(child[0].length),kind:'question',pdfX:first.x,pdfY:row.y});
      }
    }
    const childParents=new Set(entries.filter(entry=>entry.part!==null)
      .map(entry=>entry.major+entry.root));
    pages.push({printedPage:pageIndex+1,entries:entries.filter(entry=>
      entry.part!==null||!childParents.has(entry.major+entry.root)),
      printedText:compact(items.map(item=>item.str).join(''))});
  }
  return pages.some(page=>page.entries.some(entry=>entry.kind==='question'))?pages:null;
}

export async function readTimedBlankQuestionOutline(pdfBytes,rubric){
  let document;
  try{
    document=await pdfjs.getDocument({data:new Uint8Array(pdfBytes),isEvalSupported:false,
      useSystemFonts:true}).promise;
    const pages=[],heights=[],widths=[];
    for(let number=1;number<=document.numPages;number++){
      const page=await document.getPage(number),content=await page.getTextContent();
      const viewport=page.getViewport({scale:1});
      heights.push(viewport.height);widths.push(viewport.width);
      pages.push(content.items.map(item=>({str:item.str,
        x:Number(item.transform?.[4]),y:Number(item.transform?.[5])})));
    }
    const outline=timedQuestionOutlineFromTextPages(pages,rubric);
    if(outline)for(let index=0;index<outline.length;index++){
      outline[index].pdfHeight=heights[index];outline[index].pdfWidth=widths[index];
    }
    return outline;
  }finally{await document?.destroy().catch(()=>{});}
}

export function skipTimedBlankEssayRecovery(essay,report,outline){
  return essay?.isComposition===true&&essay.maxScore===30&&essay.awardedScore===0&&
    /^(?:|无|未填写|未作答|无作答|未提供照片)$/.test(String(essay.studentAnswer||'').trim())&&
    Array.isArray(outline)&&outline.some(page=>
      page.printedText.includes('标题')&&
      (report?.missingPrintedPages||[]).includes(page.printedPage));
}

const sharedText=(source,recognized)=>{
  const a=compact(source),b=compact(recognized);
  return a.length>=2&&b.includes(a.slice(0,Math.min(6,a.length)));
};

// Change numbering only when the complete printed question sequence and each
// question's wording corroborate the positional mapping. Ambiguity stays visible.
export function alignTimedQuestionsToBlankOutline(report,rubric,outline){
  if(!Array.isArray(outline)||!rubric?.documents?.length)return {aligned:[],unresolved:[]};
  const aligned=[],unresolved=[];
  for(const page of report?.pages||[]){
    const printed=outline.find(item=>item.printedPage===page.printedPage);
    if(!printed)continue;
    const expected=printed.entries;
    const next=outline.find(item=>item.printedPage===page.printedPage+1);
    if(next?.printedText.includes('标题')&&
      !report.pages.some(item=>item.printedPage===next.printedPage))
      for(const question of page.questions||[]){
        const answer=compact(question.studentAnswer);
        if(!expected.some(entry=>entry.kind==='composition'&&
          key(entry.number)===key(question.number))||
          /^(?:无|未填写|未作答|无作答)$/.test(String(question.studentAnswer||'').trim())||
          answer.length<2||answer.length>50||
          !printed.printedText.includes(answer)&&answer.length>12)continue;
        question.templateIgnoredShortAnswer=question.studentAnswer;
        question.studentAnswer='未填写';
        aligned.push({sequenceNo:page.sequenceNo,printedPage:page.printedPage,
          from:question.number,to:question.number,reason:'missing_composition_writing_page'});
      }
    const essayPages=new Set(outline.filter(item=>item.entries.some(entry=>
      entry.kind==='composition')).map(item=>item.printedPage));
    if(!essayPages.has(page.printedPage))for(let index=page.questions.length-1;index>=0;index--){
      const question=page.questions[index],answer=compact(question.studentAnswer);
      if(!/^(?:五|作文|习作)$/.test(String(question.number||'').trim())||
        expected.some(entry=>key(entry.number)===key(question.number))||
        answer.length<30||answer.length>500||
        !report.pages.some(later=>later.sequenceNo>page.sequenceNo&&
          later.questions.some(other=>/^(?:五|作文|习作)$/.test(String(other.number||'').trim()))))continue;
      const coverage=value=>{
        const grams=Array.from({length:Math.max(0,value.length-3)},(_,offset)=>value.slice(offset,offset+4));
        return grams.length?grams.filter(gram=>printed.printedText.includes(gram)).length/grams.length:0;
      };
      if(coverage(answer)<.7||coverage(compact(question.prompt))<.5)continue;
      page.questions.splice(index,1);
      aligned.push({sequenceNo:page.sequenceNo,printedPage:page.printedPage,
        questionIndex:index,from:question.number,to:null,reason:'printed_passage_not_essay'});
    }
    if(expected.every(entry=>(page.questions||[]).some(question=>
      key(question.number)===key(entry.number))))continue;
    // Recognition runs before grading. Match printed wording, not model score
    // or the current number, which may have drifted after a long reading page.
    const candidates=(page.questions||[]).map((question,questionIndex)=>({question,questionIndex}))
      .filter(({question})=>String(question.prompt||'').trim()&&
      !/^(?:活动[一二三四五六七八九十]|阅读材料|章节标题)/.test(String(question.number||'')));
    const matched=expected.map(entry=>{
      const options=candidates.filter(({question})=>entry.kind==='composition'?
        /作文|习作|写作|栏目|作品集/.test(question.prompt||''):
        sharedText(entry.prompt,question.prompt));
      return options.length===1?options[0]:null;
    });
    if(matched.some(item=>!item)||
      matched.some((item,index)=>index>0&&item.questionIndex<=matched[index-1].questionIndex)){
      if(expected.length)unresolved.push({sequenceNo:page.sequenceNo,
        printedPage:page.printedPage,expected:expected.length,matched:matched.filter(Boolean).length});
      continue;
    }
    for(const [index,entry] of expected.entries()){
      const {question,questionIndex}=matched[index];
      if(key(question.number)===key(entry.number))continue;
      aligned.push({sequenceNo:page.sequenceNo,printedPage:page.printedPage,
        questionIndex,from:question.number,to:entry.number});
      question.number=entry.number;
    }
  }
  return {aligned,unresolved};
}
