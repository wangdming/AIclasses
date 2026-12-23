import * as pdf from 'pdfjs-dist/legacy/build/pdf.mjs';
import {createHash} from 'node:crypto';
const compact=v=>v.normalize('NFKC').replace(/\s+/gu,'');
// Color is supplemental evidence, never itself an answer or a score. Only
// retain text found verbatim on this page of the verified teacher reference.
export function redRuns({fnArray,argsArray},pageText){
  const source=compact(pageText),stack=[],output=[];
  let red=false,run='';
  const flush=()=>{
    const s=run.trim();run='';
    if(!s||s.length>450)return;
    const k=compact(s),offset=source.indexOf(k);
    if(offset<0||source.lastIndexOf(k)!==offset)return;
    output.push({text:s,before:source.slice(Math.max(0,offset-13),offset)});
  };
  for(let i=0;i<fnArray.length;i++){
    const op=fnArray[i],arg=argsArray[i],o=pdf.OPS;
    if(op===o.save){stack.push(red);continue;}
    if(op===o.restore){red=stack.pop()||false;continue;}
    if(op===o.setFillRGBColor||op===o.setFillColorN||op===o.setFillGray||op===o.setFillCMYKColor||
       op===o.setFillColor||op===o.setFillColorSpace){
      const next=op===o.setFillRGBColor&&arg[0]>=160&&arg[1]<=85&&arg[2]<=85;

      red=next;continue;
    }
    if(!red&&op===o.showText)flush();
    if(red&&op===o.showText){
      for(const g of arg[0])if(g?.unicode)run+=g.unicode;
      if(run.length>450)flush();
    }
    if(output.length>100)return [];
  }
  flush();return output;
}
export async function referenceInk(bytes,sha,text){
  if(bytes.length>10*1024**2||createHash('sha256').update(bytes).digest('hex')!==sha)return [];
  let doc;
  try{
    doc=await pdf.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true}).promise;
    if(doc.numPages>40)return [];
    const pages=text.split(/【第 \d+ 页】\s*/u).slice(1);
    if(pages.length!==doc.numPages)return [];
    const result=[];
    for(let i=0;i<pages.length;i++){
      const page=await doc.getPage(i+1);
      const runs=redRuns(await page.getOperatorList(),pages[i]);
      page.cleanup();
      if(runs.length)result.push({page:i+1,runs});
      if(JSON.stringify(result).length>12000)return [];
    }
    return result;
  }finally{await doc?.destroy().catch(()=>{});}
}
