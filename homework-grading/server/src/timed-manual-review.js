import {englishVersion} from './english-grading.js';
import {randomUUID} from 'node:crypto';
import {answerRects,ownerColumn,placementKey,viewRects} from './answer-ink.js';
import {workingPaper} from './timed-working-score.js';
import {accumulate} from './timed-experience.js';
import {canConfirmOmission,singleEssay} from './timed-essay-absence.js';
// Teacher decisions are private to one batch. Never look up answers by paper title or hash.
import {pendingLocations} from './timed-chinese-policy.js';
import {createHash} from 'node:crypto';

function reject(message,status=409){throw Object.assign(new Error(message),{status});}
const key=r=>r.sequenceNo+':'+r.questionIndex;
const current=g=>g.edited_result||g.analysis;
export const auditApplied=g=>!!g.edited_result?.manualAudit?.appliedAt&&
  (g.edited_result.manualAudit.round??1)===(g.analysis?.manualAudit?.round??1);
const reopened=g=>auditApplied(g)&&g.edited_result.questionScores?.some(r=>
  r.needsReview||r.awardedScore==null||r.maxScore==null);
const applied=g=>auditApplied(g)&&!reopened(g);
const fingerprint=r=>createHash('sha256').update(JSON.stringify([r.questionNumber,r.maxScore,r.awardedScore,
  r.needsReview,r.studentAnswer,r.basis])).digest('hex');

// Keep saved content fingerprints usable on pre-upgrade audit tasks. Bind new
// submissions to a student and an audit round even if the answer is identical.
const submissionVersion=(group,row)=>createHash('sha256').update(JSON.stringify([
  group.id,group.student_id,group.analysis?.manualAudit?.round??1,row.questionId,
  row.sequenceNo,row.questionIndex,fingerprint(row)
])).digest('hex');

function scoreTasks(group){
  if(group.analysis?.manualAudit&&!reopened(group))return group.analysis.manualAudit.tasks;
  if(group.status==='reviewed'&&group.review_source!=='system')return [];
  const report=current(group);
  const items=report?.pendingItems||[];
  return (report?.questionScores||[]).flatMap(row=>{
    const reason=items.find(i=>i.sequenceNo===row.sequenceNo&&
      (i.questionIndex!=null?i.questionIndex===row.questionIndex:i.questionNumber===row.questionNumber))?.reason;
    if(!row.needsReview&&row.awardedScore!=null&&row.maxScore!=null&&!reason)return [];
    return [{sequenceNo:row.sequenceNo,questionIndex:row.questionIndex,questionNumber:row.questionNumber,
      maxScore:row.maxScore,reason:reason||'系统待核'}];
  });
}
function tasksFor(g){
  const tasks=scoreTasks(g);
  if(applied(g)||g.status==='reviewed'&&g.review_source!=='system')return tasks;
  const extra=[];
  for(const t of pendingLocations(g)){
    if(tasks.some(a=>key(a)===key(t)))continue;
    const row=current(g)?.questionScores?.find(r=>key(r)===key(t));
    if(canConfirmOmission(g,row))extra.push({...t,maxScore:row.maxScore,reason:'请核对是否另纸提交作文'});
  }
  // A title-only essay may have a printed anchor and no location gap.
  for(const row of current(g)?.questionScores||[]){
    if(!row.isComposition||row.essayOmitted||tasks.some(t=>key(t)===key(row))||extra.some(t=>key(t)===key(row)))continue;
    if(canConfirmOmission(g,row))extra.push({sequenceNo:row.sequenceNo,questionIndex:row.questionIndex,
      questionNumber:row.questionNumber,maxScore:row.maxScore,reason:'请核对是否另纸提交作文'});
  }
  return extra.length?[...tasks,...extra]:tasks;
}
function findRow(g,t){
  const row=current(g)?.questionScores?.find(r=>key(r)===key(t));
  if(!row||row.questionNumber!==t.questionNumber||row.maxScore!==t.maxScore||
    (t.version&&t.version!==fingerprint(row)))reject('第 '+g.group_no+' 份的逐题内容已更新，请刷新核对，原审定记录已保留');
  return row;
}
export function manualQueue(groups){
  const pending=[];
  let total=0,remainingGroups=0;
  for(const g of groups){
    const tasks=tasksFor(g);
    const joint=new Set();
    for(const t of pendingLocations(g)){
      const task=tasks.find(a=>key(a)===key(t));
      if(task&&!applied(g)&&(task.decision?.essayOmitted||
        !task.decision&&canConfirmOmission(g,findRow(g,task))))continue;
      if(task&&!task.decision&&!applied(g)&&task.questionNumber===t.questionNumber){
        joint.add(key(task));continue;
      }
      total++;
      pending.push({...t,groupId:g.id,groupNo:g.group_no,locationOnly:true,reason:'缺少可靠作答位置'});
    }
    total+=tasks.length;
    if(!tasks.length||applied(g))continue;
    remainingGroups++;
    for(const t of tasks){
      if(t.decision)continue;
      const row=findRow(g,t);
      pending.push({groupId:g.id,groupNo:g.group_no,sequenceNo:t.sequenceNo,questionIndex:t.questionIndex,
        questionNumber:t.questionNumber,maxScore:row.maxScore,page:t.page,reason:t.reason,
        ...(joint.has(key(t))?{requiresPlacement:true}:{}),
        ...(canConfirmOmission(g,row)?{canConfirmOmission:true,individualOnly:singleEssay(g,row),...(singleEssay(g,row)?{reason:'请单独核实是否另交作文或有后续页，确认未交方可免定位'}:{})}:{}),...(row.questionId?{questionId:row.questionId}:{}),version:submissionVersion(g,row)});
    }
  }
  pending.sort((a,b)=>a.groupNo-b.groupNo||a.sequenceNo-b.sequenceNo||a.questionIndex-b.questionIndex);
  return {total,pending,remainingGroups};
}

