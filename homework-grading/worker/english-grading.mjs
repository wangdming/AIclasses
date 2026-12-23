import sharp from 'sharp';
import path from 'node:path';
import {englishLayout} from './english-layout.mjs';
import {englishObjective,englishVersion} from '../server/src/english-grading.js';
import {validateTimedWindow,mergeTimedWindows} from '../server/src/timed-grouping.js';
import {importWindows} from './import-windows.mjs';
import {restoreTimedPhotoAnchor} from './timed-page-orientation.mjs';

const data=value=>'\n'+JSON.stringify(value);
const blocked=e=>['auth','rate_limit','unsupported_model'].includes(e.code);
export async function uprightEnglish(files,angles,dir){
  const result=[];
  for(const [i,file] of files.entries()){
    if(!angles[i]){result.push(file);continue;}
    const target=path.join(dir,'upright-'+i+'.jpg');
    await sharp(file).rotate(angles[i]).jpeg({quality:95}).toFile(target);
    result.push(target);
  }
  return result;
}

async function classify(images,runTask){
  const count=images.length;
  for(let pass=0;pass<2;pass++){
    try{
      const result=await runTask({taskKey:'timed_grouping',images,
        maxAttempts:1,suffix:'\n英语作业，整张扫描，双栏仍是一张，写作页可能单独成张。只用本段 1 至 '+count+
          ' 编号，不得遗漏、重复。'+(pass?'请逐张重新检查起始页、续页、末页和组界。':'')});
      return validateTimedWindow(result.groups,count);
    }catch(error){if(pass||blocked(error)||error.status!==422&&error.code!=='invalid_output')throw error;}
  }
}

// For large uploads, keep only the current overlapping window on disk.
export async function englishWindowGroups(total,load,runTask){
  const chunks=[];
  for(const {start,count} of importWindows(total,2000)){
    const {images,release}=await load(start,count);
    try{chunks.push({start,groups:await classify(images,runTask)});}
    finally{await release?.();}
  }
  return mergeTimedWindows(chunks,total);
}

export async function englishGroups(files,angles,dir,runTask){
  const period=angles.length===files.length?await englishLayout(files,angles):null;
  const images=await uprightEnglish(files,angles,dir);
  if(period){
    const probe=await classify(images.slice(0,period*2),runTask);
    if(probe.length===2&&probe.every((g,i)=>!g.warning&&g.confidence>=.8&&g.pageIndices.length===period&&
      g.pageIndices.every((p,k)=>p===i*period+k+1))){
      return Array.from({length:files.length/period},(_,i)=>({
        pageIndices:Array.from({length:period},(_,j)=>i*period+j+1),
        confidence:Math.min(...probe.map(g=>g.confidence)),reason:'整张版式逐张匹配且首两份卷面边界一致',
        studentNumber:'',studentName:'',warning:'请核对同份作业页序和学生身份'}));
    }
  }
  return englishWindowGroups(files.length,(start,count)=>({images:images.slice(start,start+count)}),runTask);
}

// Do not send answers to the independent reader. Retry only missing/ambiguous
// rows, never shifting the next answer into the previous slot.
async function collect(list,ask,valid){
  const saved=new Map();
  for(let pass=0;pass<2;pass++){
    const pending=list.filter(q=>!saved.has(q.number));
    if(!pending.length)break;
    try{
      const results=await ask(pending);
      for(const q of pending){
        const matches=results.filter(a=>a.number===q.number);
        if(matches.length===1&&valid(matches[0],q))saved.set(q.number,matches[0]);
      }
    }catch(e){if(blocked(e)||!['network','invalid_output','timeout'].includes(e.code))throw e;}
  }
  return saved;
}

export async function gradeEnglish({job,files,dir,prepareReferences,saveRubric,runTask,telemetry}){
  const angles=job.photos.map(p=>p.rotation||0);
  const images=await uprightEnglish(files,angles,dir);
  let rubric=job.canonicalRubric;
  if(!rubric){
    const references=await telemetry.span('reference_prepare',{},prepareReferences);
    for(let pass=0;pass<2;pass++){
      try{
        const raw=await runTask({taskKey:'english_sheet_rubric',images,maxAttempts:1,
          suffix:data({references,sheets:images.length,grade:job.gradeLevel,check:pass?'重新逐项核对连续题号、示例、每空、原卷总分和题页归属。':''})});
        if(raw.sheets!==images.length)throw Object.assign(new Error('首份英语作业张数不符'),{status:422});
        rubric=await saveRubric(raw);break;
      }catch(e){if(pass||blocked(e)||e.status!==422&&e.code!=='invalid_output')throw e;}
    }
  }
  if(rubric?.version!==englishVersion)throw new Error('英语标准版本不匹配');
  const report={pages:[],observations:[],questionScores:[],identity:{},confirmedErrors:[],pendingItems:[]};
  let stopped=false;
  for(const [index,image] of images.entries()){
    const sheet=index+1,questions=rubric.questions.filter(q=>q.sheet===sheet&&q.kind!=='example');
    const page={sequenceNo:sheet,unreadable:stopped||!questions.length};
    report.pages.push(page);
    const call=(taskKey,rows)=>runTask({taskKey,images:[image],pageNo:sheet,maxAttempts:1,suffix:data({sheet,rows})});
    const chunks=async(list,fn)=>{
      for(let i=0;i<list.length&&!stopped;i+=12){
        try{await fn(list.slice(i,i+12));}catch(error){
          if(!blocked(error))throw error;
          if(!report.observations.length)throw error;
          stopped=true;page.unreadable=true;
        }
      }
    };
    const pending=[];
    await telemetry.span('page_recognition',{pageNo:sheet,itemCount:questions.length},()=>chunks(questions,async part=>{
      const answers=await collect(part,async list=>{
        const result=await call('english_sheet_read',list.map(({number,kind,stem,slots})=>({number,kind,stem,slots})));
        page.unreadable||=result.unreadable;
        return result.answers;
      },a=>a.state==='answered'&&a.answer.trim()||a.state==='blank'&&!a.answer.trim());
      for(const q of part){
        const a=answers.get(q.number);
        if(!a)continue;
        const observation={...a,sheet,region:restoreTimedPhotoAnchor(a.region,angles[index])};
        report.observations.push(observation);
        if(a.state==='answered'&&!q.uncertain&&(q.kind==='writing'||q.referenceAnswer)&&englishObjective(q,a.answer)===null)
          pending.push({number:q.number,kind:q.kind,stem:q.stem,referenceAnswer:q.referenceAnswer,
            criteria:rubric.sections[q.section].criteria,answer:a.answer,maxScore:q.adjustedMaxScore,observation});
      }
    }));
    await telemetry.span('question_scoring',{pageNo:sheet,itemCount:pending.length},()=>chunks(pending,async part=>{
      const scores=await collect(part,async list=>(await call('english_sheet_score',
        list.map(({observation,...item})=>item))).scores,
      (s,q)=>s.maxScore===q.maxScore&&s.answer===q.answer&&Number.isFinite(s.awardedScore)&&
        s.awardedScore>=0&&s.awardedScore<=q.maxScore&&Math.round(s.awardedScore*100)/100===s.awardedScore&&s.basis.trim());
      for(const q of part)q.observation.score=scores.get(q.number);
    }));
  }
  if(stopped)report.modelStopped=true;
  return report;
}
