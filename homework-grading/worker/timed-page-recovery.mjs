// Keep pages returned by the whole-paper pass, and recover only pages with no questions.
export const truncatedTimedOutput=(error,limit)=>error?.finishReason==='length'||
  Number.isFinite(error?.usage?.outputTokens)&&error.usage.outputTokens>=limit;
export const recoverableTimedOutput=error=>error?.code==='invalid_output';

export function emptyTimedReport(){
  const region=()=>({classValue:'',studentNumber:'',box:null,toolScore:null,doubtReason:''});
  return {paperTitle:'',identity:{region1:region(),region2:region(),conflict:false,reason:''},
    pages:[],confirmedErrors:[],pendingItems:[],missingPrintedPages:[],
    scoring:{compositionScore:null,suggestedScore:null,visibleTotal:null,missingBasis:''},
    accuracyLabel:'无法估计百分比',accuracyPercent:null,accuracyBasis:''};
}

export async function recoverTimedPages({report,order,recognizePage}){
  const pages=new Map();
  for(const page of report.pages||[]){
    if(!order.includes(page.sequenceNo))continue;
    const current=pages.get(page.sequenceNo);
    if(!current||(page.questions?.length||0)>(current.questions?.length||0))pages.set(page.sequenceNo,page);
  }
  let paperTitle=String(report.paperTitle||'').trim();
  if(/^[-—–·.]+$/.test(paperTitle))paperTitle='';
  const failures=[];
  for(const [index,sequenceNo] of order.entries()){
    if(pages.get(sequenceNo)?.questions?.length)continue;
    let recovered=null;
    for(const variant of ['original','enhanced','tiles']){
      try{
        const result=await recognizePage({index,sequenceNo,variant,
          previousPage:index>0?pages.get(order[index-1])||null:null});
        if(index===0&&result?.paperTitle?.trim()&&!paperTitle)
          paperTitle=result.paperTitle.trim();
        if(result?.questions?.length){recovered={...result,sequenceNo};break;}
      }catch(error){failures.push({sequenceNo,variant,code:error?.code||'other'});}
    }
    if(recovered)pages.set(sequenceNo,recovered);
  }
  const missing=order.filter(sequenceNo=>!pages.get(sequenceNo)?.questions?.length);
  return {pages:order.map(sequenceNo=>pages.get(sequenceNo)).filter(Boolean),paperTitle,missing,failures};
}