export function recordDecision(group,body,teacherId){
  const tasks=structuredClone(tasksFor(group));
  const t=tasks.find(row=>row.sequenceNo===body.sequenceNo&&row.questionIndex===body.questionIndex);
  if(!t||t.questionNumber!==body.questionNumber)reject('请重新打开人工审核，确认题目');
  const text=typeof body.text==='string'?body.text.trim():'';
  if(!text||text.length>2000||text.includes('\0'))reject('请填写 1 至 2000 字的审定结果',422);
  const score=body.score;
  if(!Number.isFinite(score)||score<0||!(t.maxScore>0)||score>t.maxScore||
    Math.round(score*100)/100!==score)reject('审定得分须在本题满分范围内，最多两位小数',422);
  if(t.decision){
    if(t.decision.score===score&&t.decision.text===text&&!!t.decision.essayOmitted===(body.essayOmitted===true))return null;
    reject('这道题已审定，请重新打开查看最新进度');
  }
  const row=findRow(group,t);
  if(applied(group)||body.version!==submissionVersion(group,row))reject('题目已变动，请重新打开人工审核');
  if(body.essayOmitted===true&&(score!==0||!canConfirmOmission(group,row)))
    reject('只有核实无正文区、未交作文并计 0 分时才能免定位');
  t.version=fingerprint(row);
  if(row.questionId)t.questionId=row.questionId;
  t.decision={score,text,teacherId,at:new Date().toISOString(),source:'teacher'};
  if(body.essayOmitted===true)t.decision.essayOmitted=true;
  const audit=group.analysis.manualAudit;
  if(reopened(group)){
    const {history=[],...last}=group.edited_result.manualAudit;
    return {round:(audit?.round??1)+1,tasks,history:[...history,last]};
  }
  return {...audit,tasks};
}

