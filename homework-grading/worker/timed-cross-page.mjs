import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const exec=promisify(execFile);
const workerDir=path.dirname(fileURLToPath(import.meta.url));
const python=()=>process.env.TIMED_TEMPLATE_PYTHON||
  path.join(workerDir,'..','.venv-timed-template','bin','python');
const boundaryCache='/var/lib/eshuxiushi-grading-worker/timed-cross-page-boundaries';
// Rubric extraction may write the same printed question as 三-2 or 三2.
const localNumber=value=>Number(/(?:^|[^0-9])(\d{1,2})(?:$|[（(])/.exec(String(value||''))?.[1])||null;

// A crop is relevant only to the final scored question before a new printed
// question on the next template page. The current score must be zero or
// uncertain; already accepted answers are left alone.
export function timedCrossPageTargets(report,map,scored,{whole=false}={}){
  if(!Array.isArray(report?.pages)||!Array.isArray(map?.pages)||
    !Array.isArray(scored?.questions))return [];
  const targets=[];
  for(let index=0;index<report.pages.length-1;index++){
    const prior=report.pages[index],next=report.pages[index+1];
    if(next.sequenceNo!==prior.sequenceNo+1||next.printedPage!==prior.printedPage+1)continue;
    const previousNumbers=map.pages[prior.printedPage-1]?.questionNumbers||[];
    const nextNumbers=map.pages[next.printedPage-1]?.questionNumbers||[];
    const number=previousNumbers.at(-1),nextNumber=nextNumbers[0];
    const nextLocal=localNumber(nextNumber);
    if(!number||(!whole&&!nextLocal))continue;
    const questionIndex=prior.questions.findIndex(question=>question.number===number);
    if(questionIndex<0)continue;
    const row=scored.questions.find(value=>value.sequenceNo===prior.sequenceNo&&
      value.questionIndex===questionIndex);
    const evidence=[prior.questions[questionIndex].uncertainty,prior.questions[questionIndex].studentAnswer,
      row?.studentAnswer,row?.basis].join(' ');
    const positive=evidence.replace(/(?:未见|无|没有|不存在|未发现)[^。；，]{0,14}(?:下一页|下页|跨页|续答|续写|截断|续页)/g,'');
    const possibleContinuation=whole&&(prior.questions[questionIndex].printed?.continuesNextSheet===true||/跨页|下一页|下页|续页|接上页|截断|接下页|翻页|续答/.test(positive));
    const kind=prior.questions[questionIndex].printed?.kind;
    if(whole&&!possibleContinuation&&['choice','revision','graphic'].includes(kind))continue;
    if(!row||row.isComposition===true||!(Number(row.maxScore)>0)||
      !(row.awardedScore===0||row.awardedScore===null||row.needsReview===true||possibleContinuation))continue;
    targets.push({sequenceNo:prior.sequenceNo,nextSequenceNo:next.sequenceNo,
      questionIndex,questionNumber:number,nextQuestionNumber:nextNumber,
      nextPrintedPage:next.printedPage,nextLocal,maxScore:row.maxScore,...(whole?{whole:true,possibleContinuation}:{})});
  }
  return targets;
}

export function timedFirstQuestionTop(tsv,{local,width,height}){
  if(!Number.isInteger(local)||local<1||local>99||
    !Number.isFinite(width)||!Number.isFinite(height))return null;
  const entries=String(tsv||'').split(/\r?\n/).slice(1).map(line=>line.split('\t'));
  const positions=entries.filter(parts=>
    new RegExp(`^${local}[.、]$`).test(parts[11]||'')&&
    Number(parts[6])>=0&&Number(parts[6])<width*.2&&
    Number(parts[7])>=height*.05&&Number(parts[7])<height*.55)
    .map(parts=>Number(parts[7]));
  if(!positions.length)return null;
  return Math.min(...positions);
}

export async function timedCrossPageBoundary({templateImage,blankSha256,printedPage,
  questionNumber,templateSize,batchId=null,cacheDir=boundaryCache,ocr='tesseract'}){
  const local=localNumber(questionNumber),[width,height]=templateSize||[];
  if(!local||!/^[a-f0-9]{64}$/.test(blankSha256||'')||
    !Number.isInteger(printedPage)||printedPage<1||
    !Number.isInteger(width)||!Number.isInteger(height))return null;
  await fs.mkdir(cacheDir,{recursive:true,mode:0o700});
  const scope=batchId&&/^[0-9a-f-]{36}$/.test(batchId)?batchId+'-':'';
  const file=path.join(cacheDir,`${scope}${blankSha256}-${printedPage}-${local}-v1.json`);
  const read=async()=>{
    try{const data=JSON.parse(await fs.readFile(file,'utf8'));
      if(data.width===width&&data.height===height&&
        (data.boundaryY===null||Number.isInteger(data.boundaryY)&&
          data.boundaryY>=height*.05&&data.boundaryY<height*.55))
        return {found:true,value:data.boundaryY};
    }catch{}
    return {found:false,value:null};
  };
  const prior=await read();if(prior.found)return prior.value;
  const {stdout}=await exec(ocr,[templateImage,'stdout','-l','chi_sim+eng','--psm','6','tsv'],
    {timeout:60000,maxBuffer:512*1024});
  const boundaryY=timedFirstQuestionTop(stdout,{local,width,height});
  const temporary=file+'.'+crypto.randomUUID();
  await fs.writeFile(temporary,JSON.stringify({width,height,boundaryY}),{mode:0o600});
  await fs.rename(temporary,file);
  return boundaryY;
}

export async function cropTimedCrossPageAnswer({photo,blankTemplate,alignment,boundaryY,tempDir}){
  if(!Array.isArray(alignment?.templateToPhoto)||
    !Array.isArray(alignment?.templateSize)||!Number.isFinite(alignment?.sourceScale)||
    !Number.isInteger(boundaryY))throw new Error('cross-page alignment unavailable');
  const directory=await fs.mkdtemp(path.join(tempDir,'cross-page-'));
  try{
    const geometry=path.join(directory,'geometry.json');
    const image=path.join(directory,'continuation.jpg');
    await fs.writeFile(geometry,JSON.stringify({templateToPhoto:alignment.templateToPhoto,
      panelMatrices:alignment.panelMatrices,sourceScale:alignment.sourceScale,templateSize:alignment.templateSize,boundaryY}),
    {mode:0o600});
    const {stdout}=await exec(python(),[path.join(workerDir,'timed-cross-page-crop.py'),
      photo,image,geometry,blankTemplate],{timeout:60000,maxBuffer:4096});
    const metrics=JSON.parse(stdout);
    if(!(metrics.width>0&&metrics.height>0&&Number.isFinite(metrics.extraInkRatio)))
      throw new Error('cross-page crop metrics invalid');
    return {directory,image,metrics};
  }catch(error){await fs.rm(directory,{recursive:true,force:true});throw error;}
}

export function acceptTimedCrossPageCandidate(candidate,target,previous){
  if(!candidate||candidate.sequenceNo!==target.sequenceNo||
    candidate.questionIndex!==target.questionIndex||
    candidate.questionNumber!==target.questionNumber||
    Number(candidate.maxScore)!==Number(target.maxScore)||
    !Number.isFinite(candidate.awardedScore)||candidate.awardedScore<0||
    candidate.awardedScore>target.maxScore||
    !String(candidate.studentAnswer||'').trim()||
    /^(?:未填写|未作答|无作答)$/.test(String(candidate.studentAnswer).trim())||
    !new RegExp(`第\\s*${target.nextSequenceNo}\\s*页|下一页|第二张`)
      .test(String(candidate.basis||''))||
    /(?:无|未见|没有|不存在|未发现).{0,10}(?:本题)?(?:续答|续写)/.test(candidate.basis||'')||
    candidate.awardedScore===0&&previous?.awardedScore===0)return null;
  return {...candidate,needsReview:true,crossPageNeedsReview:true,
    answerAnchor:null,marginalNotes:[],
    basis:String(candidate.basis||'').trim()+' 跨页续答与评分仍需教师核对。'};
}

const scoreKey=item=>`${item.sequenceNo}:${item.questionIndex}`;

// A one-page retry cannot replace a candidate that used the following page.
export function withoutTimedCrossPageRetries(items,questions){
  const protectedKeys=new Set((questions||[]).filter(item=>item.crossPageNeedsReview===true)
    .map(scoreKey));
  return (items||[]).filter(item=>!protectedKeys.has(scoreKey(item)));
}

// Keep a snapshot, since later retry branches may mutate an existing object in place.
export function restoreTimedCrossPageScores(questions,protectedQuestions){
  const protectedByKey=new Map((protectedQuestions||[]).filter(item=>
    item.crossPageNeedsReview===true).map(item=>[scoreKey(item),item]));
  const seen=new Set();
  const restored=(questions||[]).map(item=>{
    const key=scoreKey(item),prior=protectedByKey.get(key);
    if(!prior)return item;
    seen.add(key);
    return {...prior,needsReview:true,crossPageNeedsReview:true};
  });
  for(const [key,prior] of protectedByKey)if(!seen.has(key))
    restored.push({...prior,needsReview:true,crossPageNeedsReview:true});
  return restored;
}

// Preserve the original whenever the second image does not actually add ink.
export function continuationContract(base){
  return {...base,required:[...new Set([...(base.required||[]),'continuation','fragment'])],
    properties:{...base.properties,continuation:{type:'string',enum:['present','absent','uncertain']},fragment:{type:'string'}}};
}
export function classifyContinuation(result,target,original){
  const row=result?.questions?.length===1?result.questions[0]:null;
  if(!row||row.questionNumber!==target.questionNumber||row.sequenceNo!==target.sequenceNo||
      row.questionIndex!==target.questionIndex||row.maxScore!==target.maxScore||
      typeof result.fragment!=='string')return 'uncertain';
  if(result.continuation==='absent'&&!result.fragment.trim())
    return Number.isFinite(row.awardedScore)&&row.awardedScore!==original.awardedScore?'disagreement':'absent';
  const clean=x=>String(x||'').normalize('NFC').replace(/\s+/g,'');
  if(result.continuation!=='present'||!clean(result.fragment)||
      !clean(row.studentAnswer).includes(clean(result.fragment))||
      /未见.{0,10}续答|没有.{0,10}续答|无本题续答|不确定|疑似/.test(row.basis||''))return 'uncertain';
  return 'present';
}
