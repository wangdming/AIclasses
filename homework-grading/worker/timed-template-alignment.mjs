import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const exec=promisify(execFile);
const workerDir=path.dirname(fileURLToPath(import.meta.url));
const script=path.join(workerDir,'timed-template-align.py');
const lockScript=path.join(workerDir,'timed-template-lock.py');
const env=scope=>({...process.env,TIMED_BLANK_SCOPE:scope?crypto.createHash('sha256').update(scope).digest('hex'):''});
const python=()=>process.env.TIMED_TEMPLATE_PYTHON||
  path.join(workerDir,'..','.venv-timed-template','bin','python');

export async function classifyTimedBlankPages(pdf,photos,tempDir,whole=false,scope='',pairMode=false){
  const output=path.join(tempDir,'template-page-classification');
  await fs.mkdir(output,{mode:0o700});
  const {stdout,stderr}=await exec(python(),[lockScript,script,'--classify-only',...(whole?['--whole']:[]),...(whole&&pairMode?[pairMode==='probe'?'--probe-pairs':'--paired']:[]),pdf,output,...photos],
    {env:env(scope),timeout:1800000,maxBuffer:1024*1024});
  const result=JSON.parse(stdout);
  result.timings={...result.timings,lockWaitMs:Number(/lock_wait_ms=(\d+)/.exec(stderr)?.[1]||0)};
  if(!Number.isInteger(result?.templatePages)||!Array.isArray(result.pages)||
    result.pages.length!==photos.length||!Array.isArray(result.templateImages)||
    result.templateImages.length!==result.templatePages||
    result.templateImages.some((file,index)=>typeof file!=='string'||
      path.dirname(file)!==output||
      path.basename(file)!==`template-${String(index+1).padStart(3,'0')}.jpg`))
    throw new Error('空白底稿页码分类结果不完整');
  await Promise.all(result.templateImages.map(file=>fs.access(file)));
  return result;
}

export async function alignTimedBlankPaper(pdf,photos,tempDir,whole=false,scope='',pairMode=false){
  const output=path.join(tempDir,'template-difference');
  await fs.mkdir(output,{mode:0o700});
  let result;
  try{
    const {stdout,stderr}=await exec(python(),[lockScript,script,...(whole?['--whole']:[]),...(whole&&pairMode?[pairMode==='probe'?'--probe-pairs':'--paired']:[]),pdf,output,...photos],
      {env:env(scope),timeout:900000,maxBuffer:1024*1024});
    result=JSON.parse(stdout);
    result.timings={...result.timings,lockWaitMs:Number(/lock_wait_ms=(\d+)/.exec(stderr)?.[1]||0)};
  }catch(error){
    const runtime=error.code==='EACCES'||error.code==='ENOENT';
    const timeout=error.killed||error.signal==='SIGTERM';
    // Python emits only an exception type and a short diagnostic, without image data.
    // Preserve that reason in the private worker journal before the public error is sanitized.
    const diagnostic=String(error.stderr||'').trim().split(/\r?\n/).at(-1)||'';
    if(diagnostic)console.warn('空白底稿对齐子进程失败 '+JSON.stringify({
      exitCode:error.code||null,diagnostic:diagnostic.slice(0,240)}));
    throw Object.assign(new Error(runtime?'服务器空白底稿对齐组件不可执行，请联系管理员':
      timeout?'空白底稿对齐超时，请联系管理员检查处理资源':
      '空白作业底稿对齐程序执行失败，请联系管理员检查运行日志'),
      {code:runtime?'template_runtime_error':timeout?'template_alignment_timeout':
        'template_alignment_failed',cause:error});
  }
  if(!Number.isInteger(result?.templatePages)||!Array.isArray(result.pages)||
    result.pages.length!==photos.length)throw Object.assign(
      new Error('空白作业底稿对齐结果不完整'),{code:'template_alignment_invalid'});
  if(!Array.isArray(result.templateImages)||
    result.templateImages.length!==result.templatePages||
    result.templateImages.some((file,index)=>typeof file!=='string'||
      path.dirname(file)!==output||
      path.basename(file)!==`template-${String(index+1).padStart(3,'0')}.jpg`))
    throw Object.assign(new Error('空白作业底稿页图不完整'),
      {code:'template_alignment_invalid'});
  await Promise.all(result.templateImages.map(file=>fs.access(file)));
  const pages=[];
  if(pairMode===true&&result.layout!=='paired_pages')throw Error('双页标识与分组不一致');
  for(const [index,item] of result.pages.entries()){
    if(item?.inputIndex!==index||item.status!=='aligned'||
      !Number.isInteger(item.templatePage)||item.templatePage<1||
      item.templatePage>result.templatePages||
      typeof item.image!=='string'||path.dirname(item.image)!==output||
      !Array.isArray(item.templateSize)||item.templateSize.length!==2||
      item.templateSize.some(value=>!Number.isFinite(value)||value<=0)||
      !Array.isArray(item.templateToPhoto)||item.templateToPhoto.length!==3||
      ![0,90,180,270].includes(item.orientationDegrees??0)||
      item.templateToPhoto.some(row=>!Array.isArray(row)||row.length!==3||
        row.some(value=>!Number.isFinite(value)))||
      !/^difference-\d+\.jpg$/.test(path.basename(item.image))){
      throw Object.assign(new Error(`第 ${index+1} 张作业照片无法与空白底稿可靠对齐`),
        {code:'template_page_unmatched',sequenceNo:index+1});
    }
    if(result.layout==='paired_pages'&&(!Array.isArray(item.panelMatrices)||item.panelMatrices.length!==2||
      item.panelMatrices.some(m=>!Array.isArray(m)||m.length!==3||m.some(r=>!Array.isArray(r)||r.length!==3||!r.every(Number.isFinite)))||
      item.logicalPages?.[0]!==item.templatePage*2-1||item.logicalPages?.[1]!==item.templatePage*2||
      item.templatePage*2>result.sourcePages))throw Error('双页印刷证据缺失');
    await fs.access(item.image);
    pages.push({sequenceNo:index+1,printedPage:item.templatePage,
      ...(item.panelMatrices?{panelMatrices:item.panelMatrices,logicalPages:item.logicalPages,proof:item.proof}:{}),
      method:item.method,inliers:item.inliers,inlierRatio:item.inlierRatio,
      coverage:item.coverage,differenceRatio:item.differenceRatio,
      sourceScale:item.sourceScale,templateSize:item.templateSize,
      orientationDegrees:item.orientationDegrees??0,
      templateToPhoto:item.templateToPhoto,image:item.image});
  }
  if(pages.some((page,index)=>index>0&&page.printedPage<=pages[index-1].printedPage))
    throw Object.assign(new Error('照片与空白底稿的印刷页序不一致'),
      {code:'template_page_order_conflict'});
  return {sourcePages:result.sourcePages,templatePages:result.templatePages,
    timings:result.timings,layout:result.layout,pages,images:pages.map(page=>page.image),
    templateImages:result.templateImages};
}