export function prepareDecisions(group){
  const tasks=tasksFor(group);
  if(applied(group)||!tasks.length)return null;
  if(tasks.some(t=>!t.decision))reject('还有题目未审定');
  const rows=structuredClone(current(group).questionScores);
  for(const t of tasks){
    const original=findRow(group,t);
    const row=rows.find(r=>key(r)===key(t));
    const {score,text,studentAnswer,referenceAnswer}=t.decision;
    row.awardedScore=score;
    row.basis=text;
    row.needsReview=false;
    if(studentAnswer!=null)row.studentAnswer=studentAnswer;
    if(referenceAnswer!=null)row.referenceAnswer=referenceAnswer;
    if(row.isComposition&&score===0&&studentAnswer==='未作答')row.marginalNotes=[];
    if(t.decision.essayOmitted){
      if(score!==0||!canConfirmOmission(group,original))reject('作文记录已变化，请重新核对');
      Object.assign(row,{essayOmitted:true,studentAnswer:'未填写',marginalNotes:[],answerAnchor:null});
      delete row.answerRegion;
    }
    if(score===original.maxScore)row.answerAnchor=null;
  }
  return {questionScores:rows};
}

async function jointPlacement(client,g,item,batch){
  const p=item.placement;
  const gap=pendingLocations(g).find(t=>key(t)===key(item)&&t.questionNumber===item.questionNumber);
  if(!gap||item.essayOmitted||!p||typeof p.photoId!=='string'||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(p.photoId)||
    ![p.x,p.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1))reject('定位已变化，请重新核对作答位置');
  const id=placementKey(item.sequenceNo,item.questionIndex);
  const placements=g.analysis.viewerPlacements??={};
  if((placements[id]?.revision??null)!==(p.revision??null))reject('该题定位已变更');
  const photo=(await client.query('SELECT sequence_no FROM timed_homework_photos WHERE group_id=$1 AND id=$2 AND batch_id=$3',
    [g.id,p.photoId,batch.id])).rows[0];
  if(!photo)reject('本份作业中找不到目标照片');
  const target=photo.sequence_no;
  const file=batch.manifest?.find(x=>x.groupNo===g.group_no&&x.sequenceNo===target);
  const zones=g.analysis.templateAlignment?.pages?.[target-1]?.answerZones;
  const cuts=answerRects(viewRects(file?.viewRegions),zones);
  const anchor={x:Math.max(0,Math.min(.96,p.x-.02)),y:Math.max(0,Math.min(.965,p.y-.0175)),w:.04,h:.035};
  if(p.panel!=null){
    if(!Number.isInteger(p.panel)||!cuts[p.panel])reject('目标页无效');
    anchor.panel=p.panel;
  }
  const owner=ownerColumn(cuts,anchor);
  if(owner<0||p.panel!=null&&owner!==p.panel)reject('请点击所选页的作答处');
  placements[id]={questionNumber:item.questionNumber,target,anchor,revision:randomUUID()};
}

