import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const exec=promisify(execFile);
const version=3;
// Blank paper only. Retain no OCR text. A long verbatim fragment found
// exclusively on another sheet can contradict a proposed start, never prove it.
export function printedFragments(text){
  const cleaned=String(text||'').normalize('NFKC').replace(/[^\p{L}\d]/gu,'').slice(0,16000);
  const out=[];
  for(let i=0;i+12<=cleaned.length;i++)
    out.push(crypto.createHash('sha256').update(cleaned.slice(i,i+12)).digest('hex').slice(0,24));
  return [...new Set(out)];
}
const defaultCache='/var/lib/eshuxiushi-grading-worker/timed-template-pages';

// OCR is only a page-level corroboration. A missing OCR number never makes a
// uniquely scored rubric row disappear on its own.
export function timedPrintedQuestionAnchors(text){
  return String(text||'').normalize('NFKC').split(/\r?\n/)
    .filter(line=>/^\s*[|:。·—-]{0,4}\s*\d{1,2}\s*[.、]/.test(line)).length;
}

// OCR supplies a conservative lower bound, not the complete rubric. It
// prevents an answer-only sheet from being accepted as five section rows when
// the blank paper visibly contains many numbered questions.
export function timedRubricTemplateCoverageIssues(rubric,pages){
  const anchors=Array.isArray(pages)?pages.reduce((sum,page)=>
    sum+(Number.isInteger(page.anchorCount)?page.anchorCount:0),0):0;
  if(anchors<3)return [];
  const scored=(rubric?.documents||[]).flatMap(document=>document.questions||[])
    .filter(question=>Number(question.maxScore)>0).length;
  return scored<anchors?
    [`空白底稿至少识别到 ${anchors} 个印刷小题锚点，评分标准仅列 ${scored} 道计分题`]:[];
}

export function timedTrailingSubsection(text){
  const lines=String(text||'').normalize('NFKC').split(/\r?\n/);
  const anchors=lines.map((line,index)=>
    /^\s*[|:。·—-]{0,4}\s*\d{1,2}\s*[.、]/.test(line)?index:-1)
    .filter(index=>index>=0);
  if(!anchors.length)return null;
  const lastAnchor=anchors.at(-1);
  const headings=lines.slice(lastAnchor+1).flatMap(line=>{
    const match=/[（(]\s*([一二三四五六七八九十])\s*[）)]/.exec(line);
    return match&&/分|阅读|文章|材料/.test(line)?[match[1]]:[];
  });
  return headings.at(-1)||null;
}

export async function readTimedTemplateQuestionPages(templateImages,sha256,
  {cacheDir=defaultCache,ocr='tesseract',batchId=null}={}){
  if(!Array.isArray(templateImages)||!templateImages.length||
    !/^[0-9a-f]{64}$/.test(sha256||''))return null;
  await fs.mkdir(cacheDir,{recursive:true,mode:0o700});
  const scope=batchId&&/^[0-9a-f-]{36}$/.test(batchId)?batchId+'-':'';
  const file=path.join(cacheDir,`${scope}${sha256}-${templateImages.length}-v${version}.json`);
  try{
    const cached=JSON.parse(await fs.readFile(file,'utf8'));
    if(cached.version===version&&cached.sha256===sha256&&
      cached.pages?.length===templateImages.length&&
      cached.pages.every(page=>Number.isInteger(page.anchorCount)&&
        Number.isInteger(page.ocrChars)&&
        (page.trailingSubsection===null||
          /^[一二三四五六七八九十]$/.test(page.trailingSubsection))))return cached.pages;
  }catch{}
  const pages=[];
  for(const image of templateImages){
    let stdout;
    try{
      ({stdout}=await exec(ocr,[image,'stdout','-l','chi_sim+eng','--psm','6'],
        {timeout:60000,maxBuffer:512*1024,env:{...process.env,OMP_THREAD_LIMIT:'1',OMP_NUM_THREADS:'1'}}));
    }catch(error){
      const reason=error.killed?'timeout':error.code==='ENOENT'?'executable_missing':'process_failure';
      throw Object.assign(Error('底稿文字识别失败'),{code:'template_ocr_unavailable',reason});
    }
    pages.push({anchorCount:timedPrintedQuestionAnchors(stdout),fragments:printedFragments(stdout),
      ocrChars:stdout.replace(/\s/g,'').length,
      trailingSubsection:timedTrailingSubsection(stdout)});
  }
  if(!pages.some(page=>page.anchorCount>0))return null;
  const payload={version,sha256,pages};
  const temporary=file+'.'+crypto.randomUUID();
  await fs.writeFile(temporary,JSON.stringify(payload),{mode:0o600});
  await fs.rename(temporary,file);
  return pages;
}

// A section total can balance while the individual marks have disappeared.
// Require independent numbered answers or corroborating grading language.
// Do not split a single multi-select answer or distribute marks here.
export function collapsedChoiceIssues(rubric){
  const issues=[];
  for(const doc of rubric?.documents||[])for(const q of doc.questions||[]){
    if(q.isComposition||!(q.maxScore>0)||!/^[一二三四五六七八九十百]+(?:[（(][一二三四五六七八九十]+[）)])?[、.．]?$/.test(String(q.number).trim()))continue;
    const a=String(q.answer||'').normalize('NFKC').toUpperCase().trim();
    const criteria=String(q.criteria||'').normalize('NFKC').replace(/\s+/g,'');
    const numbered=Array.from(a.matchAll(/(?:^|[\s;、,。])\(?(\d{1,2})\s*[.)、:﹒]\s*([A-H])(?=$|[\s;、,。])/g));
    const numberedSet=numbered.length>=2&&numbered.every((m,i)=>Number(m[1])===i+1);
    const multiple=/共[2-9一二三四五六七八九十]\d*(?:道|个)?(?:单项|单选|选择|小)题|每(?:小题|题|道题|道选择题)/.test(criteria);
    const letters=a.replace(/[\s;、,。]/g,'');
    if(!numberedSet&&!(multiple&&/^[A-H]{2,30}$/.test(letters)))continue;
    const n=numberedSet?numbered.length:letters.length;
    issues.push('题 '+q.number+' 合并了 '+n+' 道编号选择题。请对照空白底稿逐题分别列出题号、答案、满分和细则，不能只列大题合计。');
  }
  return issues;
}
