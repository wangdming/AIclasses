import {englishVersion,englishRubric,normalizeEnglishReport,englishTotal,englishIssues} from './english-grading.js';
import {referenceInk} from './timed-reference-ink.js';
import {rubricBlockers} from './timed-rubric-findings.js';
import {offerObject,renderKey} from './oss-transport.js';
import {calibration,blankPreview} from './timed-calibration.js';
import {essaySignals,essayMode,declaredOmission,checkEssaySubmission} from './timed-essay-absence.js';
import {workingPaper,calculatedTotal} from './timed-working-score.js';
import {observe as observeExperience} from './timed-experience.js';
import {exemptEssay,omittedEssay} from './timed-essay-absence.js';
import {identifyScores} from './timed-question-identity.js';
import {checkEdit,writeEdited,editConflict} from './edit-revision.js';
import {batchScaleNotices,paperSwaps,teacherScaleNotice,uniqueScaleNotices} from './timed-scale-notices.js';
import {validatePaperScale,retainedOutputIssues} from './timed-review-integrity.js';
import {claimLease,checkTimedClaim,failTimedJob,timedReadyCondition,timedSubjectSql} from './timed-job-state.js';
import {essayPolicy,applyEssayPolicy,unreadableState,confirmUnreadable,locationGaps,pendingLocations} from './timed-chinese-policy.js';
import {manualQueue,submitManual,auditApplied} from './timed-manual-review.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import sharp from 'sharp';
import {compositionRubricForGrade,normalizeCompositionScore} from './composition-rubric.js';
import {observedNumber} from './student-number.js';
import {extractTimedReference,inspectTimedReferenceImage,isTimedReferenceImage,
  timedReferenceDocuments,TIMED_REFERENCE_IMAGE_LIMIT,TIMED_REFERENCE_IMAGE_BYTES} from './timed-reference.js';
import {inspectTimedBlankPaper} from './timed-blank-paper.js';
import {cleanMarginalNotes,normalizeTimedScores,explicitEssayAbsence} from './timed-score.js';
import {pairedMissingReview,pairedLayout,verifyPairedGroups,inspectOcrManifest,mergeTimedWindows,validateTimedWindow} from './timed-grouping.js';
import {normalizeTimedRubric,reuseTimedCanonicalRubric,reconcileTimedScoresWithRubric,
  scoreMissingPrintedPages,applyTimedRubricWeights,
  resolvedTimedRubricScoreIssue} from './timed-rubric.js';
import {buildTimedPaperAnalysis} from './timed-paper-analysis.js';
import {timedQuestionKey,answerRects,ownerColumn,placementKey,placeRow,scoreStatus} from './answer-ink.js';
import {pageRegions,prepareSheet,rawColumn,markedColumn,saveMarkedColumns} from './timed-column-views.js';
import {renderTimedMarkedImage} from './timed-marked-image.js';
import {timedPageNeedsReview} from './timed-review-gate.js';
import {recordTimedPerformanceEvent,validateTimedPerformanceEvent} from './timed-performance.js';
import {canMarkTimedCorrection,normalizeTimedCorrection,
  timedCorrectionScoreConflict} from './timed-answer-corrections.js';
import {mountTimedPdfConversions} from './timed-pdf-conversions.js';

const uuid=()=>crypto.randomUUID();
const timedCompositionRubric=grade=>compositionRubricForGrade(grade);
const validId=value=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value||''));
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
  if(!error.status)console.error('timed homework operation failed',error);
  res.status(error.status||500).json({error:error.status?error.message:'操作失败，请稍后重试'});
});
export function parseTimedFilename(name){
  const match=/^限时作业([1-9]\d{0,4})_([1-9]\d{0,3})\.(jpe?g|png|webp)$/i.exec(String(name||'').normalize('NFKC'));
  if(!match)return null;
  return {groupNo:Number(match[1]),sequenceNo:Number(match[2])};
}
export function normalizeUploadFilename(name){
  const raw=String(name||'');
  if(parseTimedFilename(raw))return raw;
  if(/[\u3400-\u9fff]/.test(raw))return raw;
  const decoded=Buffer.from(raw,'latin1').toString('utf8');
  return decoded.includes('\ufffd')?raw:decoded;
}
export function inspectManifest(files){
  if(!Array.isArray(files)||files.length===0||files.length>2000)fail('请选择 1 至 2000 张照片');
  const seen=new Set(),groups=new Map();
  for(const file of files){
    const fileName=String(file?.fileName||''),parsed=parseTimedFilename(fileName);
    if(!parsed||!Number.isInteger(file?.size)||file.size<1||file.size>26214400||!(/^[a-f0-9]{64}$/.test(file?.sha256||'')))
      fail('文件名须为“限时作业{组号}_{顺序号}.jpg/png/webp”，且每张不超过 25 MiB');
    const key=parsed.groupNo+':'+parsed.sequenceNo;
    if(seen.has(key))fail('同一组存在重复顺序号：'+key);
    seen.add(key);
    if(!groups.has(parsed.groupNo))groups.set(parsed.groupNo,[]);
    groups.get(parsed.groupNo).push({...parsed,fileName,size:file.size,sha256:file.sha256});
  }
  const ordered=[...groups].sort((a,b)=>a[0]-b[0]).map(([groupNo,pages])=>{
    pages.sort((a,b)=>a.sequenceNo-b.sequenceNo);
    const numbers=new Set(pages.map(page=>page.sequenceNo)),missing=[];
    for(let index=1;index<pages.at(-1).sequenceNo;index++)if(!numbers.has(index))missing.push(index);
    return {groupNo,pages,missingSequenceNumbers:missing};
  });
  return ordered;
}
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:26214400,files:1}});
const referenceUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:10*1024*1024,files:1}});
const blankPaperUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:20*1024*1024,files:1}});
// Grouping warnings are provisional. A later, independently read printed-page
// sequence can resolve a missing-page warning without erasing its stored source.
export function resolvedTimedGrouping(grouping,report){
  const warning=String(grouping?.warning||'');
  // The grouping agent may describe an absent page as if it had seen it. Resolve
  // provisional warnings from later page evidence, not its variable wording.
  const explicitConflict=/(?:不一致|不同学生|不同试卷|混入|错页|倒序|重复页|身份不明|学号冲突|不匹配|照片损坏)/.test(warning)||
    /(?:无法判断|无法确认|难以确认).{0,20}(?:同一学生|同一份(?:试卷|作业)|身份|学号|笔迹|标题)/.test(warning);
  const confidence=Number(grouping?.confidence);
  if(!warning||explicitConflict||!Number.isFinite(confidence)||confidence<.6||
    !report?.missingPageScoring?.complete)
    return grouping||null;
  const pages=report.pages||[],observed=pages.map(page=>page.printedPage);
  const total=[...new Set(pages.map(page=>page.printedTotal))];
  if(!Array.isArray(grouping.pageIndices)||pages.length!==grouping.pageIndices.length||
    !pages.length||total.length!==1||!Number.isInteger(total[0])||total[0]<pages.length||
    observed.some(number=>!Number.isInteger(number)||number<1||number>total[0])||
    new Set(observed).size!==observed.length||observed.some((number,index)=>index&&number<=observed[index-1]))
    return grouping;
  const missing=Array.from({length:total[0]},(_,index)=>index+1)
    .filter(number=>!observed.includes(number));
  const reported=report.missingPrintedPages||[];
  const scored=report.missingPageScoring.printedPages||[];
  if(!missing.length||JSON.stringify(missing)!==JSON.stringify(reported)||
    JSON.stringify(missing)!==JSON.stringify(scored))return grouping;
  return {...grouping,warning:'',resolvedWarning:warning,resolution:'printed_pages_verified'};
}
function currentPaperAnalysis(row,subject){
  const report=row.edited_result||row.analysis;
  if(subject==='chinese'&&row.paper_analysis?.source==='teacher')return row.paper_analysis;
  if(subject==='english'||!report||report.totalScoreOverride&&!report.paperAnalysis)return null;
  if(row.paper_analysis?.version===2)return row.paper_analysis;
  // Older reports keep the original stored analysis. Upgrade only the teacher's view.
  return buildTimedPaperAnalysis(report.questionScores,report.pendingItems||[]);
}
const serializeGroup=(row,subject)=>({
  id:row.id,editVersion:row.edit_version,groupNo:row.group_no,paperTitle:row.paper_title||null,status:row.status,analysis:row.analysis,
  grouping:resolvedTimedGrouping(row.grouping,row.edited_result||row.analysis),
  editedResult:row.edited_result,studentId:row.student_id,
  identityDecision:row.identity_decision,finalScore:row.final_score,
  scoreBasis:row.score_basis,reviewedAt:row.reviewed_at,error:row.error_message,
  pendingLocations:pendingLocations(row),paperAnalysis:currentPaperAnalysis(row,subject),
  reviewSource:row.review_source||((row.reviewed_at&&row.status==='reviewed')?'teacher':null)
});
const imageUrl=id=>'/grading-api/api/v1/timed-homework/photos/'+id+'/image';
const withinImageDir=(file,imageDir)=>path.dirname(file)===imageDir&&/^timed-[0-9a-f-]{36}\.(jpg|png|webp)$/.test(path.basename(file));
const withinReferenceDir=(file,imageDir)=>path.dirname(file)===imageDir&&/^timed-ref-[0-9a-f-]{36}\.(pdf|docx|jpg|png|webp)$/.test(path.basename(file));
const referenceJobRows=rows=>rows.map(row=>({id:row.id,fileName:row.file_name,
  mimeType:row.mime_type,sha256:row.sha256,text:row.extracted_text,
  imageUrl:isTimedReferenceImage(row.mime_type)?
    '/grading-api/api/v1/timed-homework/references/'+row.id+'/image':null}));
const referenceDocuments=rows=>timedReferenceDocuments(referenceJobRows(rows));
const withinBlankPaperDir=(file,imageDir)=>path.dirname(file)===imageDir&&/^timed-blank-[0-9a-f-]{36}\.pdf$/.test(path.basename(file));

export function unresolvedTimedVisualRows(report,scoreRows){
  return [...new Set((Array.isArray(report?.visualReviewUnresolved)?
    report.visualReviewUnresolved:[]).filter(item=>Number.isInteger(item?.sequenceNo)&&
    Number.isInteger(item?.questionIndex)).map(item=>item.sequenceNo+':'+item.questionIndex))]
    .map(key=>scoreRows.find(row=>key===row.sequenceNo+':'+row.questionIndex))
    .filter(row=>row?.maxScore>0&&row.awardedScore===0);
}