// Serialize the decision against the batch, commit it before rendering any large images.
// If an image render fails, a retry resumes from the first unapplied group.
export async function submitManual({db,batch,body,teacherId,save}){
  const english=batch.subject_code==='english'&&batch.manifest?.[0]?.englishVersion===englishVersion;
  if(!english&&batch.subject_code!=='chinese'||batch.status!=='ready')reject('请等待语文或新版英语批次全部处理完成');
  const bulk=body.action==='omissions',page=body.action==='sheet';
  if(english&&bulk)reject('英语作业请逐题核对');
  if(body.action!=null&&!bulk&&!page&&body.action!=='process')reject('不支持的审核操作',422);
  const items=bulk||page?body.items:body.action==='process'?[]:[body];
  if(!Array.isArray(items)||items.length>(bulk?500:100)||((bulk||page)&&!items.length))reject('审核题目数量无效',422);
  const targets=new Set();
  for(const item of items){
    if(typeof item?.groupId!=='string'||!item.groupId||!Number.isInteger(item.sequenceNo)||!Number.isInteger(item.questionIndex))reject('请核对审核题目',422);
    if(page&&(item.groupId!==items[0].groupId||item.sequenceNo!==items[0].sequenceNo))reject('请仅提交同一张作业的题目',422);
    if(bulk&&(item.placement!=null||!item.essayOmitted||item.score!==0||item.essayOmitted!==true))reject('仅限明确未交的作文',422);
    const id=item.groupId+':'+key(item);
    if(targets.has(id))reject('重复提交同一题',422);
    targets.add(id);
  }
  const client=await db.connect();
  let groups,progress;
  try{
    await client.query('BEGIN');
    const lock=await client.query(`SELECT id FROM timed_homework_batches WHERE id=$1 AND created_by=$2
      AND subject_code=$3 AND status='ready' FOR UPDATE`,[batch.id,teacherId,batch.subject_code]);
    if(!lock.rowCount)reject('批次状态已变化');
    groups=(await client.query('SELECT * FROM timed_homework_groups WHERE batch_id=$1 ORDER BY group_no FOR UPDATE',[batch.id])).rows;
    if(!groups.length||groups.some(g=>!['ready','reviewed'].includes(g.status)))reject('批次尚有未完成的作业');
    const changes=new Map();
    for(const item of items){
      const g=groups.find(g=>g.id===item.groupId);
      if(!g)reject('作业不属于本批次',404);
      if(bulk&&g.analysis.essaySubmission==='included')reject('本批声明已交作文，请逐份核对');
      const audit=recordDecision(g,item,teacherId);
      if(!audit)continue;
      const accepted=audit.tasks.find(t=>key(t)===key(item));
      const before=findRow(g,accepted);
      if((bulk||page)&&item.essayOmitted&&singleEssay(g,before))reject('该份作文需要单独核实后续页');
      if(item.placement!=null)await jointPlacement(client,g,item,batch);
      else if(!item.essayOmitted&&pendingLocations(g).some(t=>key(t)===key(item))&&!canConfirmOmission(g,before))
        reject('请先在图片上点选作答位置，再一并提交');
      g.analysis.manualAudit=audit;
      if(!changes.has(g))changes.set(g,[]);
      changes.get(g).push([before,accepted.decision.score]);
    }
    for(const [g,entries] of changes){
      const audit=g.analysis.manualAudit;
      g.analysis.viewerPlacements??={};
      audit.workingScore=workingPaper(g).total;
      const updated=await client.query("UPDATE timed_homework_groups SET analysis=jsonb_set(jsonb_set(analysis,'{manualAudit}',$2::jsonb),'{viewerPlacements}',$4::jsonb) WHERE id=$1 AND batch_id=$3 RETURNING edit_version",
        [g.id,JSON.stringify(audit),batch.id,JSON.stringify(g.analysis.viewerPlacements||{})]);
      if(updated.rowCount!==1)reject('审定保存冲突，请重新打开');
      if(!english)for(const [before,score] of entries)await accumulate(client,g.analysis,before,score);
      g.edit_version=updated.rows?.[0]?.edit_version??g.edit_version;
    }
    progress=manualQueue(groups);
    if(items.length&&!bulk)progress.workingScore=workingPaper(groups.find(g=>g.id===items[0].groupId)).total;
    await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  if(progress.pending.length||!progress.remainingGroups)return progress;
  for(const group of groups){
    try{
      const submitted=prepareDecisions(group);
      if(!submitted)continue;
      await save(group,submitted);
      progress.remainingGroups--;
    }catch(e){
      progress.problem='审定记录已保存。第 '+group.group_no+' 份处理暂停，'+(e.status?e.message:'请稍后重试');
      return progress;
    }
  }
  if(!progress.remainingGroups){
    const fresh=(await db.query('SELECT * FROM timed_homework_groups WHERE batch_id=$1 ORDER BY group_no',[batch.id])).rows;
    return manualQueue(fresh);
  }
  return progress;
}