export function mountTimedHomework(app,{db,rosterDb,rosterClassId,imageDir}){
  mountTimedPdfConversions(app,{db,imageDir});
  const query=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  const classGrade=async()=>{
    const row=(await rosterDb.query(`SELECT g.name FROM organization_classes c JOIN organization_grades g ON g.id=c.grade_id
      WHERE c.id=$1`,[rosterClassId])).rows[0];
    if(!row)fail('班级不存在',404);
    return row.name;
  };
  const essayFile=async batchId=>referenceJobRows(await query(
    'SELECT id,file_name,mime_type,sha256,extracted_text FROM timed_homework_references WHERE batch_id=$1 AND essay_only',[batchId]))[0]||null;
  const owner=async(req,id)=>{
    if(!validId(id))fail('批次不存在',404);
    const row=(await query('SELECT * FROM timed_homework_batches WHERE id=$1 AND created_by=$2 AND subject_code=$3',
      [id,req.teacherId,req.homeworkSubject||'chinese']))[0];
    if(!row)fail('批次不存在',404);
    return row;
  };
  const performanceEvent=source=>wrap(async(req,res)=>{
    if((source==='worker')!==Boolean(req.isWorker))fail('性能事件来源无效',403);
    const event=validateTimedPerformanceEvent(req.body);
    if(event.batchId){
      const batch=source==='browser'?await owner(req,event.batchId):
        (await query('SELECT id,performance_trace_id FROM timed_homework_batches WHERE id=$1',[event.batchId]))[0];
      if(!batch)fail('批次不存在',404);
      if(event.traceId&&batch.performance_trace_id&&event.traceId!==batch.performance_trace_id)
        fail('性能追踪编号与批次不符',409);
    }else if(source==='worker')fail('工作进程事件缺少批次编号');
    await recordTimedPerformanceEvent(db,event,{source,actorId:source==='browser'?req.teacherId:null});
    res.json({ok:true});
  });
  app.post('/api/v1/timed-homework/performance-events',performanceEvent('browser'));
  app.post('/api/v1/timed-homework/worker/performance-events',performanceEvent('worker'));
  const groupOwner=async(req,id)=>{
    if(!validId(id))fail('作业不存在',404);
    const row=(await query('SELECT g.* FROM timed_homework_groups g JOIN timed_homework_batches b ON b.id=g.batch_id WHERE g.id=$1 AND b.created_by=$2 AND b.subject_code=$3',
      [id,req.teacherId,req.homeworkSubject||'chinese']))[0];
    if(!row)fail('作业不存在',404);
    if(req.homeworkSubject==='english'&&row.analysis?.englishVersion!==englishVersion)
      fail('旧版英语结果只供查阅',410);
    return row;
  };
  const groupDetails=async(batchId,groups,manifest,subject)=>{
    if(!groups.length)return [];
    const ids=groups.map(group=>group.id);
    const photos=await query('SELECT group_id,id,file_name,group_no,sequence_no,byte_size FROM timed_homework_photos WHERE batch_id=$1 AND group_id=ANY($2::uuid[]) ORDER BY group_no,sequence_no',[batchId,ids]);
    const scores=await query('SELECT group_id,sequence_no,question_index,question_number,student_answer,reference_answer,score_basis,max_score,awarded_score,is_composition,marginal_notes,needs_review,source_type,answer_anchor FROM timed_homework_question_scores WHERE group_id=ANY($1::uuid[]) ORDER BY group_id,sequence_no,question_index',[ids]);
    const photoMap=new Map(ids.map(id=>[id,[]])),scoreMap=new Map(ids.map(id=>[id,[]]));
    for(const row of photos)photoMap.get(row.group_id)?.push({id:row.id,fileName:row.file_name,groupNo:row.group_no,sequenceNo:row.sequence_no,byteSize:row.byte_size,viewRegions:pageRegions(manifest,row),imageUrl:imageUrl(row.id),markedImageUrl:imageUrl(row.id).replace(/\/image$/,'/marked')});
    for(const row of scores)scoreMap.get(row.group_id)?.push({sequenceNo:row.sequence_no,questionIndex:row.question_index,questionNumber:row.question_number,
      studentAnswer:row.student_answer,referenceAnswer:row.reference_answer,basis:row.score_basis,
      maxScore:row.max_score===null?null:Number(row.max_score),awardedScore:row.awarded_score===null?null:Number(row.awarded_score),
      isComposition:row.is_composition,marginalNotes:row.marginal_notes,needsReview:row.needs_review,sourceType:row.source_type,answerAnchor:row.answer_anchor});
    return groups.map(group=>{
      const output={...serializeGroup(group,subject),photos:photoMap.get(group.id),questionScores:scoreMap.get(group.id)};
      if(subject==='chinese'||group.analysis?.englishVersion===englishVersion){
        const view=workingPaper(group);
        output.workingScore=view.total;
        if(view.staged){
          output.editedResult=view.report;
          output.questionScores=view.report.questionScores;
          output.pendingAudit=true;
        }
      }
      return output;
    });
  };
  app.get('/api/v1/timed-homework/roster',wrap(async(req,res)=>{
    const rows=(await rosterDb.query(`SELECT id,display_name,student_number FROM organization_users
      WHERE organization_id=$1 AND class_id=$2 AND role='student'
      ORDER BY student_number NULLS LAST`,
      [req.organizationId,rosterClassId])).rows;
    res.json({students:rows.map(row=>({id:row.id,name:row.display_name,number:row.student_number}))});
  }));
  app.get('/api/v1/timed-homework/batches',wrap(async(req,res)=>{
    const date=String(req.query?.date||'').trim(),title=String(req.query?.title||'').trim().slice(0,100),
      studentName=String(req.query?.studentName||'').trim().slice(0,40),studentNumber=String(req.query?.studentNumber||'').trim().slice(0,40);
    const parsedDate=date&&/^\d{4}-\d{2}-\d{2}$/.test(date)?new Date(date+'T00:00:00Z'):null;
    if(date&&(!parsedDate||!Number.isFinite(parsedDate.getTime())||parsedDate.toISOString().slice(0,10)!==date))fail('查询日期无效');
    const page=Math.max(1,Math.min(10000,Number.parseInt(req.query?.page,10)||1)),pageSize=10;
    const studentIds=studentName||studentNumber?(await rosterDb.query(`SELECT id FROM organization_users WHERE class_id=$1 AND role='student'
      AND ($2::text IS NULL OR position(lower($2) in lower(display_name))>0)
      AND ($3::text IS NULL OR position($3 in coalesce(student_number::text,''))>0)`,
      [rosterClassId,studentName||null,studentNumber||null])).rows.map(row=>row.id):[];
    const args=[req.teacherId,date||null,title||null,studentName||null,studentNumber||null,studentIds,req.homeworkSubject||'chinese'];
    const where=`b.created_by=$1 AND b.subject_code=$7 AND ($2::text IS NULL OR (b.created_at AT TIME ZONE 'Asia/Shanghai')::date=$2::date)
      AND ($3::text IS NULL OR EXISTS(SELECT 1 FROM timed_homework_groups g WHERE g.batch_id=b.id AND position(lower($3) in lower(coalesce(g.paper_title,'')))>0))
      AND (($4::text IS NULL AND $5::text IS NULL) OR EXISTS(SELECT 1 FROM timed_homework_groups g WHERE g.batch_id=b.id AND
        (g.student_id=ANY($6::uuid[]) OR
          ($4::text IS NULL OR position(lower($4) in lower(coalesce(g.identity_decision->>'name',g.analysis->'identity'->'autoSuggestion'->>'name','')))>0)
          AND ($5::text IS NULL OR position($5 in coalesce(g.identity_decision->>'number',g.analysis->'identity'->'autoSuggestion'->>'number',g.analysis->'identity'->>'filledStudentNumber',g.analysis->'identity'->>'handwrittenStudentNumber',''))>0))))`;
    const total=Number((await query(`SELECT count(*)::int AS n FROM timed_homework_batches b WHERE ${where}`,args))[0].n);
    const rows=await query(`SELECT b.id,b.status,b.created_at,b.updated_at,b.manifest,
      (SELECT count(*)::int FROM timed_homework_groups g WHERE g.batch_id=b.id) AS group_count,
      (SELECT g.paper_title FROM timed_homework_groups g WHERE g.batch_id=b.id AND g.paper_title IS NOT NULL ORDER BY g.group_no LIMIT 1) AS paper_title,
      (SELECT g.student_id FROM timed_homework_groups g WHERE g.batch_id=b.id ORDER BY g.group_no LIMIT 1) AS student_id,
      EXISTS(SELECT 1 FROM timed_homework_groups g WHERE g.batch_id=b.id AND g.status='ready' AND
        (COALESCE(g.edited_result,g.analysis)->'verification'->>'status'='output_incomplete' OR
          NOT EXISTS(SELECT 1 FROM timed_homework_question_scores q WHERE q.group_id=g.id) OR
          EXISTS(SELECT 1 FROM timed_homework_question_scores q WHERE q.group_id=g.id AND
            (q.awarded_score IS NULL OR q.needs_review)))) AS incomplete_result
      FROM timed_homework_batches b WHERE ${where} ORDER BY b.created_at DESC,b.id DESC LIMIT $8 OFFSET $9`,[...args,pageSize,(page-1)*pageSize]);
    res.json({batches:rows.map(row=>({id:row.id,status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,
      groupCount:row.group_count,paperTitle:row.paper_title||null,studentId:row.student_id,
      hasIncompleteResults:row.incomplete_result})),total,page,pageSize});
  }));
  app.get('/api/v1/timed-homework/groups/search',wrap(async(req,res)=>{
    const date=String(req.query?.date||'').trim(),title=String(req.query?.title||'').trim().slice(0,100),
      studentName=String(req.query?.studentName||'').trim().slice(0,40),studentNumber=String(req.query?.studentNumber||'').trim().slice(0,40),
      batchId=String(req.query?.batchId||'').trim();
    if(batchId&&!validId(batchId))fail('批次编号格式无效');
    const parsedDate=date&&/^\d{4}-\d{2}-\d{2}$/.test(date)?new Date(date+'T00:00:00Z'):null;
    if(date&&(!parsedDate||!Number.isFinite(parsedDate.getTime())||parsedDate.toISOString().slice(0,10)!==date))fail('查询日期无效');
    const page=Math.max(1,Math.min(10000,Number.parseInt(req.query?.page,10)||1)),pageSize=10;
    const studentIds=studentName||studentNumber?(await rosterDb.query(`SELECT id FROM organization_users WHERE class_id=$1 AND role='student'
      AND ($2::text IS NULL OR position(lower($2) in lower(display_name))>0)
      AND ($3::text IS NULL OR position($3 in coalesce(student_number::text,''))>0)`,
      [rosterClassId,studentName||null,studentNumber||null])).rows.map(row=>row.id):[];
    const args=[req.teacherId,date||null,title||null,studentName||null,studentNumber||null,studentIds,batchId||null,req.homeworkSubject||'chinese'];
    const where=`b.created_by=$1 AND b.subject_code=$8 AND ($2::text IS NULL OR (b.created_at AT TIME ZONE 'Asia/Shanghai')::date=$2::date)
      AND ($3::text IS NULL OR position(lower($3) in lower(coalesce(g.paper_title,'')))>0)
      AND ($7::uuid IS NULL OR b.id=$7::uuid)
      AND (($4::text IS NULL AND $5::text IS NULL) OR g.student_id=ANY($6::uuid[]) OR
        (($4::text IS NULL OR position(lower($4) in lower(coalesce(g.identity_decision->>'name',g.analysis->'identity'->'autoSuggestion'->>'name','')))>0)
        AND ($5::text IS NULL OR position($5 in coalesce(g.identity_decision->>'number',g.analysis->'identity'->'autoSuggestion'->>'number',g.analysis->'identity'->>'filledStudentNumber',g.analysis->'identity'->>'handwrittenStudentNumber',''))>0)))`;
    const from='FROM timed_homework_groups g JOIN timed_homework_batches b ON b.id=g.batch_id';
    const total=Number((await query(`SELECT count(*)::int AS n ${from} WHERE ${where}`,args))[0].n);
    const rows=await query(`SELECT g.id,g.batch_id,g.group_no,g.paper_title,g.status,g.review_source,g.student_id,g.identity_decision,g.final_score,b.created_at,
      b.grouping_mode,b.manifest->0->>'englishVersion' AS english_version,g.grouping IS NOT NULL AS grouping_ready,
      g.analysis->'identity'->'autoSuggestion'->>'name' AS recognized_name,
      coalesce(g.analysis->'identity'->'autoSuggestion'->>'number',g.analysis->'identity'->>'filledStudentNumber',g.analysis->'identity'->>'handwrittenStudentNumber') AS recognized_number,
      (COALESCE(g.edited_result,g.analysis)->'verification'->>'status'='output_incomplete' OR
        NOT EXISTS(SELECT 1 FROM timed_homework_question_scores q WHERE q.group_id=g.id) OR
        EXISTS(SELECT 1 FROM timed_homework_question_scores q WHERE q.group_id=g.id AND
          (q.awarded_score IS NULL OR q.needs_review))) AS incomplete_result
      ,CASE WHEN NOT EXISTS(SELECT 1 FROM timed_homework_question_scores q WHERE q.group_id=g.id)
          OR EXISTS(SELECT 1 FROM timed_homework_question_scores q WHERE q.group_id=g.id AND
            (q.max_score IS NULL OR q.awarded_score IS NULL)) THEN 'missing'
        WHEN COALESCE(g.edited_result,g.analysis)->'verification'->>'status'='output_incomplete' OR
          EXISTS(SELECT 1 FROM timed_homework_question_scores q WHERE q.group_id=g.id AND q.needs_review)
          THEN 'review'
        ELSE 'complete' END AS scoring_state
      ${from} WHERE ${where} ORDER BY b.created_at DESC,g.group_no,g.id LIMIT $9 OFFSET $10`,[...args,pageSize,(page-1)*pageSize]);
    // Search filters and pagination only determine whether the batch was found.
    // The review queue always covers all of the teacher's groups in that batch.
    let batchReview=null;
    const isEnglish=req.homeworkSubject==='english';
    if(batchId&&rows.length&&(!isEnglish||rows[0].english_version===englishVersion)){
      const groups=await query(`SELECT g.id,g.group_no,g.status,g.review_source,g.analysis,g.edited_result
        ${from} WHERE b.id=$1 AND b.created_by=$2 AND b.subject_code='${isEnglish?'english':'chinese'}' AND b.status='ready'
        ORDER BY g.group_no`,[batchId,req.teacherId]);
      if(groups.length&&groups.every(g=>['ready','reviewed'].includes(g.status))){
        try{
          const {pending,remainingGroups}=manualQueue(groups);
          batchReview={batchId:rows[0].batch_id,pendingCount:pending.length,
            resume:pending.length===0&&remainingGroups>0};
        }catch(error){
          if(error.status!==409)throw error;
          // A stale review task must not make the ordinary search results unavailable.
          batchReview={batchId:rows[0].batch_id,problem:error.message};
        }
      }
    }
    res.json({batchReview,items:rows.map(row=>({id:row.id,batchId:row.batch_id,groupNo:row.group_no,paperTitle:row.paper_title,
      status:row.status,reviewSource:row.review_source||((row.status==='reviewed')?'teacher':null),groupingPending:row.grouping_mode==='ocr'&&!row.grouping_ready,
      studentId:row.student_id,studentName:row.identity_decision?.name||row.recognized_name||'',
      studentNumber:row.identity_decision?.number||row.recognized_number||'',finalScore:row.final_score,
      createdAt:row.created_at,hasIncompleteResults:row.incomplete_result,scoringState:row.scoring_state})),total,page,pageSize});
  }));
  app.post('/api/v1/timed-homework/batches',wrap(async(req,res)=>{
    if(req.body?.traceId!=null&&!validId(req.body.traceId))fail('性能追踪编号无效');
    if(req.body?.groupingMode!=null&&!['ocr','filename'].includes(req.body.groupingMode))fail('作业分组方式无效');
    const groupingMode=req.body?.groupingMode||'filename';
    const groups=groupingMode==='ocr'?[{groupNo:1,pages:inspectOcrManifest(req.body?.files),missingSequenceNumbers:[]}]:
      inspectManifest(req.body?.files);
    const manifest=groups.flatMap(group=>group.pages);
    const client=await db.connect(),batchId=uuid();
    try{
      await client.query('BEGIN');
      const subject=req.homeworkSubject||'chinese';
      if(subject==='english'){
        if(groupingMode!=='ocr')fail('英语作业按卷面分组');
        for(const page of manifest)page.englishVersion=englishVersion;
      }
      await client.query('INSERT INTO timed_homework_batches(id,created_by,manifest,grouping_mode,requires_blank_paper,subject_code,performance_trace_id,essay_submission) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [batchId,req.teacherId,JSON.stringify(manifest),groupingMode,subject==='chinese',subject,req.body?.traceId??null,essayMode(req.body?.essaySubmission,subject)]);
      for(const group of groups)await client.query('INSERT INTO timed_homework_groups(id,batch_id,group_no) VALUES($1,$2,$3)',[uuid(),batchId,group.groupNo]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    res.status(201).json({id:batchId,groups:groups.map(({groupNo,missingSequenceNumbers})=>({groupNo,missingSequenceNumbers}))});
  }));
  app.post('/api/v1/timed-homework/batches/:id/scale-notices',wrap(async(req,res)=>{
    if(req.isWorker||!req.teacherId||req.homeworkSubject==='english')fail('仅限语文批次教师记录',403);
    const batch=await owner(req,req.params.id);
    const notice=teacherScaleNotice(batch.canonical_rubric,req.body);
    if(!notice)fail('请选择同一份标准中满分不同的两道非作文题',400);
    const previous=batch.scale_notices||[];
    const notices=uniqueScaleNotices([...previous,notice]);
    if(notices.length!==previous.length){
      const updated=await query(`UPDATE timed_homework_batches SET scale_notices=$3::jsonb
        WHERE id=$1 AND created_by=$2 AND subject_code='chinese' AND scale_notices=$4::jsonb
        AND canonical_rubric=$5::jsonb RETURNING id`,[batch.id,req.teacherId,JSON.stringify(notices),
          JSON.stringify(previous),JSON.stringify(batch.canonical_rubric)]);
      if(!updated.length)fail('批次记录已变化，请重新打开详情核对',409);
    }
    res.json({notices});
  }));
  app.get('/api/v1/timed-homework/batches/:id',wrap(async(req,res)=>{
    const batch=await owner(req,req.params.id);
    if(req.query?.manualReview==='queue'){
      if(batch.subject_code!=='chinese'&&batch.manifest?.[0]?.englishVersion!==englishVersion||req.query.groupId)
        fail('请按新版作业批次打开人工审核',400);
      // Keep answer text on the server. Only one group is loaded into the viewer.
      const groups=await query(`SELECT id,group_no,status,review_source,student_id,
        jsonb_build_object('essaySubmission',analysis->'essaySubmission','manualAudit',analysis->'manualAudit','viewerPlacements',analysis->'viewerPlacements',
          'scaleNotices',analysis->'scaleNotices','questionScores',analysis->'questionScores',
          'templateAlignment',analysis->'templateAlignment','pages',analysis->'pages','blankLayout',analysis->'blankLayout',
          'missingPrintedPages',analysis->'missingPrintedPages','missingSequenceNumbers',analysis->'missingSequenceNumbers',
          'unresolvedDuplicatePages',analysis->'unresolvedDuplicatePages','crossPageContinuations',analysis->'crossPageContinuations',
          'pendingItems',analysis->'pendingItems','locationGaps',analysis->'locationGaps') AS analysis,
        CASE WHEN edited_result IS NOT NULL THEN jsonb_build_object('manualAudit',edited_result->'manualAudit',
          'questionScores',edited_result->'questionScores','pendingItems',edited_result->'pendingItems',
          'locationGaps',edited_result->'locationGaps') END AS edited_result
        FROM timed_homework_groups WHERE batch_id=$1 ORDER BY group_no`,[batch.id]);
      const ready=batch.status==='ready'&&groups.length>0&&groups.every(g=>['ready','reviewed'].includes(g.status));
      return res.json({id:batch.id,status:batch.status,ready,scaleNotices:batchScaleNotices(batch,groups),
        manualReview:ready?manualQueue(groups):null});
    }
    const selected=req.query?.groupId;
    if(selected&&!validId(selected))fail('作业编号无效',400);
    const groups=selected?await query('SELECT * FROM timed_homework_groups WHERE batch_id=$1 AND id=$2',[batch.id,selected]):
      await query('SELECT * FROM timed_homework_groups WHERE batch_id=$1 ORDER BY group_no',[batch.id]);
    if(selected&&!groups.length)fail('作业不属于本批次',404);
    const noticeGroups=selected&&batch.subject_code==='chinese'?await query(
      "SELECT jsonb_build_object('scaleNotices',analysis->'scaleNotices') AS analysis FROM timed_homework_groups WHERE batch_id=$1 AND analysis ? 'scaleNotices'",[batch.id]):groups;
    const references=await query('SELECT id,file_name,mime_type,sha256,byte_size,page_count FROM timed_homework_references WHERE batch_id=$1 AND NOT essay_only ORDER BY created_at,id',[batch.id]);
    const blankPaper=(await query('SELECT id,file_name,sha256,byte_size,page_count FROM timed_homework_blank_papers WHERE batch_id=$1',[batch.id]))[0];
    const essay=batch.subject_code==='chinese'?await essayFile(batch.id):null;
    const gradeLevel=await classGrade(),rubric=timedCompositionRubric(gradeLevel);
    const groupingJob=(await query('SELECT status,error_message FROM timed_homework_grouping_jobs WHERE batch_id=$1',[batch.id]))[0];
    res.json({id:batch.id,status:batch.status,createdAt:batch.created_at,manifest:batch.manifest,gradeLevel,
      performanceTraceId:batch.performance_trace_id||null,
      subjectCode:batch.subject_code,
      groupingMode:batch.grouping_mode,groupingError:groupingJob?.error_message||null,
      essaySubmission:batch.essay_submission||'auto',requiresBlankPaper:batch.requires_blank_paper,
      blankPaper:blankPaper?{id:blankPaper.id,fileName:blankPaper.file_name,sha256:blankPaper.sha256,
        byteSize:blankPaper.byte_size,pageCount:blankPaper.page_count}:null,
      references:references.map(row=>({id:row.id,fileName:row.file_name,mimeType:row.mime_type,
        sha256:row.sha256,byteSize:row.byte_size,pageCount:row.page_count})),
      essayReference:essay?{fileName:essay.fileName,sha256:essay.sha256}:null,
      canonicalRubric:batch.canonical_rubric||null,scaleNotices:batchScaleNotices(batch,noticeGroups),
      rubric:batch.subject_code!=='english'&&rubric?{id:rubric.id,version:rubric.version,total:rubric.total,dimensions:rubric.dimensions}:null,
      ...(req.query?.manualReview==='1'&&batch.subject_code==='chinese'?
        {manualReview:manualQueue(groups)}:{}),
      groups:await groupDetails(batch.id,groups,batch.manifest,batch.subject_code)});
  }));
  app.delete('/api/v1/timed-homework/batches/:id',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('批次不存在',404);
    const client=await db.connect(),moved=[];
    const staging=path.join(imageDir,'.timed-delete-'+uuid());
    let committed=false;
    try{
      await client.query('BEGIN');
      const batch=(await client.query('SELECT id FROM timed_homework_batches WHERE id=$1 AND created_by=$2 AND subject_code=$3 FOR UPDATE',
        [req.params.id,req.teacherId,req.homeworkSubject||'chinese'])).rows[0];
      if(!batch)fail('批次不存在或不属于当前教师',404);
      const photos=(await client.query('SELECT image_file FROM timed_homework_photos WHERE batch_id=$1',[batch.id])).rows;
      const references=(await client.query('SELECT source_file FROM timed_homework_references WHERE batch_id=$1',[batch.id])).rows;
      const blankPapers=(await client.query('SELECT source_file FROM timed_homework_blank_papers WHERE batch_id=$1',[batch.id])).rows;
      if(photos.some(photo=>!withinImageDir(photo.image_file,imageDir))||
        references.some(reference=>!withinReferenceDir(reference.source_file,imageDir))||
        blankPapers.some(paper=>!withinBlankPaperDir(paper.source_file,imageDir)))fail('批次私有文件位置异常，已停止删除',409);
      await fs.mkdir(staging,{mode:0o700});
      for(const file of [...photos.flatMap(photo=>[photo.image_file,photo.image_file+'.views']),...references.map(reference=>reference.source_file),
        ...blankPapers.map(paper=>paper.source_file)]){
        const target=path.join(staging,path.basename(file));
        try{await fs.rename(file,target);moved.push([file,target]);}
        catch(error){if(error.code!=='ENOENT')throw error;}
      }
      await client.query('DELETE FROM timed_homework_batches WHERE id=$1 AND created_by=$2',[batch.id,req.teacherId]);
      await client.query('COMMIT');committed=true;
      const warnings=[];
      try{await fs.rm(staging,{recursive:true,force:true});}
      catch(error){warnings.push('数据库记录已删除，但原图清理失败，请联系管理员处理私有暂存文件');console.error('timed photo cleanup failed',error);}
      res.json({deleted:true,photoCount:photos.length,referenceCount:references.length,
        blankPaperCount:blankPapers.length,warnings});
    }catch(error){
      let restoreFailed=false;
      if(!committed){await client.query('ROLLBACK').catch(()=>{});
        for(const [original,target] of moved.reverse())await fs.rename(target,original).catch(restoreError=>{
          restoreFailed=true;console.error('timed photo restore failed',restoreError);
        });
        if(!restoreFailed)await fs.rm(staging,{recursive:true,force:true}).catch(()=>{});
      }
      if(restoreFailed)fail('批次删除未完成，且部分原图还原失败，请联系管理员',500);
      if(!error.status){console.error('timed batch delete failed',error);
        fail(error.code==='EACCES'||error.code==='EPERM'?'没有权限处理批次原图，批次未删除，请联系管理员':
          '批次删除失败，记录未提交，请稍后重试',500);}
      throw error;
    }finally{client.release();}
  }));
  app.post('/api/v1/timed-homework/groups/bulk-delete',wrap(async(req,res)=>{
    const ids=req.body?.ids;
    if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(id=>!validId(id))||new Set(ids).size!==ids.length)
      fail('请选择有效且不重复的限时作业');
    const client=await db.connect(),moved=[],staging=path.join(imageDir,'.timed-delete-'+uuid());
    let committed=false;
    try{
      await client.query('BEGIN');
      const selected=(await client.query(`SELECT g.id,g.batch_id,g.group_no FROM timed_homework_groups g
        JOIN timed_homework_batches b ON b.id=g.batch_id WHERE g.id=ANY($1::uuid[]) AND b.created_by=$2 AND b.subject_code=$3`,
        [ids,req.teacherId,req.homeworkSubject||'chinese'])).rows;
      if(selected.length!==ids.length)fail('部分作业不存在或不属于当前教师',404);
      const batchIds=[...new Set(selected.map(group=>group.batch_id))];
      const batches=(await client.query('SELECT id,status,manifest FROM timed_homework_batches WHERE id=ANY($1::uuid[]) FOR UPDATE',[batchIds])).rows;
      const allGroups=(await client.query('SELECT id,batch_id,group_no,status FROM timed_homework_groups WHERE batch_id=ANY($1::uuid[]) FOR UPDATE',[batchIds])).rows;
      if(batches.length!==batchIds.length||allGroups.filter(group=>ids.includes(group.id)).length!==ids.length)
        fail('作业状态已变化，请刷新后重试',409);
      if(batches.some(batch=>['queued','processing'].includes(batch.status))||
        allGroups.some(group=>['queued','processing'].includes(group.status)))fail('有作业正在处理，请完成后再删除',409);
      const selectedIds=new Set(ids),fullBatchIds=batchIds.filter(batchId=>
        allGroups.filter(group=>group.batch_id===batchId).every(group=>selectedIds.has(group.id)));
      if(batches.some(batch=>batch.status==='uploading'&&!fullBatchIds.includes(batch.id)))
        fail('上传中的批次须整体删除，请先完成上传',409);
      const photos=(await client.query('SELECT image_file FROM timed_homework_photos WHERE group_id=ANY($1::uuid[])',[ids])).rows;
      const references=fullBatchIds.length?(await client.query('SELECT source_file FROM timed_homework_references WHERE batch_id=ANY($1::uuid[])',[fullBatchIds])).rows:[];
      const blankPapers=fullBatchIds.length?(await client.query('SELECT source_file FROM timed_homework_blank_papers WHERE batch_id=ANY($1::uuid[])',[fullBatchIds])).rows:[];
      if(photos.some(photo=>!withinImageDir(photo.image_file,imageDir))||
        references.some(reference=>!withinReferenceDir(reference.source_file,imageDir))||
        blankPapers.some(paper=>!withinBlankPaperDir(paper.source_file,imageDir)))fail('私有文件位置异常，已停止删除',409);
      await fs.mkdir(staging,{mode:0o700});
      for(const file of [...photos.flatMap(photo=>[photo.image_file,photo.image_file+'.views']),...references.map(reference=>reference.source_file),
        ...blankPapers.map(paper=>paper.source_file)]){
        const target=path.join(staging,path.basename(file));
        try{await fs.rename(file,target);moved.push([file,target]);}
        catch(error){if(error.code!=='ENOENT')throw error;}
      }
      await client.query('DELETE FROM timed_homework_groups WHERE id=ANY($1::uuid[])',[ids]);
      for(const batch of batches){
        if(fullBatchIds.includes(batch.id))continue;
        const removed=new Set(selected.filter(group=>group.batch_id===batch.id).map(group=>group.group_no));
        const manifest=batch.manifest.filter(file=>!removed.has(file.groupNo));
        const remaining=allGroups.filter(group=>group.batch_id===batch.id&&!selectedIds.has(group.id));
        const nextStatus=remaining.every(group=>['ready','reviewed'].includes(group.status))?'ready':
          remaining.some(group=>group.status==='failed')?'failed':batch.status;
        await client.query('UPDATE timed_homework_batches SET manifest=$2::jsonb,status=$3,updated_at=now() WHERE id=$1',
          [batch.id,JSON.stringify(manifest),nextStatus]);
      }
      if(fullBatchIds.length)await client.query('DELETE FROM timed_homework_batches WHERE id=ANY($1::uuid[])',[fullBatchIds]);
      await client.query('COMMIT');committed=true;
      const warnings=[];
      try{await fs.rm(staging,{recursive:true,force:true});}
      catch(error){warnings.push('数据库记录已删除，但原图清理失败，请联系管理员处理私有暂存文件');console.error('timed photo cleanup failed',error);}
      res.json({deleted:ids.length,photoCount:photos.length,referenceCount:references.length,
        blankPaperCount:blankPapers.length,warnings});
    }catch(error){
      let restoreFailed=false;
      if(!committed){await client.query('ROLLBACK').catch(()=>{});
        for(const [original,target] of moved.reverse())await fs.rename(target,original).catch(restoreError=>{
          restoreFailed=true;console.error('timed photo restore failed',restoreError);
        });
        if(!restoreFailed)await fs.rm(staging,{recursive:true,force:true}).catch(()=>{});
      }
      if(restoreFailed)fail('作业删除未完成，且部分原图还原失败，请联系管理员',500);
      if(!error.status){console.error('timed group bulk delete failed',error);fail('作业删除失败，记录未提交，请稍后重试',500);}
      throw error;
    }finally{client.release();}
  }));
  app.post('/api/v1/timed-homework/batches/:id/photos',upload.single('file'),wrap(async(req,res)=>{
    const batch=await owner(req,req.params.id);
    if(!req.file)fail('请选择照片');
    const uploadName=typeof req.body?.fileName==='string'&&req.body.fileName.length<=120?
      req.body.fileName:normalizeUploadFilename(req.file.originalname);
    const parsed=batch.grouping_mode==='ocr'?{groupNo:1,sequenceNo:Number(req.body?.sequenceNo)}:
      parseTimedFilename(uploadName);
    if(!parsed||!Number.isInteger(parsed.sequenceNo)||parsed.sequenceNo<1)fail('照片编号无效');
    const expected=batch.manifest.find(x=>x.groupNo===parsed.groupNo&&x.sequenceNo===parsed.sequenceNo);
    if(!expected)fail('照片不在本批次清单中');
    if(batch.grouping_mode==='ocr'&&uploadName!==expected.fileName)
      fail('照片文件与本批次清单不一致');
    const hash=crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    if(hash!==expected.sha256||req.file.size!==expected.size)fail('照片内容与预览时不一致，请重新选择原文件');
    const existing=(await query('SELECT id,sha256 FROM timed_homework_photos WHERE batch_id=$1 AND group_no=$2 AND sequence_no=$3',[batch.id,parsed.groupNo,parsed.sequenceNo]))[0];
    if(existing){if(existing.sha256!==hash)fail('该编号已有不同照片',409);return res.json({id:existing.id,alreadyUploaded:true});}
    if(batch.status!=='uploading')fail('此批次已提交识别',409);
    let meta;try{meta=await sharp(req.file.buffer,{limitInputPixels:40000000}).metadata();}catch{fail('照片无法打开');}
    if(!['jpeg','png','webp'].includes(meta.format))fail('仅支持 JPEG、PNG、WebP 原图');
    const mime={jpeg:'image/jpeg',png:'image/png',webp:'image/webp'}[meta.format];
    const group=(await query('SELECT id FROM timed_homework_groups WHERE batch_id=$1 AND group_no=$2',[batch.id,parsed.groupNo]))[0];
    const photoId=uuid(),file=path.join(imageDir,'timed-'+photoId+'.'+(meta.format==='jpeg'?'jpg':meta.format));
    await fs.writeFile(file,req.file.buffer,{mode:0o600,flag:'wx'});
    await prepareSheet(file,0);
    try{
      await db.query(`INSERT INTO timed_homework_photos(id,batch_id,group_id,file_name,group_no,sequence_no,image_file,mime_type,sha256,byte_size)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[photoId,batch.id,group.id,expected.fileName,parsed.groupNo,parsed.sequenceNo,file,mime,hash,req.file.size]);
    }catch(error){
      await fs.unlink(file).catch(()=>{});
      await fs.rm(file+'.views',{recursive:true,force:true}).catch(()=>{});
      throw error;
    }
    res.status(201).json({id:photoId,alreadyUploaded:false});
  }));
  app.post('/api/v1/timed-homework/batches/:id/references',referenceUpload.single('file'),wrap(async(req,res)=>{
    const batch=await owner(req,req.params.id);
    if(!req.file)fail('请选择评分标准文件');
    const essay=req.body?.composition==='1';
    if(essay&&batch.subject_code!=='chinese')fail('作文标准仅适用于语文限时作业',422);
    const uploadName=typeof req.body?.fileName==='string'&&req.body.fileName.length<=120?
      req.body.fileName:normalizeUploadFilename(req.file.originalname);
    const image=/\.(jpe?g|png|webp)$/i.test(uploadName);
    const source=image?await inspectTimedReferenceImage(req.file.buffer,uploadName):
      await extractTimedReference(req.file.buffer,uploadName);
    const client=await db.connect();let file=null;
    try{
      await client.query('BEGIN');
      const locked=(await client.query('SELECT status FROM timed_homework_batches WHERE id=$1 FOR UPDATE',[batch.id])).rows[0];
      if(locked?.status!=='uploading')fail('此批次已提交识别，不能再修改评分标准',409);
      const existing=(await client.query('SELECT id,essay_only FROM timed_homework_references WHERE batch_id=$1 AND sha256=$2',
        [batch.id,source.sha256])).rows[0];
      if(existing&&!!existing.essay_only!==essay)fail('作文标准与试卷标准请分别上传不同文件',409);
      if(existing){await client.query('COMMIT');return res.json({id:existing.id,alreadyUploaded:true});}
      const rows=(await client.query('SELECT mime_type,byte_size,length(extracted_text) AS chars FROM timed_homework_references WHERE batch_id=$1 AND essay_only=$2',
        [batch.id,essay])).rows;
      if(essay&&rows.length)fail('每批只能上传一份作文标准',409);
      if(essay&&!image&&(source.text.length>20000||!/[0-9０-９]/.test(source.text.replace(/【第 \d+ 页】/g,''))))
        fail('请上传可提取文字和分值的作文评分标准，最多 20000 字符',422);
      const hasImages=rows.some(row=>isTimedReferenceImage(row.mime_type));
      if(rows.length&&hasImages!==image)fail('图片评分标准与 PDF／DOCX 不能混合上传');
      if(image&&rows.length>=TIMED_REFERENCE_IMAGE_LIMIT)
        fail('评分标准图片最多 '+TIMED_REFERENCE_IMAGE_LIMIT+' 张');
      if(!image&&rows.length>=3)fail('每批最多上传 3 份评分标准文档');
      if(image&&rows.reduce((sum,row)=>sum+Number(row.byte_size),0)+source.byteSize>TIMED_REFERENCE_IMAGE_BYTES)
        fail('本批评分标准图片合计不得超过 60 MiB');
      if(!image&&rows.reduce((sum,row)=>sum+Number(row.chars),0)+source.text.length>40000)
        fail('本批评分标准合计文字不得超过 40000 字符');
      const id=uuid(),extension={
        'application/pdf':'pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
        'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[source.mimeType];
      file=path.join(imageDir,`timed-ref-${id}.${extension}`);
      await fs.writeFile(file,req.file.buffer,{mode:0o600,flag:'wx'});
      await client.query(`INSERT INTO timed_homework_references
        (id,batch_id,file_name,mime_type,source_file,sha256,byte_size,page_count,extracted_text,essay_only)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id,batch.id,source.fileName,source.mimeType,file,source.sha256,source.byteSize,source.pageCount,source.text||'',essay]);
      await client.query('COMMIT');
      file=null;
      res.status(201).json({id,alreadyUploaded:false,characters:source.text?.length||0,pageCount:source.pageCount});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});if(file)await fs.unlink(file).catch(()=>{});throw error;}
    finally{client.release();}
  }));
  app.get('/api/v1/timed-homework/references/:id/image',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('评分标准图片不存在',404);
    const row=(await query(`SELECT r.source_file,r.mime_type,b.created_by,b.subject_code FROM timed_homework_references r
      JOIN timed_homework_batches b ON b.id=r.batch_id WHERE r.id=$1`,[req.params.id]))[0];
    if(!row||!isTimedReferenceImage(row.mime_type)||!req.isWorker&&
      (row.created_by!==req.teacherId||req.homeworkSubject&&row.subject_code!==req.homeworkSubject))
      fail('评分标准图片不存在',404);
    if(!withinReferenceDir(row.source_file,imageDir))fail('评分标准图片位置异常',409);
    if(await offerObject(req,res,row.source_file,row.mime_type))return;
    const bytes=await fs.readFile(row.source_file).catch(error=>{
      if(error.code==='ENOENT')fail('评分标准图片文件缺失',404);throw error;
    });
    res.set('Cache-Control','private, no-store').type(row.mime_type).send(bytes);
  }));
  app.post('/api/v1/timed-homework/batches/:id/references/:referenceId/recognized-text',wrap(async(req,res)=>{
    if(!req.isWorker||!validId(req.params.id)||!validId(req.params.referenceId))fail('评分标准图片不存在',404);
    const text=String(req.body?.text||'').replace(/\u0000/g,'').trim();
    if(text.length<8||text.length>20000||/【无法辨认】/.test(text))
      fail('评分标准图片有关键内容无法辨认，需提供更清晰图片',422);
    const total=(await query(`SELECT COALESCE(sum(length(extracted_text)),0)::int AS chars
      FROM timed_homework_references WHERE batch_id=$1 AND id<>$2 AND essay_only=(SELECT essay_only FROM timed_homework_references WHERE id=$2 AND batch_id=$1)`,
      [req.params.id,req.params.referenceId]))[0];
    if(Number(total?.chars||0)+text.length>40000)
      fail('本批评分标准识别文字合计超过 40000 字符，请拆分标准',422);
    const rows=await query(`UPDATE timed_homework_references SET extracted_text=$4
      WHERE id=$1 AND batch_id=$2 AND sha256=$3 AND extracted_text='' AND mime_type LIKE 'image/%'
      RETURNING extracted_text`,[req.params.referenceId,req.params.id,req.body?.sha256,text]);
    if(rows.length)return res.json({text:rows[0].extracted_text});
    const existing=(await query(`SELECT extracted_text FROM timed_homework_references
      WHERE id=$1 AND batch_id=$2 AND sha256=$3 AND mime_type LIKE 'image/%'`,
      [req.params.referenceId,req.params.id,req.body?.sha256]))[0];
    if(!existing)fail('评分标准图片不存在',404);
    res.json({text:existing.extracted_text});
  }));
  app.post('/api/v1/timed-homework/batches/:id/blank-paper',blankPaperUpload.single('file'),wrap(async(req,res)=>{
    const batch=await owner(req,req.params.id);
    if(batch.subject_code==='english')fail('英语按原图批改，无需上传底稿');
    if(batch.status!=='uploading')fail('此批次已提交识别，不能修改空白作业底稿',409);
    if(!req.file)fail('请选择空白作业底稿 PDF');
    const uploadName=typeof req.body?.fileName==='string'&&req.body.fileName.length<=120?
      req.body.fileName:normalizeUploadFilename(req.file.originalname);
    const paper=await inspectTimedBlankPaper(req.file.buffer,uploadName);
    const existing=(await query('SELECT id,sha256,file_name,byte_size,page_count FROM timed_homework_blank_papers WHERE batch_id=$1',[batch.id]))[0];
    if(existing){
      if(existing.sha256!==paper.sha256)fail('本批次已有不同的空白作业底稿，请新建批次',409);
      return res.json({id:existing.id,fileName:existing.file_name,sha256:existing.sha256,
        byteSize:existing.byte_size,pageCount:existing.page_count,alreadyUploaded:true});
    }
    const id=uuid(),file=path.join(imageDir,`timed-blank-${id}.pdf`);
    await fs.writeFile(file,req.file.buffer,{mode:0o600,flag:'wx'});
    try{await db.query(`INSERT INTO timed_homework_blank_papers
      (id,batch_id,file_name,source_file,sha256,byte_size,page_count) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [id,batch.id,paper.fileName,file,paper.sha256,paper.byteSize,paper.pageCount]);}
    catch(error){await fs.unlink(file).catch(()=>{});throw error;}
    res.status(201).json({id,fileName:paper.fileName,sha256:paper.sha256,
      byteSize:paper.byteSize,pageCount:paper.pageCount,alreadyUploaded:false});
  }));
  app.get('/api/v1/timed-homework/blank-papers/:id/file',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('空白作业底稿不存在',404);
    const paper=(await query(`SELECT p.source_file,b.created_by,b.subject_code FROM timed_homework_blank_papers p
      JOIN timed_homework_batches b ON b.id=p.batch_id WHERE p.id=$1`,[req.params.id]))[0];
    if(!paper||!req.isWorker&&(paper.created_by!==req.teacherId||
      req.homeworkSubject&&paper.subject_code!==req.homeworkSubject))fail('空白作业底稿不存在',404);
    if(!withinBlankPaperDir(paper.source_file,imageDir))fail('空白作业底稿位置异常',409);
    const bytes=await fs.readFile(paper.source_file).catch(error=>{
      if(error.code==='ENOENT')fail('空白作业底稿文件缺失',404);throw error;
    });
    res.set('Cache-Control','private, no-store').type('application/pdf').send(bytes);
  }));
  app.get('/api/v1/timed-homework/photos/:id/image',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('照片不存在',404);
    const viewRotation=Number(req.query?.rotation||0);
    if(![0,90,180,270].includes(viewRotation))fail('照片旋转角度无效');
    const rows=await query(`SELECT p.image_file,p.mime_type,p.group_no,p.sequence_no,b.manifest,b.created_by,b.subject_code FROM timed_homework_photos p
      JOIN timed_homework_batches b ON b.id=p.batch_id WHERE p.id=$1`,[req.params.id]);
    if(!rows.length||!req.isWorker&&(rows[0].created_by!==req.teacherId||
      req.homeworkSubject&&rows[0].subject_code!==req.homeworkSubject))fail('照片不存在',404);
    if(!withinImageDir(rows[0].image_file,imageDir))fail('原图位置异常，请联系管理员',409);
    let bytes,mime=rows[0].mime_type;
    const rects=pageRegions(rows[0].manifest,rows[0]),column=Number(req.query?.column)-1;
    try{
      if(req.query?.column!==undefined){
        bytes=await rawColumn(rows[0].image_file,rects,column);
        if(rects[column].rotation)bytes=await sharp(bytes).rotate(rects[column].rotation).jpeg({quality:94}).toBuffer();
      }else{
        const file=rows[0].image_file;
        if(!req.isWorker&&!viewRotation&&['sheet','bounds'].includes(req.query?.preview)){
          const preview=await prepareSheet(file,rects?.[0]?.rotation||0);
          if(preview?.cropped){
            if(req.query.preview==='sheet'){
              const sheet=file+'.views/'+preview.base+'.jpg';
              if(await offerObject(req,res,sheet,'image/jpeg'))return;
              bytes=await fs.readFile(file+'.views/'+preview.base+'.jpg').catch(()=>null);
              if(bytes)mime='image/jpeg';
            }else res.set('X-Timed-Sheet-Rect',JSON.stringify(preview.rect));
          }
        }
        if(!bytes&&!viewRotation&&await offerObject(req,res,file,mime))return;
        bytes??=await fs.readFile(file);
      }
    }
    catch(error){if(error.code==='ENOENT')fail('原图文件缺失，请联系管理员',404);throw error;}
    if(viewRotation)bytes=await sharp(bytes,{limitInputPixels:40000000}).autoOrient()
      .rotate(viewRotation).png().toBuffer();
    res.set('Cache-Control','private, no-store').type(viewRotation?'png':mime).send(bytes);
  }));
  app.get('/api/v1/timed-homework/photos/:id/marked',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('照片不存在',404);
    const viewRotation=Number(req.query?.rotation||0);
    if(![0,90,180,270].includes(viewRotation))fail('照片旋转角度无效');
    const photo=(await query(`SELECT p.image_file,p.group_id,p.group_no,p.sequence_no,b.manifest,b.created_by,b.subject_code,b.canonical_rubric,g.edited_result,g.final_score,
      g.analysis->'viewerPlacements' AS placements,g.analysis->'manualAudit' AS active_audit,
      g.analysis->'scoring' AS original_scoring,
      g.analysis->'templateAlignment'->'pages'->(p.sequence_no-1)->'answerZones' AS zones,
      COALESCE(g.edited_result->'questionScores',g.analysis->'questionScores') AS saved_scores FROM timed_homework_photos p
      JOIN timed_homework_batches b ON b.id=p.batch_id
      JOIN timed_homework_groups g ON g.id=p.group_id WHERE p.id=$1`,[req.params.id]))[0];
    if(!photo||!req.isWorker&&(photo.created_by!==req.teacherId||
      req.homeworkSubject&&photo.subject_code!==req.homeworkSubject))fail('照片不存在',404);
    if(!withinImageDir(photo.image_file,imageDir))fail('原图位置异常',409);
    const scores=await query(`SELECT question_number,student_answer,reference_answer,score_basis,max_score,awarded_score,
      needs_review,is_composition,answer_anchor,question_index,sequence_no FROM timed_homework_question_scores
      WHERE group_id=$1 AND (sequence_no=$2 OR $3::boolean AND sequence_no>0) ORDER BY sequence_no,question_index`,
      [photo.group_id,photo.sequence_no,!!photo.placements]);
    const rects=pageRegions(photo.manifest,photo);
    if(!rects&&req.query?.column!==undefined)fail('分栏不存在',404);
    const findings=photo.edited_result?.teacherFindings;
    const essay=scores.find(row=>row.is_composition&&row.awarded_score!==null);
    const compositionGrade=findings?.compositionSequenceNo===photo.sequence_no&&essay&&
      Number(findings.compositionOffTopicScore)===Number(essay.awarded_score)?
      findings.compositionGradeLabel:null;
    const view=photo.subject_code==='chinese'?workingPaper({edited_result:photo.edited_result,
      analysis:{questionScores:photo.saved_scores,manualAudit:photo.active_audit,scoring:photo.original_scoring},final_score:photo.final_score}):null;
    const mapped=scores.map(row=>{
      const page=row.sequence_no??photo.sequence_no;
      const saved=(view?.report?.questionScores||photo.saved_scores)?.find(item=>item.sequenceNo===page&&
        item.questionIndex===row.question_index&&item.questionNumber===row.question_number);
      if(exemptEssay(saved))return null;
      if(view?.staged&&saved)row={...row,awarded_score:saved.awardedScore,needs_review:saved.needsReview,
        answer_anchor:saved.answerAnchor,score_basis:saved.basis,student_answer:saved.studentAnswer};
      return placeRow({...row,page,slot_rule:saved?.slotRule,manualPlacement:saved?.manualPlacement,answer_region:saved?.answerRegion,
        open_response:saved?.openResponse===true},photo.placements);
    }).filter(row=>row?.page===photo.sequence_no);
    const totalScore=photo.sequence_no===1?(view?view.total:photo.final_score??
      (photo.edited_result?.scoring||photo.original_scoring)?.provisionalScore):null;
    const rendering=await renderKey(req,photo.image_file,[mapped,totalScore,compositionGrade,viewRotation,
      photo.zones,photo.subject_code,rects,req.query?.column??1]);
    if(rendering?.respond(res))return;
    const marked=rects?await markedColumn(photo.image_file,rects,Number(req.query?.column??1)-1,mapped,
      {totalScore,compositionGrade,viewRotation,zones:photo.zones}):await renderTimedMarkedImage(await fs.readFile(photo.image_file)
        .catch(error=>{if(error.code==='ENOENT')fail('原图文件缺失',404);throw error;}),mapped,
      {totalScore,compositionGrade,viewRotation,includeLayout:true,
        });
    if(rendering&&await rendering.save(marked,res))return;
    res.set({'Cache-Control':'private, no-store','X-Timed-Photo-Width':String(marked.photoWidth),
      'X-Timed-Photo-Height':String(marked.photoHeight)}).type('png').send(marked.image);
  }));
  app.get('/api/v1/timed-homework/batches/:id/blank-preview/:page',wrap(async(req,res)=>{
    const batch=await owner(req,req.params.id);
    if(req.isWorker||batch.subject_code!=='chinese'||batch.status!=='uploading')fail('无法预览此底稿',403);
    const paper=(await query('SELECT page_count,source_file FROM timed_homework_blank_papers WHERE batch_id=$1',[batch.id]))[0];
    if(!paper||!withinBlankPaperDir(paper.source_file,imageDir))fail('空白底稿不存在',404);
    const data=await blankPreview(paper,Number(req.params.page));
    res.set('Cache-Control','private, no-store').type('image/jpeg').send(data);
  }));
  app.post('/api/v1/timed-homework/batches/:id/analyze',wrap(async(req,res)=>{
    const batch=await owner(req,req.params.id);
    if(batch.status!=='uploading')return res.json({status:batch.status});
    if(batch.subject_code==='english'&&batch.manifest[0]?.englishVersion!==englishVersion)
      fail('旧版英语批次请重新上传',409);
    const photos=await query('SELECT group_no,sequence_no FROM timed_homework_photos WHERE batch_id=$1',[batch.id]);
    if(photos.length!==batch.manifest.length)fail('尚有照片未上传完成',409);
    const references=await query(`SELECT id,file_name,mime_type,sha256,extracted_text
      FROM timed_homework_references WHERE batch_id=$1 AND NOT essay_only ORDER BY created_at,id`,[batch.id]);
    if(!references.length)fail('请先上传评分标准',409);
    if(batch.subject_code==='english'&&process.env.TIMED_RUBRIC_NORMALIZATION_ENABLED==='false')
      fail('英语批改需要启用评分标准识别，当前不能提交',409);
    if(references.some(row=>isTimedReferenceImage(row.mime_type))&&
      process.env.TIMED_RUBRIC_NORMALIZATION_ENABLED==='false')
      fail('图片评分标准需要启用评分标准识别，当前不能提交',409);
    if(batch.requires_blank_paper&&!(await query('SELECT id FROM timed_homework_blank_papers WHERE batch_id=$1',[batch.id])).length)
      fail('请先上传空白作业底稿',409);
    let cachedRubric=null,cachedFrom=null;
    if(batch.subject_code==='chinese'&&process.env.TIMED_RUBRIC_NORMALIZATION_ENABLED!=='false'&&
      !references.some(row=>isTimedReferenceImage(row.mime_type))){
      const candidates=await query(`SELECT DISTINCT b.id,b.canonical_rubric,b.created_at
        FROM timed_homework_batches b JOIN timed_homework_references r ON r.batch_id=b.id AND NOT r.essay_only
        WHERE b.created_by=$1 AND b.id<>$2 AND r.sha256=$3 AND b.canonical_rubric IS NOT NULL AND b.subject_code=$4
        ORDER BY b.created_at DESC LIMIT 50`,[batch.created_by,batch.id,references[0].sha256,batch.subject_code]);
      for(const candidate of candidates){
        const previous=await query(`SELECT id,file_name,sha256,extracted_text
          FROM timed_homework_references WHERE batch_id=$1 AND NOT essay_only ORDER BY created_at,id`,[candidate.id]);
        cachedRubric=reuseTimedCanonicalRubric(candidate.canonical_rubric,previous,references);
        if(cachedRubric){cachedFrom=candidate.id;break;}
      }
    }
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const locked=await client.query("SELECT id FROM timed_homework_batches WHERE id=$1 AND status='uploading' FOR UPDATE",[batch.id]);
      if(!locked.rowCount)fail('该批次已经提交，请刷新查看',409);
      if(req.body?.calibration){
        if(req.isWorker||batch.subject_code!=='chinese'||!batch.manifest.some(p=>p.pageMode==='whole-v1'))
          fail('仅支持整张语文试卷校准',422);
        const paper=(await client.query('SELECT sha256,page_count FROM timed_homework_blank_papers WHERE batch_id=$1 FOR UPDATE',[batch.id])).rows[0];
        const boxes=calibration(req.body.calibration,paper);
        await client.query('UPDATE timed_homework_blank_papers SET calibration=$2::jsonb WHERE batch_id=$1',[batch.id,JSON.stringify(boxes)]);
      }
      if(cachedRubric)await client.query(`UPDATE timed_homework_batches
        SET canonical_rubric=COALESCE(canonical_rubric,$2::jsonb) WHERE id=$1`,
      [batch.id,JSON.stringify(cachedRubric)]);
      if(batch.grouping_mode==='ocr'){
        await client.query('INSERT INTO timed_homework_grouping_jobs(id,batch_id) VALUES($1,$2)',[uuid(),batch.id]);
        await client.query("UPDATE timed_homework_groups SET status='queued' WHERE batch_id=$1",[batch.id]);
      }else{
        for(const group of (await client.query('SELECT id FROM timed_homework_groups WHERE batch_id=$1',[batch.id])).rows){
          await client.query('INSERT INTO timed_homework_jobs(id,group_id) VALUES($1,$2)',[uuid(),group.id]);
          await client.query("UPDATE timed_homework_groups SET status='queued' WHERE id=$1",[group.id]);
        }
      }
      await client.query("UPDATE timed_homework_batches SET status='queued',updated_at=now() WHERE id=$1",[batch.id]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    if(cachedFrom)console.info('限时作业复用同源评分标准 '+JSON.stringify({batchId:batch.id,
      sourceBatchId:cachedFrom,referenceCount:references.length}));
    res.json({status:'queued'});
  }));
  app.get('/api/v1/timed-homework/grouping-jobs/next',wrap(async(_req,res)=>{
    const client=await db.connect();
    let job;
    try{
      await client.query('BEGIN');
      job=(await client.query(`SELECT id,batch_id FROM timed_homework_grouping_jobs
        WHERE EXISTS(SELECT 1 FROM timed_homework_batches b WHERE b.id=timed_homework_grouping_jobs.batch_id AND ${timedSubjectSql})
        AND (status='queued' OR (status='processing' AND claimed_at<now()-interval '20 minutes'))
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
      if(!job){await client.query('COMMIT');return res.json({job:null});}
      await client.query("UPDATE timed_homework_grouping_jobs SET status='processing',claimed_at=now(),claim_lease_id=$2 WHERE id=$1",[job.id,claimLease(_req)]);
      await client.query("UPDATE timed_homework_batches SET status='processing',updated_at=now() WHERE id=$1",[job.batch_id]);
      await client.query("UPDATE timed_homework_groups SET status='processing' WHERE batch_id=$1",[job.batch_id]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{await client.release();}
      const photos=await query('SELECT id,sequence_no,byte_size,sha256 FROM timed_homework_photos WHERE batch_id=$1 ORDER BY sequence_no',[job.batch_id]);
      const references=await query('SELECT id,file_name,mime_type,sha256,extracted_text,source_file FROM timed_homework_references WHERE batch_id=$1 AND NOT essay_only ORDER BY created_at,id',[job.batch_id]);
      const blankPaper=(await query('SELECT id,sha256,page_count FROM timed_homework_blank_papers WHERE batch_id=$1',[job.batch_id]))[0];
      const batch=(await query('SELECT canonical_rubric,subject_code,manifest,essay_submission FROM timed_homework_batches WHERE id=$1',[job.batch_id]))[0];
      let referenceHighlights;
      const [ref]=references;
      if(batch?.subject_code==='chinese'&&!batch.canonical_rubric&&references.length===1&&
         ref.mime_type==='application/pdf'&&typeof ref.source_file==='string'&&withinReferenceDir(ref.source_file,imageDir)){
        try{
          const stat=await fs.lstat(ref.source_file);
          if(stat.isFile()&&stat.size<=10*1024**2){
            const runs=await referenceInk(await fs.readFile(ref.source_file),ref.sha256,ref.extracted_text);
            if(runs.length)referenceHighlights=runs;
          }
        }catch{console.warn('评分标准彩色文字不可用，保留原文核验');}
      }
      res.json({job:{referenceHighlights,id:job.id,batchId:job.batch_id,gradeLevel:await classGrade(),
        essayReference:batch?.subject_code==='chinese'?await essayFile(job.batch_id):null,
        essaySubmission:batch?.essay_submission||'auto',canonicalRubric:batch?.canonical_rubric||null,subjectCode:batch?.subject_code||'chinese',
        wholePages:batch?.subject_code==='chinese'&&!!batch.manifest?.some(page=>page.pageMode==='whole-v1'),
        blankPaper:blankPaper?{sha256:blankPaper.sha256,pageCount:blankPaper.page_count,
          fileUrl:'/grading-api/api/v1/timed-homework/blank-papers/'+blankPaper.id+'/file'}:null,
        probePairs:batch?.subject_code==='chinese'&&!!batch.manifest?.length&&
          batch.manifest.every(p=>p.pageMode==='whole-v1'&&p.viewRegions?.length===2),
        rotations:batch?.subject_code==='english'?batch.manifest.map(p=>p.viewRegions?.[0]?.rotation||0):undefined,
        photoBytes:photos.reduce((total,photo)=>total+Number(photo.byte_size),0),
        references:referenceJobRows(references),
        imageUrls:photos.map(photo=>imageUrl(photo.id)),
        imageSha256:photos.map(photo=>photo.sha256),
        imageByteSizes:photos.map(photo=>Number(photo.byte_size))}});
  }));
  app.post('/api/v1/timed-homework/grouping-jobs/:id/heartbeat',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('分组任务不存在',404);
    const rows=await query("UPDATE timed_homework_grouping_jobs SET claimed_at=now() WHERE id=$1 AND status='processing' AND claim_lease_id IS NOT DISTINCT FROM $2::uuid RETURNING id",[req.params.id,claimLease(req)]);
    if(!rows.length)fail('分组任务状态无效',409);
    res.json({ok:true});
  }));
  app.post('/api/v1/timed-homework/grouping-jobs/:id/result',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('分组任务不存在',404);
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const job=await checkTimedClaim(client,req.params.id,claimLease(req),true);
      if(job.status==='done'){await client.query('COMMIT');return res.json({ok:true,alreadyDone:true});}
      if(!job||job.status!=='processing')fail('分组任务状态无效',409);
      const batch=(await client.query('SELECT * FROM timed_homework_batches WHERE id=$1 FOR UPDATE',[job.batch_id])).rows[0];
      if(!batch||batch.grouping_mode!=='ocr')fail('分组批次状态无效',409);
      const photos=(await client.query('SELECT id,sequence_no FROM timed_homework_photos WHERE batch_id=$1 ORDER BY sequence_no',[batch.id])).rows;
      if(photos.length!==batch.manifest.length)fail('分组照片数量与清单不一致',409);
      const checked=validateTimedWindow(req.body?.groups,photos.length);
      const groups=mergeTimedWindows([{start:0,groups:checked}],photos.length);
      const pairs=req.body?.workerMeta?.pairedSheets;
      if(pairs!=null){
        if(batch.subject_code!=='chinese')fail('不支持双页分组',422);
        const blank=(await client.query('SELECT page_count FROM timed_homework_blank_papers WHERE batch_id=$1',[batch.id])).rows[0];
        verifyPairedGroups(groups,pairs,blank?.page_count,photos.length);
      }
      const photoIds=new Map(photos.map(photo=>[photo.sequence_no,photo.id]));
      const staging=(await client.query('SELECT id FROM timed_homework_groups WHERE batch_id=$1 AND group_no=1 FOR UPDATE',[batch.id])).rows[0];
      if(!staging)fail('分组暂存记录不存在',409);
      await client.query('UPDATE timed_homework_photos SET group_no=100001 WHERE batch_id=$1',[batch.id]);
      const manifest=[];
      for(const [index,group] of groups.entries()){
        const groupNo=index+1,groupId=index===0?staging.id:uuid();
        if(index>0)await client.query('INSERT INTO timed_homework_groups(id,batch_id,group_no,status,grouping) VALUES($1,$2,$3,$4,$5::jsonb)',
          [groupId,batch.id,groupNo,'queued',JSON.stringify(group)]);
        else await client.query('UPDATE timed_homework_groups SET grouping=$2::jsonb WHERE id=$1',
          [groupId,JSON.stringify(group)]);
        for(const [pageIndex,originalNo] of group.pageIndices.entries()){
          const sequenceNo=pageIndex+1,id=photoIds.get(originalNo);
          await client.query('UPDATE timed_homework_photos SET group_id=$2,group_no=$3,sequence_no=$4 WHERE id=$1',
            [id,groupId,groupNo,sequenceNo]);
          manifest.push({...pairedLayout(batch.manifest[originalNo-1],pairs?.[originalNo-1]),groupNo,sequenceNo});
        }
        await client.query('INSERT INTO timed_homework_jobs(id,group_id) VALUES($1,$2)',[uuid(),groupId]);
      }
      await client.query("UPDATE timed_homework_groups SET status='queued' WHERE id=$1",[staging.id]);
      await client.query('UPDATE timed_homework_batches SET manifest=$2::jsonb,status=$3,updated_at=now() WHERE id=$1',
        [batch.id,JSON.stringify(manifest),'queued']);
      await client.query(`UPDATE timed_homework_grouping_jobs SET status='done',completed_at=now(),
        prompt_hash=$2,worker_version=$3,error_message=NULL WHERE id=$1`,
        [job.id,req.body?.workerMeta?.promptHash||null,req.body?.workerMeta?.workerVersion||null]);
      await client.query('COMMIT');res.json({groupCount:groups.length,status:'queued'});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.post('/api/v1/timed-homework/grouping-jobs/:id/fail',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('任务不存在',404);
    const reason=String(req.body?.error||'处理失败').slice(0,300);
    res.json(await failTimedJob(db,req.params.id,claimLease(req),reason,true));
  }));
  app.get('/api/v1/timed-homework/jobs/next',wrap(async(_req,res)=>{
    const client=await db.connect();
    let job,group;
    try{
      await client.query('BEGIN');
      job=(await client.query(`SELECT j.id,j.group_id FROM timed_homework_jobs j
        JOIN timed_homework_groups g ON g.id=j.group_id
        JOIN timed_homework_batches b ON b.id=g.batch_id
        WHERE ${timedReadyCondition()}
        ORDER BY j.created_at FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
      if(!job){await client.query('COMMIT');return res.json({job:null});}
      await client.query("UPDATE timed_homework_jobs SET status='processing',claimed_at=now(),claim_lease_id=$2 WHERE id=$1",[job.id,claimLease(_req)]);
      await client.query("UPDATE timed_homework_groups SET status='processing' WHERE id=$1",[job.group_id]);
      group=(await client.query('SELECT batch_id,group_no FROM timed_homework_groups WHERE id=$1',[job.group_id])).rows[0];
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{await client.release();}
      const photos=await query('SELECT id,file_name,sequence_no,sha256 FROM timed_homework_photos WHERE group_id=$1 ORDER BY sequence_no',[job.group_id]);
      const references=await query('SELECT id,file_name,mime_type,sha256,extracted_text FROM timed_homework_references WHERE batch_id=$1 AND NOT essay_only ORDER BY created_at,id',[group.batch_id]);
      const blankPaper=(await query('SELECT id,sha256,page_count,calibration FROM timed_homework_blank_papers WHERE batch_id=$1',[group.batch_id]))[0];
      const batch=(await query('SELECT canonical_rubric,requires_blank_paper,subject_code,manifest,essay_submission FROM timed_homework_batches WHERE id=$1',[group.batch_id]))[0];
      res.json({job:{id:job.id,groupId:job.group_id,batchId:group.batch_id,groupNo:group.group_no,gradeLevel:await classGrade(),
        essayReference:batch?.subject_code==='chinese'?await essayFile(group.batch_id):null,
        essaySubmission:batch?.essay_submission||'auto',canonicalRubric:batch?.canonical_rubric||null,subjectCode:batch?.subject_code||'chinese',
        calibration:batch?.subject_code==='chinese'?blankPaper?.calibration:null,
        pairedSheets:batch?.subject_code==='chinese'&&batch.manifest?.some(p=>p.pairedSheet)?
          batch.manifest.filter(p=>p.groupNo===group.group_no).sort((a,b)=>a.sequenceNo-b.sequenceNo).map(p=>p.pairedSheet):null,
        wholePages:batch?.subject_code==='chinese'&&!!batch.manifest?.some(page=>page.pageMode==='whole-v1'),
        requiresBlankPaper:batch?.requires_blank_paper===true,
        blankPaper:blankPaper?{sha256:blankPaper.sha256,pageCount:blankPaper.page_count,
          fileUrl:'/grading-api/api/v1/timed-homework/blank-papers/'+blankPaper.id+'/file'}:null,
        references:referenceJobRows(references),
        photos:photos.map(x=>({sequenceNo:x.sequence_no,fileName:x.file_name,sha256:x.sha256,imageUrl:imageUrl(x.id),
          rotation:batch?.subject_code==='english'?pageRegions(batch.manifest,{group_no:group.group_no,sequence_no:x.sequence_no})?.[0]?.rotation||0:undefined}))}});
  }));
  app.post('/api/v1/timed-homework/batches/:id/canonical-rubric',wrap(async(req,res)=>{
    if(!req.isWorker||!validId(req.params.id))fail('批次不存在',404);
    const references=await query('SELECT id,file_name,mime_type,sha256,extracted_text FROM timed_homework_references WHERE batch_id=$1 AND NOT essay_only ORDER BY created_at,id',[req.params.id]);
    if(!references.length)fail('评分标准不存在',409);
    if(references.some(row=>isTimedReferenceImage(row.mime_type)&&!row.extracted_text))
      fail('评分标准图片尚未完成识别',409);
    const batch=(await query('SELECT subject_code FROM timed_homework_batches WHERE id=$1',[req.params.id]))[0];
    if(!batch)fail('批次不存在',404);
    const rubric=batch.subject_code==='english'?englishRubric(req.body?.rubric,references):
      normalizeTimedRubric(req.body?.rubric,referenceDocuments(references));
    if(batch.subject_code!=='english'&&rubricBlockers(rubric).length)fail('评分标准尚未通过逐题覆盖和分值校验',422);
    const client=await db.connect(),args=[req.params.id,claimLease(req)];
    let saved;
    try{
      await client.query('BEGIN');
      const active=await client.query(`SELECT id FROM timed_homework_grouping_jobs
        WHERE batch_id=$1 AND status='processing' AND claim_lease_id=$2::uuid FOR UPDATE`,args);
      if(!active.rowCount){
        const work=await client.query(`SELECT j.id FROM timed_homework_jobs j
          JOIN timed_homework_groups g ON g.id=j.group_id WHERE g.batch_id=$1
          AND j.status='processing' AND j.claim_lease_id=$2::uuid FOR UPDATE OF j`,args);
        if(!work.rowCount)fail('当前任务已结束或已重新领取',409);
      }
      const result=await client.query(`UPDATE timed_homework_batches SET canonical_rubric=COALESCE(canonical_rubric,$2::jsonb)
        WHERE id=$1 RETURNING canonical_rubric`,[req.params.id,JSON.stringify(rubric)]);
      if(!result.rowCount)fail('批次不存在',404);
      saved=result.rows[0].canonical_rubric;
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    finally{await client.release();}
    res.json({rubric:saved});
  }));
  app.post('/api/v1/timed-homework/jobs/:id/heartbeat',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('任务不存在',404);
    const rows=await query("UPDATE timed_homework_jobs SET claimed_at=now() WHERE id=$1 AND status='processing' AND claim_lease_id IS NOT DISTINCT FROM $2::uuid RETURNING id",[req.params.id,claimLease(req)]);
    if(!rows.length)fail('任务状态无效',409);
    res.json({ok:true});
  }));
  app.post('/api/v1/timed-homework/jobs/:id/result',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('任务不存在',404);
    const report=req.body?.report;
    if(!report||!Array.isArray(report.pages)||!Array.isArray(report.confirmedErrors)||!Array.isArray(report.pendingItems)||!report.identity)
      fail('识别结果结构无效');
    const job=(await query('SELECT group_id,status FROM timed_homework_jobs WHERE id=$1 AND claim_lease_id IS NOT DISTINCT FROM $2::uuid',[req.params.id,claimLease(req)]))[0];
    if(job?.status==='done')return res.json({ok:true,alreadyDone:true});
    if(!job||job.status!=='processing')fail('任务状态无效',409);
    const newScoring=Array.isArray(report.questionScores);
    let viewBatch,scoreRows=[],scoringSubject='chinese';
    if(newScoring){
      const batchRow=(await query('SELECT g.batch_id,b.canonical_rubric,b.subject_code,g.group_no,b.manifest,b.essay_submission FROM timed_homework_groups g JOIN timed_homework_batches b ON b.id=g.batch_id WHERE g.id=$1',[job.group_id]))[0];
      if(batchRow.manifest?.some(p=>p.pageMode==='whole-v1'))viewBatch=batchRow;
      scoringSubject=batchRow.subject_code||'chinese';
      if(!['chinese','english'].includes(scoringSubject))fail('此科目已暂停',410);
      const references=await query('SELECT id FROM timed_homework_references WHERE batch_id=$1 AND NOT essay_only',[batchRow.batch_id]);
      if(scoringSubject==='chinese'){
        for(const row of report.questionScores){
          const state=unreadableState(row,report);
          if(!state)continue;
          if(state==='reread'&&confirmUnreadable(row,row.unreadableCheck)){
            row.awardedScore=0;row.needsReview=false;
          }else row.answerNeedsReview=true;
        }
      }
      let omitted=null;
      const declaration=essayMode(batchRow.essay_submission,scoringSubject);
      if(scoringSubject==='chinese')report.essaySubmission=declaration;
      if(scoringSubject==='chinese'&&viewBatch&&references.length&&report.blankLayout?.complete===true){
        const blank=(await query('SELECT id,sha256,page_count FROM timed_homework_blank_papers WHERE batch_id=$1',[batchRow.batch_id]))[0];
        const files=batchRow.manifest.filter(p=>p.groupNo===batchRow.group_no);
        if(blank&&files.every(p=>p.pageMode==='whole-v1'))
          omitted=declaration==='auto'?omittedEssay(report,report.questionScores,{sha256:blank.sha256,pageCount:blank.page_count},
            batchRow.canonical_rubric,files.length):declaredOmission(declaration,report,
              {sha256:blank.sha256,pageCount:blank.page_count},batchRow.canonical_rubric,files.length);
      }
      const normalized=scoringSubject==='english'?
        normalizeEnglishReport(report,batchRow.canonical_rubric,batchRow.manifest,batchRow.group_no):
        normalizeTimedScores(report.pages,report.questionScores,{hasReference:references.length>0,omitted,
        completePaper:scoringSubject==='chinese'&&!!viewBatch&&
          report.templateAlignment?.pageMode==='whole-v1'&&report.templateAlignment.templatePages===report.pages.length&&
          new Set(report.pages.map(page=>page.printedPage)).size===report.pages.length&&
          report.pages.every(p=>Number.isInteger(p.printedPage)&&p.printedPage>=1&&p.printedPage<=report.pages.length)&&
          !report.missingPrintedPages?.length&&
          !report.missingSequenceNumbers?.length&&!report.unresolvedDuplicatePages?.length&&
          report.pages.length===batchRow.manifest.filter(p=>p.groupNo===batchRow.group_no).length&&
          report.pages.every(p=>!p.missing&&(!p.unreadable||declaration==='none'&&!!omitted))&&
          !report.crossPageContinuations?.some(c=>c.sequenceNo===report.pages.at(-1)?.sequenceNo)});
      const rawScores=report.questionScores;
      scoreRows=normalized.items;report.questionScores=scoreRows;
      if(scoringSubject==='chinese'&&batchRow.canonical_rubric){
        const missing=pairedMissingReview(report,scoreRows)??scoreMissingPrintedPages(scoreRows,batchRow.canonical_rubric,report.paperTitle,
          report.pages,report.missingPrintedPages);
        const pageIssue=issue=>missing.complete&&missing.rows.length&&
          /(?:未拍摄|未上传|未提供照片|缺页|少页|未在作业照片中出现|照片未展示对应作答页面|未完整出现在作业照片中)/.test(issue);
        const reconciled=reconcileTimedScoresWithRubric(scoreRows,batchRow.canonical_rubric,report.paperTitle);
        normalized.issues.push(...reconciled.issues);
        scoreRows.push(...missing.rows);
        normalized.issues.push(...missing.issues);
        const weighted=applyTimedRubricWeights(scoreRows,batchRow.canonical_rubric,report.paperTitle);
        normalized.issues.push(...weighted.issues);
        if(scoreRows.some(r=>r.isComposition&&r.maxScore>0&&!/^(未填写|未作答|无作答|未提供照片)$/.test(r.studentAnswer))){
          const policy=essayPolicy(await essayFile(batchRow.batch_id),await classGrade());
          report.essayPolicy=policy;
          applyEssayPolicy(scoreRows,policy);
        }
        if((report.missingPrintedPages||[]).length)report.missingPageScoring={printedPages:report.missingPrintedPages,
          questionNumbers:missing.rows.map(row=>row.questionNumber),complete:missing.complete};
        report.rubricWarnings=[...new Set(batchRow.canonical_rubric.issues||[])];
        report.rubricReviewNotes=[...new Set((batchRow.canonical_rubric.documents||[])
          .flatMap(document=>(document.unresolved||[]).map(issue=>document.sourceFile+'：'+issue)))];
        normalized.issues.push(...scoreRows.filter(timedCorrectionScoreConflict).map(row=>
          `题 ${row.questionNumber} 的评分依据认可当前作答，却仍扣分；请核对分值或缺失的作答，不在已认可文字上画红叉`));
        checkEssaySubmission(scoreRows,declaration);
        const actualTotal=scoreRows.every(row=>row.maxScore!==null)?
          Math.round(scoreRows.reduce((sum,row)=>sum+row.maxScore,0)*100)/100:null;
        if(actualTotal>70&&!scoreRows.some(r=>r.isComposition&&r.maxScore>0))
          normalized.issues.push('未识别到作文题，其他题合计超过 70 分，请核对试卷');
        const documents=batchRow.canonical_rubric.documents||[];
        const modernRubric=documents.some(document=>document.questions?.some(question=>question.category));
        const expectedTotal=documents.length===1&&documents[0].questions?.every(question=>question.maxScore!==null)?
          documents[0].normalization?.fullScore??Math.round(documents[0].questions.reduce((sum,question)=>sum+question.maxScore,0)*100)/100:null;
        const totalMismatch=expectedTotal!==null&&actualTotal!==null&&actualTotal!==expectedTotal;
        if(!totalMismatch&&actualTotal===100&&scoreRows.every(row=>row.maxScore!==null)){
          const ignored=normalized.issues.filter(issue=>issue==='模型返回了无法对应作业题目的评分项，已忽略');
          if(ignored.length){
            report.scoringWarnings=[...new Set([...(report.scoringWarnings||[]),...ignored])];
            normalized.issues=normalized.issues.filter(issue=>!ignored.includes(issue));
          }
        }
        if(totalMismatch)normalized.issues.push(`逐题满分合计 ${actualTotal} 分，与评分标准 ${expectedTotal} 分不一致，不能计算总分`);
        if(modernRubric&&documents.length===1&&!documents[0].normalization)
          normalized.issues.push('评分标准未通过作文 30 分及其他题目 70 分的换算校验');
        if(modernRubric&&actualTotal!==null&&actualTotal!==100&&!weighted.applied)
          normalized.issues.push('评分标准尚未形成可信的 100 分换算版，不能发布最终总分');
        const explicit70=documents.length===1&&documents[0].normalization?.method==='explicit_70'&&
          actualTotal===70&&!scoreRows.some(r=>r.isComposition)&&!report.missingPrintedPages?.length;
        normalized.summary.fullScore=totalMismatch||modernRubric&&(!explicit70&&actualTotal!==100||
          documents.length!==1||!documents[0].normalization)?null:actualTotal;
        normalized.summary.provisionalScore=!totalMismatch&&scoreRows.length&&scoreRows.every(row=>row.awardedScore!==null)?
          Math.round(scoreRows.reduce((sum,row)=>sum+row.awardedScore,0)*100)/100:null;
        normalized.summary.needsReview=!scoreRows.length||normalized.summary.fullScore===null||!!normalized.issues.length||scoreRows.some(row=>row.needsReview||row.awardedScore===null);
        normalized.summary.awardedScore=normalized.summary.needsReview?null:normalized.summary.provisionalScore;
        const semanticIssue=issue=>/跑题|不符合题意|字迹|字形|拼音|部分字.*无法.*确认/.test(issue)&&
          scoreRows.every(row=>row.maxScore===0||row.awardedScore!==null&&!row.needsReview);
        report.scoringWarnings=[...new Set([...(report.scoringWarnings||[]),...(report.scoringIssues||[])
          .filter(issue=>!pageIssue(issue)&&!semanticIssue(issue)&&
            !resolvedTimedRubricScoreIssue(issue,{weighted:weighted.applied,fullScore:actualTotal}))])];
        report.scoringIssues=[...new Set(normalized.issues)];
      }
      if(scoringSubject==='chinese'){
        const version=identifyScores(scoreRows,batchRow.canonical_rubric);
        if(version)report.questionSetVersion=version;
        const standards=batchRow.canonical_rubric?.documents?.flatMap(doc=>doc.questions)||[];
        for(const row of scoreRows){
          const same=v=>v?.sequenceNo===row.sequenceNo&&v.questionIndex===row.questionIndex;
          const source=rawScores.find(same);
          if(row.awardedScore===null){
            const reason=row.scoreDiagnostic?.reason||(!Number.isFinite(source?.awardedScore)?'no_award':
              normalized.issues.some(v=>v.includes('题 '+row.questionNumber+' 的评分作答与原题不对应'))?'answer_mismatch':'rejected');
            row.finalGap={reason,stage:'result_save'};
          }
          if(row.isComposition)row.essayEvidence=essaySignals(report,row);
          const zones=report.templateAlignment?.pages?.[row.sequenceNo-1]?.answerZones;
          const id=timedQuestionKey(row.questionNumber);
          if(!zones?.[id]?.some(a=>a.slot))continue;
          const candidates=standards.filter(q=>timedQuestionKey(q?.number)===id);
          if(candidates.length===1&&candidates[0].maxScore===row.maxScore)
            row.slotRule=String(candidates[0].criteria||'').slice(0,600);
        }
      }
      const marks=Array.isArray(report.answerMarks)?report.answerMarks:[];
      for(const row of scoreRows){
        const corrections=marks.filter(mark=>mark?.sequenceNo===row.sequenceNo&&mark?.questionIndex===row.questionIndex&&
          (mark.questionId==null||mark.questionId===row.questionId))
          .map(mark=>normalizeTimedCorrection(mark,row)).filter(Boolean);
        if(corrections.length)row.answerAnchor=corrections;
      }
      if(scoringSubject==='chinese'){
        report.scaleNotices=paperSwaps(report,batchRow.canonical_rubric);
      }
      report.locationGaps=locationGaps(scoreRows,report,batchRow.manifest,batchRow.group_no);
      const unmarked=scoreRows.filter(row=>canMarkTimedCorrection(row)&&!row.answerAnchor);
      report.outputIssues=scoreRows.filter(row=>row.maxScore>0&&row.awardedScore!==null&&
        row.awardedScore<row.maxScore&&!row.openResponse&&!exemptEssay(row)&&!String(row.referenceAnswer||'').trim()).map(row=>
        `题 ${row.questionNumber} 缺少可用于旁批的正确答案`);
      if(scoringSubject==='english')report.outputIssues=englishIssues(scoreRows);
      // Recognition precedes rubric scoring. Keep its observations for audit, but only
      // unresolved scored rows may block the finished grading result.
      report.recognitionPendingItems=report.pendingItems;
      report.pendingItems=scoreRows.filter(row=>row.needsReview||row.awardedScore===null).map(row=>({
        sequenceNo:row.sequenceNo,questionNumber:row.questionNumber,
        reason:row.finalGap?({missing_candidate:'未收到对应评分项',missing_max:'评分分值未确定',duplicate:'收到多条评分项',
          number_mismatch:'题号与评分项不一致',invalid_award:'得分超出有效范围',answer_mismatch:'评分引用的作答与识别不一致',
          rejected:'候选得分未通过最终校验',no_award:'评分未返回有效得分'}[row.finalGap.reason]||'待核实得分'):row.policyReview?row.policyReview:row.isComposition&&row.maxScore!==0&&
          explicitEssayAbsence(row.studentAnswer)?'请核对作文是否另页提交或缺页':
          row.isComposition&&row.maxScore!==0&&row.marginalNotes.length<2?
          '作文旁批不足两处可信原文反馈':row.awardedScore===null?'逐题得分尚未确定':'逐题评分或答案定位需要核对'
      }));
      report.scoringIssues=[...new Set([...(report.scoringIssues||[]),...normalized.issues])];
      report.scoring=normalized.summary;
      const unresolvedVisual=unresolvedTimedVisualRows(report,scoreRows);
      if(unresolvedVisual.length){
        report.scoringIssues.push(...unresolvedVisual.map(row=>
          `题 ${row.questionNumber} 的画线或圈画与印刷内容尚未区分，需核对原图`));
        report.pendingItems.push(...unresolvedVisual.map(row=>({sequenceNo:row.sequenceNo,
          questionNumber:row.questionNumber,reason:'画线或圈画与印刷内容尚未区分'})));
        report.scoring={...report.scoring,awardedScore:null,needsReview:true};
      }
      console.warn('限时作业结果校验诊断 '+JSON.stringify({jobId:req.params.id,groupId:job.group_id,
        proposedMarkCount:marks.length,acceptedMarkCount:scoreRows.reduce((sum,row)=>
          sum+(Array.isArray(row.answerAnchor)?row.answerAnchor.length:0),0),
        missingMarkQuestions:unmarked.map(row=>({sequenceNo:row.sequenceNo,questionIndex:row.questionIndex})),
        compositionNotes:scoreRows.filter(row=>row.isComposition&&row.maxScore!==0).map(row=>({
          sequenceNo:row.sequenceNo,questionIndex:row.questionIndex,acceptedCount:row.marginalNotes.length})),
        recognitionPendingCount:report.recognitionPendingItems.length,
        unresolvedPendingCount:report.pendingItems.length,structuralIssueCount:normalized.issues.length,
        fullScore:report.scoring.fullScore,needsReview:report.scoring.needsReview}));
      if(!references.length&&!scoreRows.some(row=>row.awardedScore!==null))
        fail('Agent 未生成任何可用逐题得分，请重新处理',422);
    }else{
      const gradeLevel=await classGrade(),rubric=timedCompositionRubric(gradeLevel);
      const suggestedComposition=normalizeCompositionScore(report.scoring?.compositionScore,rubric);
      report.scoring={compositionScore:suggestedComposition,suggestedScore:null,visibleTotal:null,
        missingBasis:rubric?(suggestedComposition?'仅作文参考分，须教师逐项核对':'作文内容或评分依据不足，待教师评分'):
          '待配置评分标准／待教师评分'};
    }
    const workerMeta=req.body?.workerMeta||{};
    const hash=value=>/^[a-f0-9]{64}$/.test(value||'')?value:null;
    const agentId=/^[a-z][a-z0-9_]{1,63}$/.test(workerMeta.agentId||'')?workerMeta.agentId:null;
    const workerVersion=String(workerMeta.workerVersion||'').slice(0,80)||null;
    const filled=observedNumber(report.identity.filledStudentNumber);
    const handwritten=observedNumber(report.identity.handwrittenStudentNumber);
    const recognized=filled||handwritten;
    const identitySource=filled&&!handwritten?'filled_number':handwritten&&!filled&&
      report.identity.numberSource==='handwritten'?'handwritten_number':null;
    let suggestion=null;
    if(scoringSubject==='chinese'&&identitySource&&!report.identity.conflict&&/^[0-9]{1,40}$/.test(recognized)){
        const students=(await rosterDb.query(`SELECT u.id,u.student_number,u.display_name FROM organization_users u
          WHERE u.class_id=$1 AND u.role='student' AND u.student_number=$2::numeric`,[rosterClassId,recognized])).rows;
        if(students.length===1)suggestion={studentId:students[0].id,number:students[0].student_number,
          name:students[0].display_name,reason:(identitySource==='filled_number'?'填涂':'手写')+'学号与本班名册唯一匹配'};
    }
    const markedStarted=process.hrtime.bigint();
    if(newScoring&&scoringSubject==='chinese')report.scoring.provisionalScore=calculatedTotal(scoreRows,report.scoring.fullScore);
    let imageReady=newScoring&&scoreRows.length>0&&
      scoreRows.filter(row=>row.sequenceNo>0).every(row=>row.maxScore===0||
        row.awardedScore!==null&&row.maxScore!==null)&&
      report.pages.every(page=>!timedPageNeedsReview(page));
    if(imageReady||viewBatch){
      try{
        const photos=await query('SELECT image_file,sequence_no FROM timed_homework_photos WHERE group_id=$1 ORDER BY sequence_no',[job.group_id]);
        if(!photos.length||photos.length!==report.pages.length)throw new Error('page_count_mismatch');
        for(const photo of photos){
          if(!withinImageDir(photo.image_file,imageDir))throw new Error('photo_path_invalid');
          const pageScores=scoreRows.filter(row=>row.sequenceNo===photo.sequence_no&&!exemptEssay(row)).map(row=>({
            question_number:row.questionNumber,student_answer:row.studentAnswer,slot_rule:row.slotRule,
            reference_answer:row.referenceAnswer,score_basis:row.basis,max_score:row.maxScore,
            awarded_score:row.awardedScore,needs_review:row.needsReview,is_composition:row.isComposition,
            answer_anchor:row.answerAnchor||null,answer_region:row.answerRegion,open_response:row.openResponse===true}));
          const rects=viewBatch&&pageRegions(viewBatch.manifest,{...photo,group_no:viewBatch.group_no});
          const totalScore=photo.sequence_no===1?report.scoring?.provisionalScore:null;
          if(rects)await saveMarkedColumns(photo.image_file,rects,pageScores,
            {totalScore,zones:report.templateAlignment?.pages?.[photo.sequence_no-1]?.answerZones});
          else if(imageReady)await renderTimedMarkedImage(await fs.readFile(photo.image_file),pageScores,
            {totalScore});
        }
      }catch(error){imageReady=false;console.warn('限时作业自动审定图片门禁失败 '+JSON.stringify({
        jobId:req.params.id,groupId:job.group_id,reason:['page_count_mismatch','photo_path_invalid'].includes(error.message)?error.message:
          error.code==='ENOENT'?'photo_missing':'render_failed'}));}
    }
    report.paperAnalysis=newScoring&&scoringSubject==='chinese'?
      buildTimedPaperAnalysis(scoreRows,report.pendingItems):null;
    const markedDurationMs=Math.round(Number(process.hrtime.bigint()-markedStarted)/1e6);
    const client=await db.connect();
    const resultStarted=process.hrtime.bigint();
    let completedBatchId=null,saveDurationMs;
    try{
      await client.query('BEGIN');
      const live=await checkTimedClaim(client,req.params.id,claimLease(req));
      if(live.status==='done'){await client.query('COMMIT');return res.json({ok:true,alreadyDone:true});}
      if(live.status!=='processing'||live.group_id!==job.group_id)fail('任务已变化',409);
      const batch=(await client.query('SELECT batch_id FROM timed_homework_groups WHERE id=$1',[job.group_id])).rows[0];
      completedBatchId=batch.batch_id;
      await client.query('SELECT id FROM timed_homework_batches WHERE id=$1 FOR UPDATE',[batch.batch_id]);
      const duplicates=suggestion?(await client.query(`SELECT id,analysis,identity_decision,student_id,status FROM timed_homework_groups
        WHERE batch_id=$1 AND id<>$2 AND (analysis->'identity'->>'filledStudentNumber'=$3
          OR analysis->'identity'->>'handwrittenStudentNumber'=$3 OR student_id=$4)
        FOR UPDATE`,[batch.batch_id,job.group_id,recognized,suggestion.studentId])).rows:[];
      if(duplicates.length){
        suggestion=null;report.identity.reason='本批有其他作业识别到同一学号，无法唯一关联学生';
        report.identity.conflict=true;
        for(const duplicate of duplicates){
          if(!['filled_number','handwritten_number'].includes(duplicate.identity_decision?.source))continue;
          const previous=duplicate.analysis;
          previous.identity.autoSuggestion=null;
          previous.identity.conflict=true;
          previous.identity.reason='本批有其他作业识别到同一学号，自动身份已撤销';
          await client.query(`UPDATE timed_homework_groups SET student_id=NULL,identity_decision=NULL,
            analysis=$2,status='ready',reviewed_at=NULL,review_source=NULL WHERE id=$1`,[duplicate.id,JSON.stringify(previous)]);
        }
      }
      report.identity.autoSuggestion=suggestion;
      const missingPages=((report.missingPrintedPages||[]).length>0&&!report.missingPageScoring?.complete)||
        report.pages.some(timedPageNeedsReview);
      report.verification={status:!newScoring||report.scoring?.needsReview||report.outputIssues?.length||
        report.pendingItems.length||missingPages||!imageReady?'output_incomplete':'ready_for_teacher',
        source:'system',at:new Date().toISOString()};
      if(report.locationGaps?.length){
        report.verification.beforeLocation=report.verification.status;
        report.verification.status='output_incomplete';
      }
      const autoDecision=suggestion?{studentId:suggestion.studentId,name:suggestion.name,number:suggestion.number,
        source:identitySource,evidence:identitySource==='filled_number'
          ?{filledStudentNumber:filled}:{handwrittenStudentNumber:handwritten},confirmedBy:null,
        confirmedAt:new Date().toISOString(),correctionNote:'',correction:null}:null;
      const paperTitle=String(report.paperTitle||'').replace(/[‐‑‒–—−]/g,'-')
        .replace(/\s+/g,' ').trim().slice(0,160)||null;
      await client.query(`UPDATE timed_homework_groups SET analysis=$2,status='ready',error_message=NULL,
        student_id=$3,identity_decision=$4,reviewed_at=NULL,review_source=NULL,score_basis=NULL,
        final_score=$5,edited_result=NULL,paper_title=$6,paper_analysis=$7::jsonb WHERE id=$1`,
        [job.group_id,JSON.stringify(report),suggestion?.studentId||null,autoDecision?JSON.stringify(autoDecision):null,
          newScoring?report.scoring.awardedScore:null,paperTitle,
          report.paperAnalysis?JSON.stringify(report.paperAnalysis):null]);
      if(newScoring){
        await client.query('DELETE FROM timed_homework_question_scores WHERE group_id=$1',[job.group_id]);
        for(const row of scoreRows)await client.query(`INSERT INTO timed_homework_question_scores
          (id,group_id,sequence_no,question_index,question_number,student_answer,reference_answer,score_basis,
            max_score,awarded_score,is_composition,marginal_notes,needs_review,source_type,answer_anchor)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [uuid(),job.group_id,row.sequenceNo,row.questionIndex,row.questionNumber,row.studentAnswer,
            row.referenceAnswer,row.basis,row.maxScore,row.awardedScore,row.isComposition,
            JSON.stringify(row.marginalNotes),row.needsReview,row.sourceType,row.answerAnchor?JSON.stringify(row.answerAnchor):null]);
      }
      if(newScoring&&scoringSubject==='chinese')await observeExperience(client,report,scoreRows);
      await client.query(`UPDATE timed_homework_jobs SET status='done',completed_at=now(),
        prompt_hash=$2,identity_prompt_hash=$3,rubric_prompt_hash=$4,agent_id=$5,worker_version=$6,
        scoring_prompt_hash=$7 WHERE id=$1`,
        [req.params.id,hash(workerMeta.promptHash),hash(workerMeta.identityPromptHash),
          hash(workerMeta.rubricPromptHash),agentId,workerVersion,hash(workerMeta.scoringPromptHash)]);
      const states=(await client.query("SELECT status FROM timed_homework_groups WHERE batch_id=$1",[batch.batch_id])).rows.map(x=>x.status);
      if(!states.some(x=>x==='queued'||x==='processing'))await client.query(
        'UPDATE timed_homework_batches SET status=$2,updated_at=now() WHERE id=$1',
        [batch.batch_id,states.includes('failed')?'failed':'ready']);
      await client.query('COMMIT');
      saveDurationMs=Math.round(Number(process.hrtime.bigint()-resultStarted)/1e6);
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{await client.release();}
    // The scoring transaction is authoritative. Telemetry is written only
    // afterwards, so an absent gate event signals a crash or logging gap.
    try{
      const batch=(await query('SELECT performance_trace_id FROM timed_homework_batches WHERE id=$1',
        [completedBatchId]))[0];
      if(batch?.performance_trace_id){
        const common={traceId:batch.performance_trace_id,batchId:completedBatchId,
          jobId:req.params.id,groupId:job.group_id};
        await recordTimedPerformanceEvent(db,{id:uuid(),...common,stage:'marked_image',phase:'end',
          status:imageReady?'ok':'incomplete',itemCount:report.pages.length,
          durationMs:markedDurationMs},
        {source:'api'});
        await recordTimedPerformanceEvent(db,{id:uuid(),...common,stage:'result_save',phase:'end',
          status:'ok',durationMs:saveDurationMs},
        {source:'api'});
        const stats=(await query(`SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status IN ('queued','processing','uploading'))::int AS pending,
          count(*) FILTER (WHERE status='failed')::int AS failed,
          count(*) FILTER (WHERE analysis->'verification'->>'status'<>'ready_for_teacher'
            OR analysis->'verification'->>'status' IS NULL)::int AS incomplete
          FROM timed_homework_groups WHERE batch_id=$1`,[completedBatchId]))[0];
        if(stats?.total&&stats.pending===0){
          const complete=stats.failed===0&&stats.incomplete===0;
          await recordTimedPerformanceEvent(db,{id:uuid(),...common,stage:'completeness_gate',
            phase:'instant',status:complete?'ok':'incomplete',itemCount:stats.total,
            errorCode:complete?null:'other'}, {source:'api'});
        }
      }
    }catch(error){console.error('限时作业完整性性能事件记录失败：'+error.message);}
    res.json({ok:true});
  }));
  app.post('/api/v1/timed-homework/jobs/:id/fail',wrap(async(req,res)=>{
    if(!validId(req.params.id))fail('任务不存在',404);
    const reason=String(req.body?.error||'处理失败').slice(0,300);
    res.json(await failTimedJob(db,req.params.id,claimLease(req),reason,false));
  }));
  const analysisRevision=g=>crypto.createHash('sha256').update(JSON.stringify([g.paper_analysis,
    g.final_score,(g.edited_result||g.analysis)?.questionScores])).digest('hex');
  async function editableGroup(req){
    if(req.isWorker||!req.teacherId||req.homeworkSubject==='english')fail('需要语文教师身份',403);
    const g=await groupOwner(req,req.params.id);
    if(!g.analysis||!['ready','reviewed'].includes(g.status))fail('请等待批改完成',409);
    return g;
  }
  app.get('/api/v1/timed-homework/groups/:id/paper-analysis',wrap(async(req,res)=>{
    const g=await editableGroup(req);
    res.json({paperAnalysis:currentPaperAnalysis(g,'chinese'),revision:analysisRevision(g)});
  }));
  app.patch('/api/v1/timed-homework/groups/:id/paper-analysis',wrap(async(req,res)=>{
    const g=await editableGroup(req);
    const text=typeof req.body?.text==='string'?req.body.text.trim():'';
    if(!text||[...text].length>100||text.includes('\0'))fail('试卷分析请填写 1 至 100 字',422);
    if(analysisRevision(g)!==req.body.revision)fail('分析或评分已有变化，请重新打开核对',409);
    const paperAnalysis={...currentPaperAnalysis(g,'chinese'),version:2,text,source:'teacher',
      updatedAt:new Date().toISOString()};
    const updated=await query(`UPDATE timed_homework_groups SET paper_analysis=$2::jsonb
      WHERE id=$1 AND status IN ('ready','reviewed') AND paper_analysis IS NOT DISTINCT FROM $3::jsonb
      AND COALESCE(edited_result,analysis)->'questionScores' IS NOT DISTINCT FROM $4::jsonb
      AND final_score IS NOT DISTINCT FROM $5::numeric RETURNING id`,
      [g.id,JSON.stringify(paperAnalysis),g.paper_analysis,(g.edited_result||g.analysis).questionScores?
        JSON.stringify((g.edited_result||g.analysis).questionScores):null,g.final_score]);
    if(!updated.length)fail('分析或评分已有变化，请重新打开核对',409);
    res.json({paperAnalysis});
  }));
  app.patch('/api/v1/timed-homework/groups/:id/placement',wrap(async(req,res)=>{
    if(req.isWorker||!req.teacherId)fail('需要教师身份',403);
    const {sequenceNo,questionIndex,questionNumber,photoId,x,y,panel,revision=null,reset=false}=req.body||{};
    if(!Number.isInteger(sequenceNo)||sequenceNo<1||!Number.isInteger(questionIndex)||questionIndex<0||
      typeof questionNumber!=='string'||typeof reset!=='boolean'||revision!==null&&!validId(revision)||
      !validId(photoId)||!reset&&![x,y].every(v=>Number.isFinite(v)&&v>=0&&v<=1))fail('定位参数无效');
    const group=await groupOwner(req,req.params.id);
    if(!group.analysis||!['ready','reviewed'].includes(group.status))fail('请等待批改完成后定位',409);
    const key=placementKey(sequenceNo,questionIndex);
    const current=group.analysis.viewerPlacements?.[key];
    if((current?.revision??null)!==revision)fail('该题定位已变更，请刷新后重试',409);
    const photo=(await query(`SELECT p.sequence_no,p.group_no,b.manifest,s.question_number,
      s.max_score,s.awarded_score,b.canonical_rubric FROM timed_homework_photos p
      JOIN timed_homework_batches b ON b.id=p.batch_id
      JOIN timed_homework_question_scores s ON s.group_id=p.group_id
      WHERE p.group_id=$1 AND p.id=$2 AND s.sequence_no=$3 AND s.question_index=$4`,
      [group.id,photoId,sequenceNo,questionIndex]))[0];
    if(!photo||photo.question_number!==questionNumber||!scoreStatus(photo))fail('题目或目标照片已变化，请刷新核对',409);
    let placement=null;
    if(!reset){
      const rects=pageRegions(photo.manifest,photo);
      const zones=group.analysis.templateAlignment?.pages?.[photo.sequence_no-1]?.answerZones;
      const cuts=rects&&answerRects(rects,zones);
      const w=.04,h=.035,anchor={x:Math.min(1-w,Math.max(0,x-w/2)),y:Math.min(1-h,Math.max(0,y-h/2)),w,h};
      if(panel!=null){
        if(!Number.isInteger(panel)||!cuts?.[panel])fail('目标页无效');
        anchor.panel=panel;
      }
      const owner=cuts?ownerColumn(cuts,anchor):0;
      if(owner<0||panel!=null&&owner!==panel)fail('请在页面作答区域内选择位置');
      placement={questionNumber,target:photo.sequence_no,anchor,revision:uuid()};
    }
    // Recompute only the location-dependent gate, never release an unrelated scoring gap.
    const report=group.edited_result||group.analysis;
    if(report.verification?.beforeLocation){
      const field=group.edited_result?'edited_result':'analysis';
      const placements={...group.analysis.viewerPlacements,[key]:placement};
      const pending=pendingLocations({...group,analysis:{...group.analysis,viewerPlacements:placements}});
      const verification={...report.verification,status:pending.length?'output_incomplete':report.verification.beforeLocation};
      const changes={...group.analysis,viewerPlacements:placements};
      if(!placement)delete placements[key];
      if(field==='analysis')changes.verification=verification;
      const saved=await query(`UPDATE timed_homework_groups SET analysis=$2,
          edited_result=$3 WHERE id=$1 AND analysis=$4 AND edited_result IS NOT DISTINCT FROM $5::jsonb
          AND status=$6 AND (analysis->'viewerPlacements'->$7::text->>'revision') IS NOT DISTINCT FROM $8::text RETURNING id,edit_version`,
        [group.id,changes,group.edited_result?{...group.edited_result,verification}:null,group.analysis,group.edited_result,
          group.status,key,revision]);
      if(!saved.length)fail('作业或定位已变化，请刷新后重试',409);
      return res.json({ok:true,placement,editVersion:saved[0].edit_version});
    }
    // Compare only this question's revision. Concurrent grading edits and
    // other questions' locations survive the JSON update.
    const updated=await query(`UPDATE timed_homework_groups SET analysis=jsonb_set(analysis,'{viewerPlacements}',
      (COALESCE(analysis->'viewerPlacements','{}'::jsonb) - $2::text) ||
      CASE WHEN $3::jsonb IS NULL THEN '{}'::jsonb ELSE jsonb_build_object($2::text,$3::jsonb) END)
      WHERE id=$1 AND status IN ('ready','reviewed') AND analysis IS NOT NULL AND
      (analysis->'viewerPlacements'->$2::text->>'revision') IS NOT DISTINCT FROM $4::text RETURNING id,edit_version`,
      [group.id,key,placement?JSON.stringify(placement):null,revision]);
    if(!updated.length)fail('定位已变化，请刷新后重试',409);
    res.json({ok:true,placement,editVersion:updated[0].edit_version});
  }));
  app.patch('/api/v1/timed-homework/groups/:id/identity',wrap(async(req,res)=>{
    const group=await groupOwner(req,req.params.id),studentId=req.body?.studentId;
    checkEdit(group,req.body);
    if(!validId(studentId))fail('请选择名册中的学生');
    const student=(await rosterDb.query(`SELECT id,display_name,student_number FROM organization_users
      WHERE id=$1 AND organization_id=$2 AND class_id=$3 AND role='student'`,
      [studentId,req.organizationId,rosterClassId])).rows[0];
    if(!student)fail('学生不在本班名册中',403);
    const suggestion=group.analysis?.identity?.autoSuggestion;
    const decision={studentId:student.id,name:student.display_name,number:student.student_number,
      source:'teacher',
      evidence:group.analysis?.identity||null,confirmedBy:req.teacherId,confirmedAt:new Date().toISOString(),
      correctionNote:String(req.body?.note||'').trim().slice(0,500),
      correction:suggestion?{suggestedStudentId:suggestion.studentId,accepted:suggestion.studentId===student.id}:null};
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      await client.query('SELECT id FROM timed_homework_batches WHERE id=$1 FOR UPDATE',[group.batch_id]);
      const duplicate=(await client.query('SELECT id FROM timed_homework_groups WHERE batch_id=$1 AND id<>$2 AND student_id=$3 LIMIT 1',
        [group.batch_id,group.id,student.id])).rows[0];
      if(duplicate)fail('本批已有另一份作业关联该学生，请先解除重复关联',409);
      await writeEdited(client,group,`UPDATE timed_homework_groups SET student_id=$2,identity_decision=$3,
        reviewed_at=NULL,review_source=NULL,status=CASE WHEN status='reviewed' THEN 'ready' ELSE status END WHERE id=$1`,
        [group.id,student.id,JSON.stringify(decision)]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    res.json({identityDecision:decision});
  }));
  app.patch('/api/v1/timed-homework/groups/:id/total-score',wrap(async(req,res)=>{
    const group=await groupOwner(req,req.params.id);
    checkEdit(group,req.body);
    if(!group.analysis)fail('识别结果尚未返回',409);
    const batch=(await query('SELECT subject_code FROM timed_homework_batches WHERE id=$1',[group.batch_id]))[0];
    if(group.analysis.manualAudit?.tasks?.length&&!auditApplied(group))fail('请先完成本份逐题审核，总分会随审定同步更新',409);
    if(batch?.subject_code==='english')fail('英语总分由逐题得分合计，请修改逐题得分',409);
    const raw=req.body?.score;
    if(raw===''||raw===null||raw===undefined)fail('请输入有效总分');
    const score=Number(raw);
    const fullScore=Number(group.analysis.scoring?.fullScore);
    const noEssay=group.analysis.questionScores?.length&&group.analysis.questionScores.every(r=>r.isComposition===false&&r.maxScore!=null);
    const maximum=Math.min(noEssay?70:100,fullScore>0?fullScore:100);
    if(!/^\d+(?:\.\d{1,2})?$/.test(String(raw))||!Number.isFinite(score)||score<0||score>maximum)
      fail(`总分须为 0 至 ${maximum} 之间、最多两位小数`);
    const edited=structuredClone(group.edited_result||group.analysis);
    edited.totalScoreOverride={score,source:'teacher',savedAt:new Date().toISOString()};
    edited.paperAnalysis=null;
    const editVersion=await writeEdited(db,group,`UPDATE timed_homework_groups SET final_score=$2,edited_result=$3,reviewed_at=NULL,review_source=NULL,
      paper_analysis=CASE WHEN paper_analysis->>'source'='teacher' THEN paper_analysis END,status=CASE WHEN status='reviewed' THEN 'ready' ELSE status END
      WHERE id=$1`,[group.id,score,JSON.stringify(edited)]);
    res.json({ok:true,score,editVersion});
  }));
  app.post('/api/v1/timed-homework/batches/:id/manual-review',wrap(async(req,res)=>{
    if(req.isWorker)fail('只允许教师进行人工审核',403);
    const batch=await owner(req,req.params.id);
    res.json(await submitManual({db,batch,body:req.body||{},teacherId:req.teacherId,
      save:(group,submitted)=>saveQuestionReview(group,submitted,group.score_basis,true)}));
  }));
  async function saveQuestionReview(group,submitted,scoreBasis,manual=false){
    const edited=structuredClone(group.edited_result||group.analysis);
    edited.confirmedErrors=Array.isArray(edited.confirmedErrors)?edited.confirmedErrors:[];
    edited.pendingItems=Array.isArray(edited.pendingItems)?edited.pendingItems:[];
    edited.pages=Array.isArray(edited.pages)?edited.pages:[];

    if(manual)edited.manualAudit={...group.analysis.manualAudit,appliedAt:new Date().toISOString()};
    const english=group.analysis.englishVersion===englishVersion;
    const submittedRows=submitted.questionScores;
    // A verified structural repair may split one OCR row into several scored items.
    // Later teacher saves must validate against that persisted revision, not the raw OCR shape.
    const original=Array.isArray(group.edited_result?.questionScores)?
      group.edited_result.questionScores:group.analysis.questionScores;
    if(!Array.isArray(submittedRows)||submittedRows.length!==original.length)fail('逐题评分数量与作业题目不一致');
    const rows=submittedRows.map((item,index)=>{
      if(!item||typeof item!=='object')fail('逐题评分格式无效');
      const fixed=original[index];
      if(item.sequenceNo!==fixed.sequenceNo||item.questionIndex!==fixed.questionIndex)
        fail('逐题评分与原作业题目对应关系不一致');
      const points=v=>v===null||typeof v==='string'&&!v.trim()?null:
        ['number','string'].includes(typeof v)&&/^\d+(?:\.\d{1,2})?$/.test(String(v).trim())?Number(v):NaN;
      const max=points(item.maxScore),awarded=points(item.awardedScore);
      if(max!==null&&(!Number.isFinite(max)||max<0||max>1000)||
        awarded!==null&&(!Number.isFinite(awarded)||awarded<0||max===null||awarded>max))
        fail('逐题分值无效');
      const marginalNotes=fixed.isComposition?cleanMarginalNotes(item.marginalNotes):[];
      const offTopicNote=marginalNotes.findIndex(note=>/^不符合题意/.test(note.comment));
      if(offTopicNote>0)marginalNotes.unshift(...marginalNotes.splice(offTopicNote,1));
      const candidate={...fixed,maxScore:max,awardedScore:awarded};
      if(english){
        candidate.studentAnswer=String(item.studentAnswer||'').trim().slice(0,5000);
        if(!fixed.openResponse)candidate.referenceAnswer=String(item.referenceAnswer??fixed.referenceAnswer).trim().slice(0,5000);
        candidate.basis=String(item.basis||'').trim().slice(0,2000);
      }
      if(manual&&item.essayOmitted===true)candidate.essayOmitted=true;
      if(!exemptEssay({...candidate,studentAnswer:item.studentAnswer,marginalNotes}))delete candidate.essayOmitted;
      if(manual&&item.referenceAnswer)candidate.referenceAnswer=item.referenceAnswer;
      const unchangedMarks=JSON.stringify(item.answerAnchor??null)===JSON.stringify(fixed.answerAnchor??null)&&
        (!english||candidate.referenceAnswer===fixed.referenceAnswer&&candidate.studentAnswer===fixed.studentAnswer);
      const proposedMarks=unchangedMarks||item.answerAnchor==null?[]:
        Array.isArray(item.answerAnchor)?item.answerAnchor:[item.answerAnchor];
      if(proposedMarks.length>20)fail('单题红叉数量过多');
      const answerAnchor=[];
      for(const mark of proposedMarks){
        const valid=normalizeTimedCorrection({...mark,confidence:1},candidate);
        if(!valid)fail('错题红叉位置或正确答案无效，请对照原图和评分标准重新标记');
        answerAnchor.push(valid);
      }
      const submittedBasis=String(item.basis??'').trim().slice(0,2000);
      return {...candidate,
        manualPlacement:unchangedMarks?fixed.manualPlacement===true:answerAnchor.length>0,
        answerAnchor:unchangedMarks&&canMarkTimedCorrection(candidate)?fixed.answerAnchor:
        answerAnchor.length?answerAnchor:null,
        studentAnswer:english?candidate.studentAnswer:String(item.studentAnswer||'').slice(0,5000),
        marginalNotes,basis:english?candidate.basis:submittedBasis||String(fixed.basis||'').trim(),
        needsReview:item.needsReview===true||max===null||awarded===null};
    });
    const sum=part=>Math.round(rows.filter(row=>row.isComposition===part).reduce((total,row)=>total+(row.maxScore||0),0)*100)/100;
    if(group.analysis.scoring.sourceType==='model_inference'&&(sum(true)!==30||sum(false)!==70))
      fail('无评分标准时，作文满分须为 30 分，其他题目总计 70 分');
    const fullScore=rows.every(row=>row.maxScore!==null)?Math.round(rows.reduce((n,row)=>n+row.maxScore,0)*100)/100:null;
    const complete=fullScore!==null&&rows.every(row=>!row.needsReview&&row.awardedScore!==null);
    const score=complete?Math.round(rows.reduce((n,row)=>n+row.awardedScore,0)*100)/100:null;
    edited.questionScores=rows;
    if(edited.teacherFindings?.compositionGradeRule==='legacy_10_point_boundary'){
      const essay=rows.find(row=>row.isComposition&&
        row.sequenceNo===edited.teacherFindings.compositionSequenceNo);
      if(essay?.awardedScore!==null&&essay?.awardedScore!==undefined){
        edited.teacherFindings.compositionOffTopicScore=essay.awardedScore;
        edited.teacherFindings.compositionGradeLabel=essay.awardedScore>=10?'优秀':'良好';
      }else{
        edited.teacherFindings.compositionOffTopicScore=null;
        edited.teacherFindings.compositionGradeLabel=null;
      }
    }
    const otherOutputIssues=retainedOutputIssues(edited.outputIssues);
    edited.outputIssues=[...otherOutputIssues,...rows.filter(row=>row.maxScore>0&&
      row.awardedScore!==null&&row.awardedScore<row.maxScore&&
      !row.openResponse&&!exemptEssay(row)&&!String(row.referenceAnswer||'').trim()).map(row=>
      `题 ${row.questionNumber} 缺少可用于旁批的正确答案`)];
    const subject=(await query('SELECT subject_code FROM timed_homework_batches WHERE id=$1',
      [group.batch_id]))[0]?.subject_code;
    validatePaperScale(group,rows,subject);
    if(subject==='chinese'&&rows.length&&!rows.some(r=>r.isComposition&&r.maxScore>0)&&fullScore>70)
      edited.outputIssues.push('无作文题的试卷最多 70 分，请核对原卷和题目分值');
    if(subject==='english')edited.outputIssues=englishIssues(rows);
    edited.paperAnalysis=subject==='english'?null:buildTimedPaperAnalysis(rows);
    const publishableScore=edited.outputIssues.length?null:score;
    const workingScore=subject==='chinese'?calculatedTotal(rows,fullScore):englishTotal(rows,fullScore);
    if(subject==='chinese'&&edited.totalScoreOverride){
      edited.previousTotalOverride=edited.totalScoreOverride;
      delete edited.totalScoreOverride;
    }
    edited.pendingItems=rows.filter(row=>row.needsReview||row.awardedScore===null).map(row=>({
      sequenceNo:row.sequenceNo,questionNumber:row.questionNumber,
      reason:row.awardedScore===null?'逐题得分尚未确定':'教师仍需核对逐题评分或旁批'}));
    edited.scoring={sourceType:group.analysis.scoring.sourceType,fullScore,awardedScore:publishableScore,
      provisionalScore:workingScore,
      needsReview:!complete||edited.outputIssues.length>0};
    edited.verification={status:complete&&!edited.outputIssues.length?'ready_for_teacher':'output_incomplete',
      source:'teacher_review',at:new Date().toISOString()};
    const manifest=(await query('SELECT manifest FROM timed_homework_batches WHERE id=$1',[group.batch_id]))[0]?.manifest;
    if(subject==='chinese'||english)edited.locationGaps=locationGaps(rows,edited,manifest,group.group_no);
    if(edited.locationGaps?.length){
      edited.verification.beforeLocation=edited.verification.status;
      if(pendingLocations({analysis:group.analysis,edited_result:edited}).length)
        edited.verification.status='output_incomplete';
    }
    const viewsFor=sequence_no=>pageRegions(manifest,{group_no:group.group_no,sequence_no});
    const changedMarkPages=english?[...new Set(edited.pages.map(p=>p.sequenceNo))]:[...new Set(rows.filter((row,index)=>
      row.sequenceNo>0&&(viewsFor(row.sequenceNo)?JSON.stringify(row)!==JSON.stringify(original[index]):
        JSON.stringify(row.answerAnchor??null)!==JSON.stringify(original[index].answerAnchor??null)&&row.answerAnchor)).map(row=>row.sequenceNo))];
    if(subject==='chinese'&&viewsFor(1)&&Number(workingPaper(group).total??-1)!==Number(workingScore??-1)&&
      !changedMarkPages.includes(1))changedMarkPages.push(1);
    const placements=group.analysis.viewerPlacements;
    for(const row of rows){
      const moved=placements?.[placementKey(row.sequenceNo,row.questionIndex)];
      if(moved&&changedMarkPages.includes(row.sequenceNo)&&!changedMarkPages.includes(moved.target))
        changedMarkPages.push(moved.target);
    }
    if(changedMarkPages.length){
      const photos=await query(`SELECT sequence_no,image_file FROM timed_homework_photos
        WHERE group_id=$1 AND sequence_no=ANY($2::integer[])`,[group.id,changedMarkPages]);
      if(photos.length!==changedMarkPages.length)fail('红叉对应的原图不存在，请重新核对',409);
      for(const photo of photos){
        if(!withinImageDir(photo.image_file,imageDir))fail('红叉对应的原图路径无效',409);
        const pageScores=rows.filter(row=>!exemptEssay(row)).map(row=>placeRow({page:row.sequenceNo,question_index:row.questionIndex,
          question_number:row.questionNumber,student_answer:row.studentAnswer,slot_rule:row.slotRule,reference_answer:row.referenceAnswer,score_basis:row.basis,
          max_score:row.maxScore,awarded_score:row.awardedScore,is_composition:row.isComposition,
          needs_review:row.needsReview,manualPlacement:row.manualPlacement,answer_anchor:row.answerAnchor,answer_region:row.answerRegion,
          open_response:row.openResponse===true},placements)).filter(row=>row.page===photo.sequence_no);
        try{
          const rects=viewsFor(photo.sequence_no);
          if(rects)await saveMarkedColumns(photo.image_file,rects,pageScores,
            {totalScore:photo.sequence_no===1?workingScore:null,zones:group.analysis.templateAlignment?.pages?.[photo.sequence_no-1]?.answerZones,
              compositionGrade:edited.teacherFindings?.compositionSequenceNo===photo.sequence_no?
              edited.teacherFindings.compositionGradeLabel:null});
          else await renderTimedMarkedImage(await fs.readFile(photo.image_file),pageScores,
          {});}
        catch{fail('红叉批改图生成失败，请核对原图后重试',409);}
      }
    }
    const basis=String(scoreBasis||'').trim().slice(0,3000)||
      (group.analysis.scoring.sourceType==='uploaded_reference'?'教师上传的评分标准':'系统参考判断，作文30分、其他题70分');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      if(manual||group.analysis.manualAudit){
        const same=await client.query(`SELECT id FROM timed_homework_groups WHERE id=$1 AND status=$2
          AND edited_result IS NOT DISTINCT FROM $3::jsonb AND analysis=$4::jsonb
          AND final_score IS NOT DISTINCT FROM $5 FOR UPDATE`,
          [group.id,group.status,group.edited_result?JSON.stringify(group.edited_result):null,JSON.stringify(group.analysis),group.final_score]);
        if(!same.rowCount)fail('作业已被更新，请刷新后核对',409);
      }
      await writeEdited(client,group,`UPDATE timed_homework_groups SET edited_result=$2,score_basis=$3,
        final_score=$4,reviewed_at=NULL,review_source=NULL,status='ready',paper_analysis=CASE WHEN paper_analysis->>'source'='teacher' THEN paper_analysis ELSE $5::jsonb END WHERE id=$1`,
      [group.id,JSON.stringify(edited),basis,publishableScore,
        edited.paperAnalysis?JSON.stringify(edited.paperAnalysis):null]);
      const savedRows=await client.query(`UPDATE timed_homework_question_scores AS s SET
        student_answer=r."studentAnswer",reference_answer=r."referenceAnswer",score_basis=r.basis,
        max_score=r."maxScore",awarded_score=r."awardedScore",marginal_notes=r."marginalNotes",
        needs_review=r."needsReview",answer_anchor=r."answerAnchor"
        FROM jsonb_to_recordset($2::jsonb) AS r("sequenceNo" integer,"questionIndex" integer,
          "studentAnswer" text,"referenceAnswer" text,basis text,"maxScore" numeric,"awardedScore" numeric,
          "marginalNotes" jsonb,"needsReview" boolean,"answerAnchor" jsonb)
        WHERE s.group_id=$1 AND s.sequence_no=r."sequenceNo" AND s.question_index=r."questionIndex"`,
        [group.id,JSON.stringify(rows)]);
      if(savedRows.rowCount!=null&&savedRows.rowCount!==rows.length)editConflict();
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    console.info('限时作业教师核对已保存 '+JSON.stringify({groupId:group.id,questionCount:rows.length,
      pendingCount:edited.pendingItems.length,outputIssueCount:edited.outputIssues?.length||0,
      hasFullScore:fullScore!==null,hasFinalScore:publishableScore!==null,teacherReviewed:false}));
    return {ok:true,score:publishableScore,fullScore,...(subject==='chinese'?{workingScore}:{})};
  }
  app.patch('/api/v1/timed-homework/groups/:id/review',wrap(async(req,res)=>{
    const group=await groupOwner(req,req.params.id);
    checkEdit(group,req.body);
    if(!group.analysis)fail('自动参考批改尚未完成',409);
    const submitted=req.body?.result;
    if(!submitted||!Array.isArray(submitted.questionScores)&&Array.isArray(group.analysis.questionScores))fail('结果格式无效');
    if(Array.isArray(group.analysis.questionScores)){
      if(group.analysis.manualAudit?.tasks?.length&&!auditApplied(group))
        fail('本份有批次人工审核记录，请先在列表中完成“人工审核”，避免覆盖已保存的决定',409);
      return res.json(await saveQuestionReview(group,submitted,req.body?.scoreBasis));
    }
    const edited=structuredClone(group.edited_result||group.analysis);
    edited.confirmedErrors=Array.isArray(edited.confirmedErrors)?edited.confirmedErrors:[];
    edited.pendingItems=Array.isArray(edited.pendingItems)?edited.pendingItems:[];
    edited.pages=Array.isArray(edited.pages)?edited.pages:[];
    const basis=String(req.body?.scoreBasis||'').trim().slice(0,3000),rubric=timedCompositionRubric(await classGrade());
    const review=req.body?.compositionReview||null;
    let score=null,compositionReview=null;
    if(review&&rubric){
      const normalized=normalizeCompositionScore(review,rubric);
      if(!normalized)fail('作文四项分数无效，应使用本年级评分标准');
      score=normalized.total;compositionReview={...normalized,source:'rubric',rubricId:rubric.id,
        rubricVersion:rubric.version,maxScore:rubric.total};
    }else if(review){
      const max=Number(review.maxScore),value=Number(review.score);
      if(!Number.isFinite(max)||max<=0||max>1000||!Number.isFinite(value)||value<0||value>max)
        fail('请填写有效的作文得分及满分');
      if(!basis)fail('本年级尚无系统评分标准，请填写教师采用的作文评分依据');
      score=value;compositionReview={score:value,maxScore:max,source:'teacher',rubricId:null};
    }
    edited.compositionReview=compositionReview;
    await writeEdited(db,group,"UPDATE timed_homework_groups SET edited_result=$2,score_basis=$3,final_score=$4,reviewed_at=NULL,review_source=NULL,status=CASE WHEN status='reviewed' THEN 'ready' ELSE status END WHERE id=$1",
      [group.id,JSON.stringify(edited),basis||null,score]);
    res.json({ok:true});
  }));
  app.post('/api/v1/timed-homework/groups/:id/approve',wrap(async(req,res)=>{
    const group=await groupOwner(req,req.params.id);
    checkEdit(group,req.body);
    if(!group.student_id||!group.identity_decision)fail('请先确定学生身份',409);
    if(!group.analysis||!group.edited_result)fail('请先核对并保存批改内容',409);
    const result=group.edited_result;
    if(!Array.isArray(result.pendingItems)||!Array.isArray(result.pages))fail('已保存的核对结果不完整，请重新保存',409);
    console.info('限时作业审定门禁 '+JSON.stringify({groupId:group.id,
      pendingCount:result.pendingItems.length,outputIssueCount:result.outputIssues?.length||0,
      pageCount:result.pages.length,hasScoreBasis:!!group.score_basis,
      hasFinalScore:group.final_score!==null,scoringNeedsReview:result.scoring?.needsReview===true}));
    if(pendingLocations(group).length)fail('请先在人工审核中补齐作答位置',409);
    if(result.pendingItems.length)fail('仍有待核实的题目，请先核对',409);
    if(result.outputIssues?.length)fail('错题红叉或旁批仍有缺口，请先补齐并核对',409);
    const pageIssues=((result.missingPrintedPages||[]).length>0&&!result.missingPageScoring?.complete)||
      result.pages.some(timedPageNeedsReview);
    if(Array.isArray(group.analysis.questionScores)){
      if(!group.score_basis||group.final_score===null||result.scoring?.needsReview||
        result.questionScores?.some(item=>item.needsReview||item.awardedScore===null))
        fail('逐题评分仍有待核实项目，请先补齐并保存',409);
      if(Number(group.final_score)!==Number(result.scoring.awardedScore))
        fail('总分与已保存的逐题得分合计不一致，请核对逐题分数并重新保存',409);
      validatePaperScale(group,result.questionScores||[],req.homeworkSubject||'chinese',{approve:true});
      if(req.homeworkSubject==='english'&&englishIssues(result.questionScores).length)fail('英语逐题核对未完成',409);
      if(pageIssues&&!req.body?.missingPagesConfirmed)fail('存在缺页或无法辨认的照片，请核实后确认',409);
      await writeEdited(db,group,"UPDATE timed_homework_groups SET status='reviewed',reviewed_at=now(),review_source='teacher' WHERE id=$1",[group.id]);
      return res.json({ok:true});
    }
    if(!group.score_basis||group.final_score===null||!result.compositionReview)
      fail('请先填写作文评分依据与作文得分',409);
    const rubric=timedCompositionRubric(await classGrade());
    if(rubric){
      const normalized=normalizeCompositionScore(result.compositionReview,rubric);
      if(!normalized||normalized.total!==Number(group.final_score)||result.compositionReview.rubricId!==rubric.id)
        fail('作文评分与当前年级标准不一致，请重新核对',409);
    }else if(result.compositionReview.source!=='teacher'||!result.compositionReview.maxScore||
      Number(group.final_score)>Number(result.compositionReview.maxScore))fail('本年级待配置标准，请由教师提供评分依据和作文得分',409);
    if(pageIssues&&!req.body?.missingPagesConfirmed)fail('存在缺页或无法辨认的照片，请核实后确认',409);
    await writeEdited(db,group,"UPDATE timed_homework_groups SET status='reviewed',reviewed_at=now(),review_source='teacher' WHERE id=$1",[group.id]);
    res.json({ok:true});
  }));
}
