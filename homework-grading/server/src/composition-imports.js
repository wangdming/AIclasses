import {offerObject} from './oss-transport.js';
import {checkEdit,editConflict} from './edit-revision.js';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {validateImportGroups} from './import-groups.js';
import {matchRosterStudent,resolveRosterIdentity,normalizeIdentity} from './draft-identity.js';
import {observedNumber} from './student-number.js';
import {compositionRubricForGrade,normalizeCompositionScore} from './composition-rubric.js';
import {hasRequiredCompositionNotes} from './composition-notes.js';
import {renderCompositionMarkedImage} from './composition-marked-image.js';
import {normalizeCompositionScoreMark,placeCompositionScoreMark} from './composition-score-mark.js';
import {orderCompositionNotes} from './composition-note-order.js';
import {createCompositionImageCache} from './composition-image-cache.js';
import {createCompositionThumbnails} from './composition-thumbnail.js';
import {mountCompositionPdfConversions} from './composition-pdf-conversions.js';

const uid=()=>crypto.randomUUID();
const maxPhotos=150;
const upload=multer({storage:multer.memoryStorage(),limits:{files:1,fileSize:25*1024*1024}});
const photoUpload=(req,res,next)=>upload.single('file')(req,res,error=>error?res.status(error.code==='LIMIT_FILE_SIZE'?413:422).json({error:error.code==='LIMIT_FILE_SIZE'?'原图单张不得超过 25 MB':'照片上传失败'}):next());
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{if(!error.status)console.error('composition API failed',error);if(error.retryAfter)res.set('Retry-After',String(error.retryAfter));res.status(error.status||500).json({error:error.status?error.message:'操作失败，请稍后重试'});});
const trim=(value,max)=>String(value??'').trim().slice(0,max);
const hasRubric=grade=>Boolean(compositionRubricForGrade(grade));
const publicPhoto=p=>({id:p.id,slotNo:p.slot_no,pageOrder:p.page_order??null,width:p.width,height:p.height,status:p.image_file?'uploaded':'pending',fingerprint:p.source_fingerprint?.trim(),imageUrl:p.image_file?`/grading-api/api/v1/composition-photos/${p.id}/image`:null});
const publicCase=c=>({id:c.id,editVersion:c.edit_version,batchId:c.batch_id,title:c.title,studentName:c.student_name,studentNumber:c.student_number,detectedName:c.detected_name,detectedNumber:c.detected_number,identityStatus:c.identity_status,identityNote:c.identity_note,completion:c.completion,sourcePhotoNumbers:c.source_photo_numbers,status:c.review_source==='auto'?'done':c.status,rubricId:c.rubric_id,rubricVersion:c.rubric_version,score:c.teacher_score||c.score,overallComment:c.teacher_comment??c.overall_comment,reviewedAt:['teacher','system'].includes(c.review_source)?c.reviewed_at:null,reviewSource:['teacher','system'].includes(c.review_source)?c.review_source:null,errorMessage:c.error_message,createdAt:c.created_at});
const cleanAnchor=value=>{
  if(value===null)return null;
  if(!value||typeof value!=='object'||Array.isArray(value)||!['x','y','w','h'].every(key=>Number.isFinite(value[key])&&value[key]>=0&&value[key]<=1)||value.x+value.w>1.000001||value.y+value.h>1.000001)fail('旁批位置无效');
  return {x:value.x,y:value.y,w:value.w,h:value.h};
};

export function mountCompositionImports(app,{db,imageDir,rosterDb,rosterClassId,secret}){
  if(rosterClassId)mountCompositionPdfConversions(app,{db,imageDir});
  const q=(sql,values=[])=>db.query(sql,values).then(result=>result.rows);
  const imageCache=createCompositionImageCache({imageDir,render:renderCompositionMarkedImage});
  const thumbnails=createCompositionThumbnails(imageDir);
  const markedImage=async photoId=>{
    const photo=(await q('SELECT id,image_file,upload_sha256 FROM composition_photos WHERE id=$1',[photoId]))[0];
    if(!photo?.image_file)fail('原图不存在',404);
    const notes=await q('SELECT id,composition_id,note,teacher_note,category,source,anchor FROM composition_annotations WHERE photo_id=$1 AND deleted_at IS NULL ORDER BY created_at,id',[photoId]);
    if(!notes.length)fail('暂无旁批图片',404);
    const scoreIds=[...new Set(notes.filter(note=>note.source==='score_mark').map(note=>note.composition_id))];
    if(scoreIds.length){
      const scores=await q('SELECT id,teacher_score,score FROM compositions WHERE id=ANY($1::uuid[])',[scoreIds]);
      const byId=new Map(scores.map(row=>[row.id,row.teacher_score?.total??row.score?.total]));
      for(const note of notes)if(note.source==='score_mark')note.note=String(byId.get(note.composition_id)??note.note);
    }
    if(!photo.upload_sha256){const stat=await fs.stat(photo.image_file);photo.file_size=stat.size;photo.file_mtime=stat.mtimeMs;}
    return imageCache.get(photo,notes);
  };
  const roster=()=>rosterDb&&rosterClassId?rosterDb.query("SELECT id,display_name,student_number FROM organization_users WHERE class_id=$1 AND role='student'",[rosterClassId]).then(result=>result.rows):Promise.resolve([]);
  const actor=req=>crypto.createHmac('sha256',secret).update(req.get('authorization')||req.get('cookie')||'').digest('hex').slice(0,24);
  const latest=batchId=>q('SELECT * FROM composition_import_jobs WHERE batch_id=$1 ORDER BY created_at DESC LIMIT 1',[batchId]).then(rows=>rows[0]);
  const queueScore=async(client,c)=>{
    if(c.identity_status!=='matched'||c.completion!=='complete')return;
    const rubric=compositionRubricForGrade(c.grade_level);
    if(!rubric){await client.query("UPDATE compositions SET status='needs_rubric' WHERE id=$1",[c.id]);return;}
    await client.query("UPDATE compositions SET status='queued',rubric_id=$2,rubric_version=$3 WHERE id=$1",[c.id,rubric.id,rubric.version]);
    await client.query("INSERT INTO composition_grading_jobs(id,composition_id,status) VALUES($1,$2,'queued')",[uid(),c.id]);
  };
  app.post('/api/v1/composition-imports',wrap(async(req,res)=>{
    if(!rosterClassId)fail('请先选择负责班级',409);
    const info=(await rosterDb.query('SELECT c.name AS class_name,g.name AS grade_level FROM organization_classes c JOIN organization_grades g ON g.id=c.grade_id WHERE c.id=$1',[rosterClassId])).rows[0];
    if(!info)fail('班级不存在',404);
    const photos=req.body?.photos,sourceKind=req.body?.sourceKind||'photos',sourceName=sourceKind==='pdf'?trim(req.body?.sourceName,160):null;
    if(!Array.isArray(photos)||!photos.length||photos.length>maxPhotos||photos.some(p=>!/^[a-f0-9]{40}$/.test(p?.fingerprint||''))||new Set(photos.map(p=>p.fingerprint)).size!==photos.length)fail('请选择 1 至 150 页不重复的作文照片');
    if(!['photos','pdf'].includes(sourceKind)||sourceKind==='pdf'&&!sourceName)fail('PDF 来源信息无效');
    const client=await db.connect();
    try{await client.query('BEGIN');const batch=(await client.query('INSERT INTO composition_batches(id,grade_level,class_name,source_kind,source_name,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[uid(),info.grade_level,info.class_name,sourceKind,sourceName,req.teacherId||null])).rows[0];
      for(let i=0;i<photos.length;i++)await client.query('INSERT INTO composition_photos(id,batch_id,slot_no,source_fingerprint) VALUES($1,$2,$3,$4)',[uid(),batch.id,i+1,photos[i].fingerprint]);
      await client.query('COMMIT');res.status(201).json(batch);
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.get('/api/v1/composition-imports',wrap(async(req,res)=>{
    const page=Math.max(1,Math.min(10000,Math.floor(Number(req.query.page)||1))),limit=20;
    const total=Number((await q('SELECT count(*)::int AS n FROM composition_batches'))[0].n);
    const items=await q(`SELECT b.*,
      (SELECT count(*)::int FROM composition_photos p WHERE p.batch_id=b.id) AS photo_count,
      (SELECT count(*)::int FROM compositions c WHERE c.batch_id=b.id) AS composition_count
      FROM composition_batches b ORDER BY b.created_at DESC,b.id DESC LIMIT $1 OFFSET $2`,[limit,(page-1)*limit]);
    res.json({items,total,page,pageSize:limit});
  }));
  app.get('/api/v1/composition-imports/:id',wrap(async(req,res)=>{
    const batch=(await q('SELECT * FROM composition_batches WHERE id=$1',[req.params.id]))[0];if(!batch)fail('未找到导入批次',404);
    const photos=await q('SELECT id,slot_no,width,height,image_file,source_fingerprint FROM composition_photos WHERE batch_id=$1 ORDER BY slot_no',[batch.id]);
    const job=await latest(batch.id);
    const cases=await q('SELECT * FROM compositions WHERE batch_id=$1 ORDER BY source_photo_numbers[1]',[batch.id]);
    res.json({batch,photos:photos.map(publicPhoto),job:job&&{id:job.id,status:job.status,result:job.result,errorMessage:job.error_message},cases:cases.map(publicCase)});
  }));
  app.get('/api/v1/composition-imports/:id/preview',wrap(async(req,res)=>{
    const batch=(await q('SELECT * FROM composition_batches WHERE id=$1',[req.params.id]))[0];if(!batch)fail('未找到导入批次',404);
    const [photos,cases,links,annotations]=await Promise.all([
      q('SELECT id,slot_no,width,height,image_file,source_fingerprint FROM composition_photos WHERE batch_id=$1 ORDER BY slot_no',[batch.id]),
      q('SELECT * FROM compositions WHERE batch_id=$1 ORDER BY source_photo_numbers[1],id',[batch.id]),
      q('SELECT g.composition_id,g.photo_id,g.page_order FROM composition_group_photos g JOIN compositions c ON c.id=g.composition_id WHERE c.batch_id=$1 ORDER BY g.page_order',[batch.id]),
      q("SELECT a.* FROM composition_annotations a JOIN compositions c ON c.id=a.composition_id WHERE c.batch_id=$1 AND a.deleted_at IS NULL AND a.source<>'score_mark' ORDER BY a.page_order,a.created_at",[batch.id])
    ]);
    const photoById=new Map(photos.map(p=>[p.id,p])),assigned=new Set(),pagesByCase=new Map(),notesByCase=new Map();
    for(const link of links){const photo=photoById.get(link.photo_id);if(!photo)continue;assigned.add(photo.id);if(!pagesByCase.has(link.composition_id))pagesByCase.set(link.composition_id,[]);pagesByCase.get(link.composition_id).push({...publicPhoto(photo),pageOrder:link.page_order});}
    for(const note of annotations){if(!notesByCase.has(note.composition_id))notesByCase.set(note.composition_id,[]);notesByCase.get(note.composition_id).push(note);}
    res.json({batch,summary:{photoCount:photos.length,essayCount:cases.length,annotationCount:annotations.length,evaluatedCount:cases.filter(c=>c.teacher_score||c.score||c.teacher_comment||c.overall_comment).length},
      cases:cases.map(c=>({...publicCase(c),photos:pagesByCase.get(c.id)||[],annotations:orderCompositionNotes(notesByCase.get(c.id)||[])})),
      unassignedPhotos:photos.filter(p=>!assigned.has(p.id)).map(publicPhoto)});
  }));
  app.post('/api/v1/composition-imports/:id/photos',photoUpload,wrap(async(req,res)=>{
    if(!req.file)fail('请选择作文照片');
    let meta;try{meta=await sharp(req.file.buffer,{limitInputPixels:40000000}).metadata();if(!['jpeg','png','webp'].includes(meta.format)||!meta.width||!meta.height)fail('仅支持 JPEG、PNG、WebP 原图');}catch(error){if(error.status)throw error;fail('图片格式无效');}
    const slotNo=Number(req.body?.slotNo),fingerprint=String(req.body?.fingerprint||'');
    const client=await db.connect();let file;
    try{await client.query('BEGIN');const batch=(await client.query('SELECT status FROM composition_batches WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!batch)fail('批次不存在',404);if(batch.status!=='uploading')fail('批次已经提交识别',409);
      const slot=(await client.query('SELECT * FROM composition_photos WHERE batch_id=$1 AND slot_no=$2 FOR UPDATE',[req.params.id,slotNo])).rows[0];
      if(!slot||slot.source_fingerprint.trim()!==fingerprint)fail('照片与上传位置不匹配，请重新选择原图',409);
      if(slot.image_file){await client.query('COMMIT');return res.json({...publicPhoto(slot),alreadyUploaded:true});}
      file=path.join(imageDir,`composition-${slot.id}.${meta.format==='jpeg'?'jpg':meta.format}`);
      await fs.writeFile(file,req.file.buffer,{mode:0o600,flag:'wx'});
      const updated=(await client.query('UPDATE composition_photos SET image_file=$2,image_format=$3,width=$4,height=$5,upload_sha256=$6,uploaded_at=now() WHERE id=$1 RETURNING *',[slot.id,file,meta.format,meta.width,meta.height,crypto.createHash('sha256').update(req.file.buffer).digest('hex')])).rows[0];
      await client.query('COMMIT');
      await thumbnails.ensure(updated).catch(error=>console.error('生成作文缩略图失败',updated.id,error.message));
      res.status(201).json({...publicPhoto(updated),alreadyUploaded:false});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});if(file)await fs.unlink(file).catch(()=>{});throw error;}finally{client.release();}
  }));
  app.post('/api/v1/composition-imports/:id/analyze',wrap(async(req,res)=>{
    const client=await db.connect();try{await client.query('BEGIN');const batch=(await client.query('SELECT * FROM composition_batches WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!batch)fail('批次不存在',404);if(batch.status!=='uploading'&&batch.status!=='failed')fail('已经提交识别',409);
      const photos=(await client.query('SELECT image_file,slot_no FROM composition_photos WHERE batch_id=$1 ORDER BY slot_no',[batch.id])).rows;
      if(!photos.length||photos.some(p=>!p.image_file))fail('请先上传全部照片',409);
      const job=(await client.query("INSERT INTO composition_import_jobs(id,batch_id,status) VALUES($1,$2,'queued') RETURNING *",[uid(),batch.id])).rows[0];
      await client.query("UPDATE composition_batches SET status='queued',error_message=NULL,updated_at=now() WHERE id=$1",[batch.id]);await client.query('COMMIT');res.status(202).json({id:job.id,status:job.status});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.post('/api/v1/composition-imports/:id/identities',wrap(async(req,res)=>{
    const items=req.body?.items;if(!Array.isArray(items)||!items.length||items.length>maxPhotos)fail('请填写全部待核对的学生信息');
    const rosterRows=await roster();if(!rosterRows.length)fail('班级名册为空，无法核对学生',409);
    const unique=new Set(),matched=[];
    for(const item of items){const compositionId=String(item?.compositionId||'');if(!/^[a-f0-9-]{36}$/i.test(compositionId)||unique.has(compositionId))fail('作文编号无效或重复');unique.add(compositionId);
      const name=trim(item?.studentName,40),number=trim(item?.studentNumber,40);if(!name&&!number)fail('每篇至少填写学号或姓名');const match=matchRosterStudent(rosterRows,{studentName:name,studentNumber:number},{strictPair:true});if(match.status!=='matched')fail(match.reason,409);matched.push({compositionId,match});}
    const client=await db.connect();try{await client.query('BEGIN');const pending=(await client.query("SELECT c.*,b.grade_level FROM compositions c JOIN composition_batches b ON b.id=c.batch_id WHERE c.batch_id=$1 AND c.identity_status='needs_identity' FOR UPDATE OF c",[req.params.id])).rows;
      if(pending.length!==matched.length||pending.some(row=>!unique.has(row.id)))fail('请一次填写本批次全部待核对学生',409);
      for(const {compositionId,match} of matched){const c=pending.find(row=>row.id===compositionId);if(!c)fail('未找到待核对作文',409);
        await client.query("UPDATE compositions SET student_id=$2,student_name=$3,student_number=$4,identity_status='matched',identity_note='教师已按名册核对',status=CASE WHEN completion='complete' THEN 'pending' ELSE 'needs_review' END,updated_at=now() WHERE id=$1",[c.id,match.student.id,match.student.display_name,match.student.student_number??null]);
        const detectedName=trim(c.detected_name,40),detectedNumber=trim(c.detected_number,40);
        if((detectedName||detectedNumber)&&(normalizeIdentity(detectedName)!==normalizeIdentity(match.student.display_name)||observedNumber(detectedNumber)!==observedNumber(match.student.student_number))){await client.query('INSERT INTO student_identity_corrections(id,source_draft_id,detected_name,detected_number,normalized_detected_name,normalized_detected_number,student_id,correct_name,correct_number,actor_key) VALUES($1,NULL,$2,$3,$4,$5,$6,$7,$8,$9)',[uid(),detectedName,detectedNumber,normalizeIdentity(detectedName),normalizeIdentity(detectedNumber),match.student.id,match.student.display_name,match.student.student_number||'',actor(req)]);}
        await queueScore(client,{...c,identity_status:'matched'});
      }
      await client.query('COMMIT');res.json({ok:true,count:matched.length});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.get('/api/v1/compositions',wrap(async(req,res)=>{
    const page=Math.max(1,Math.min(10000,Number(req.query.page)||1)),limit=10,filters=[],args=[];
    for(const [key,col,max] of [['date','c.created_at::date',10],['title','c.title',100],['studentName','c.student_name',40],['studentNumber','c.student_number::text',40]]){const value=trim(req.query[key],max);if(!value)continue;args.push(key==='title'||key==='studentName'||key==='studentNumber'?`%${value}%`:value);filters.push(`${col} ${key==='date'?'=':'ILIKE'} $${args.length}`);}
    const where=filters.length?'WHERE '+filters.join(' AND '):'';
    const total=Number((await q(`SELECT count(*)::int AS n FROM compositions c ${where}`,args))[0].n);
    const rows=await q(`SELECT c.* FROM compositions c ${where} ORDER BY c.created_at DESC,c.id DESC LIMIT 10 OFFSET $${args.length+1}`,[...args,(page-1)*limit]);
    res.json({items:rows.map(publicCase),total,page,pageSize:limit});
  }));
  app.post('/api/v1/compositions/bulk-delete',wrap(async(req,res)=>{
    const ids=req.body?.ids;
    if(!Array.isArray(ids)||!ids.length||ids.length>100||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id)))fail('请选择需要删除的作文');
    const client=await db.connect();let removed=[];
    try{
      await client.query('BEGIN');
      const compositions=(await client.query('SELECT id FROM compositions WHERE id=ANY($1::uuid[]) FOR UPDATE',[ids])).rows;
      if(compositions.length!==ids.length)fail('部分作文已不存在，请刷新列表',409);
      const active=(await client.query("SELECT 1 FROM composition_grading_jobs WHERE composition_id=ANY($1::uuid[]) AND status IN ('queued','claimed') LIMIT 1",[ids])).rows;
      if(active.length)fail('所选作文正在评分，请完成后再删除',409);
      const photos=(await client.query('SELECT DISTINCT p.id,p.image_file FROM composition_group_photos g JOIN composition_photos p ON p.id=g.photo_id WHERE g.composition_id=ANY($1::uuid[])',[ids])).rows;
      await client.query('DELETE FROM compositions WHERE id=ANY($1::uuid[])',[ids]);
      if(photos.length)removed=(await client.query(`DELETE FROM composition_photos p
        WHERE p.id=ANY($1::uuid[]) AND NOT EXISTS(SELECT 1 FROM composition_group_photos g WHERE g.photo_id=p.id)
        RETURNING p.id,p.image_file`,[photos.map(p=>p.id)])).rows;
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    for(const photo of removed){if(photo.image_file)await fs.rm(photo.image_file,{force:true}).catch(error=>console.error('清理作文照片失败',photo.id,error.message));await thumbnails.remove(photo.id).catch(error=>console.error('清理作文缩略图失败',photo.id,error.message));await imageCache.removePhoto(photo.id).catch(error=>console.error('清理旁批图片失败',photo.id,error.message));await fs.rm(path.join(imageDir,`composition-marked-${photo.id}.png`),{force:true}).catch(()=>{});}
    res.json({deleted:ids.length});
  }));
  app.get('/api/v1/compositions/:id',wrap(async(req,res)=>{
    const c=(await q('SELECT * FROM compositions WHERE id=$1',[req.params.id]))[0];if(!c)fail('作文不存在',404);
    const photos=await q('SELECT p.id,p.slot_no,p.width,p.height,p.image_file,g.page_order FROM composition_group_photos g JOIN composition_photos p ON p.id=g.photo_id WHERE g.composition_id=$1 ORDER BY g.page_order',[c.id]);
    const notes=await q("SELECT * FROM composition_annotations WHERE composition_id=$1 AND deleted_at IS NULL AND source<>'score_mark' ORDER BY page_order,created_at",[c.id]);
    res.json({composition:publicCase(c),photos:photos.map(publicPhoto),annotations:orderCompositionNotes(notes)});
  }));
  app.post('/api/v1/compositions/:id/annotations',wrap(async(req,res)=>{
    const page=Number(req.body?.page),note=trim(req.body?.note,200),category=trim(req.body?.category,30),anchor=req.body?.anchor==null?null:cleanAnchor(req.body.anchor);
    if(!Number.isInteger(page)||page<1||page>8||!note||!['亮点','建议','错字','病句','书写','结构','内容','其他'].includes(category))fail('旁批内容无效');
    const client=await db.connect();try{await client.query('BEGIN');
      const composition=(await client.query('SELECT id FROM compositions WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!composition)fail('作文不存在',404);
      const photo=(await client.query('SELECT photo_id FROM composition_group_photos WHERE composition_id=$1 AND page_order=$2',[req.params.id,page])).rows[0];if(!photo)fail('作文页不存在',404);
      const count=Number((await client.query("SELECT count(*)::int AS n FROM composition_annotations WHERE composition_id=$1 AND deleted_at IS NULL AND source<>'score_mark'",[req.params.id])).rows[0].n);
      if(count>=5)fail('每篇最多 5 条旁批，请先删除或合并已有旁批');
      const row=(await client.query("INSERT INTO composition_annotations(id,composition_id,photo_id,page_order,note,quote,category,anchor,source,teacher_note,reviewed_at) VALUES($1,$2,$3,$4,$5,'',$6,$7,'teacher',$5,now()) RETURNING *",[uid(),req.params.id,photo.photo_id,page,note,category,anchor])).rows[0];
      await client.query("UPDATE compositions SET reviewed_at=NULL,review_source=NULL,status=CASE WHEN status='reviewed' THEN 'done' ELSE status END,updated_at=now() WHERE id=$1",[req.params.id]);
      await client.query('COMMIT');res.status(201).json(row);
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.patch('/api/v1/composition-annotations/:id',wrap(async(req,res)=>{
    const note=trim(req.body?.note,200);if(!note)fail('请填写旁批内容');
    const row=(await q("UPDATE composition_annotations SET teacher_note=$2,reviewed_at=now() WHERE id=$1 AND deleted_at IS NULL AND source<>'score_mark' RETURNING *",[req.params.id,note]))[0];if(!row)fail('旁批不存在',404);
    await q('UPDATE compositions SET reviewed_at=NULL,review_source=NULL,status=CASE WHEN status=\'reviewed\' THEN \'done\' ELSE status END,updated_at=now() WHERE id=$1',[row.composition_id]);res.json(row);
  }));
  app.patch('/api/v1/composition-annotations/:id/anchor',wrap(async(req,res)=>{
    const anchor=cleanAnchor(req.body?.anchor);
    const row=(await q("UPDATE composition_annotations SET anchor=$2,reviewed_at=now() WHERE id=$1 AND deleted_at IS NULL AND source<>'score_mark' RETURNING *",[req.params.id,anchor]))[0];if(!row)fail('旁批不存在',404);
    await q("UPDATE compositions SET reviewed_at=NULL,review_source=NULL,status=CASE WHEN status='reviewed' THEN 'done' ELSE status END,updated_at=now() WHERE id=$1",[row.composition_id]);res.json(row);
  }));
  app.delete('/api/v1/composition-annotations/:id',wrap(async(req,res)=>{
    const row=(await q("UPDATE composition_annotations SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL AND source<>'score_mark' RETURNING composition_id",[req.params.id]))[0];if(!row)fail('旁批不存在',404);
    await q('UPDATE compositions SET reviewed_at=NULL,review_source=NULL,status=CASE WHEN status=\'reviewed\' THEN \'done\' ELSE status END,updated_at=now() WHERE id=$1',[row.composition_id]);res.json({deleted:true});
  }));
  app.get('/api/v1/composition-photos/:id/image',wrap(async(req,res)=>{
    const p=(await q('SELECT image_file,image_format FROM composition_photos WHERE id=$1',[req.params.id]))[0];if(!p?.image_file)fail('原图不存在',404);
    res.set('Cache-Control','private, no-store');if(await offerObject(req,res,p.image_file,'image/'+p.image_format))return;res.type(p.image_format==='jpeg'?'jpeg':p.image_format);res.sendFile(p.image_file);
  }));
  app.get('/api/v1/composition-photos/:id/thumbnail',wrap(async(req,res)=>{
    const photo=(await q('SELECT id,image_file FROM composition_photos WHERE id=$1',[req.params.id]))[0];
    if(!photo?.image_file)fail('原图不存在',404);
    let file;
    try{file=await thumbnails.ensure(photo);}catch(error){if(error.code==='ENOENT')fail('原图不存在',404);throw error;}
    if(await offerObject(req,res,file,'image/jpeg'))return;
    res.set('Cache-Control','private, max-age=86400');res.type('jpeg').sendFile(file);
  }));
  app.get('/api/v1/composition-photos/:id/marked-image',wrap(async(req,res)=>{
    const file=await markedImage(req.params.id);
    if(await offerObject(req,res,file,'image/png'))return;
    res.set('Cache-Control','private, no-store');res.type('png').sendFile(file);
  }));
  app.patch('/api/v1/compositions/:id/review',wrap(async(req,res)=>{
    const c=(await q('SELECT * FROM compositions WHERE id=$1',[req.params.id]))[0];if(!c)fail('作文不存在',404);if(c.status!=='done'&&c.status!=='reviewed')fail('评分尚未完成，不能审定',409);
    const grade=(await q('SELECT b.grade_level FROM composition_batches b WHERE b.id=$1',[c.batch_id]))[0]?.grade_level;
    const final=normalizeCompositionScore(req.body?.score,compositionRubricForGrade(grade));
    if(!final)fail('四项分数无效');
    const comment=trim(req.body?.overallComment,1000);const approve=!!req.body?.approve;
    checkEdit(c,req.body);
    const row=(await q("UPDATE compositions SET teacher_score=$2,teacher_comment=$3,reviewed_at=CASE WHEN $4 THEN now() ELSE NULL END,review_source=CASE WHEN $4 THEN 'teacher' ELSE NULL END,status=CASE WHEN $4 THEN 'reviewed' ELSE 'done' END,updated_at=now() WHERE id=$1 AND edit_version=$5 RETURNING *",[c.id,JSON.stringify(final),comment,approve,c.edit_version]))[0];
    if(!row)editConflict();
    res.json(publicCase(row));
  }));
  app.post('/api/v1/compositions/:id/retry',wrap(async(req,res)=>{
    const client=await db.connect();try{await client.query('BEGIN');const c=(await client.query('SELECT c.*,b.grade_level FROM compositions c JOIN composition_batches b ON b.id=c.batch_id WHERE c.id=$1 FOR UPDATE OF c',[req.params.id])).rows[0];
      if(!c)fail('作文不存在',404);if(c.status!=='failed'||c.identity_status!=='matched'||c.completion!=='complete'||!hasRubric(c.grade_level))fail('当前状态不能重新评分',409);
      await client.query("UPDATE compositions SET status='queued',error_message=NULL,reviewed_at=NULL,review_source=NULL,updated_at=now() WHERE id=$1",[c.id]);const job=(await client.query("INSERT INTO composition_grading_jobs(id,composition_id,status) VALUES($1,$2,'queued') RETURNING id",[uid(),c.id])).rows[0];
      await client.query('COMMIT');res.status(202).json(job);
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.get('/api/v1/composition-imports/jobs/next',wrap(async(_req,res)=>{
    const client=await db.connect();let job;try{await client.query('BEGIN');job=(await client.query("SELECT * FROM composition_import_jobs WHERE status='queued' OR (status='claimed' AND claimed_at<now()-interval '20 minutes') ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED")).rows[0];if(job)await client.query("UPDATE composition_import_jobs SET status='claimed',attempts=attempts+1,claimed_at=now() WHERE id=$1",[job.id]);await client.query('COMMIT');}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    if(!job)return res.json({job:null});const batch=(await q('SELECT grade_level FROM composition_batches WHERE id=$1',[job.batch_id]))[0];const photos=await q('SELECT id FROM composition_photos WHERE batch_id=$1 ORDER BY slot_no',[job.batch_id]);
    res.json({job:{id:job.id,gradeLevel:batch.grade_level,assignmentPrompt:null,imageUrls:photos.map(p=>`/composition-photos/${p.id}/image`),checkpoint:job.result?.version===1?job.result:null}});
  }));
  app.post('/api/v1/composition-imports/jobs/:id/checkpoint',wrap(async(req,res)=>{
    const job=(await q('SELECT status,result FROM composition_import_jobs WHERE id=$1',[req.params.id]))[0];if(job?.status!=='claimed')fail('任务未被领取',409);
    const start=Number(req.body?.start),count=Number(req.body?.count),totalChunks=Number(req.body?.totalChunks);if(!Number.isInteger(start)||start<0||!Number.isInteger(count)||count<1||count>20||!Number.isInteger(totalChunks)||totalChunks<1||totalChunks>Math.ceil(maxPhotos/16))fail('分段信息无效');
    const groups=validateImportGroups(req.body?.groups,count),chunks=(job.result?.version===1&&Array.isArray(job.result.chunks)?job.result.chunks:[]).filter(c=>c.start!==start);
    chunks.push({start,count,groups});chunks.sort((a,b)=>a.start-b.start);await q('UPDATE composition_import_jobs SET result=$2,claimed_at=now() WHERE id=$1',[req.params.id,JSON.stringify({version:1,chunks,completedChunks:chunks.length,totalChunks})]);res.json({ok:true});
  }));
  app.post('/api/v1/composition-imports/jobs/:id/heartbeat',wrap(async(req,res)=>{const rows=await q("UPDATE composition_import_jobs SET claimed_at=now() WHERE id=$1 AND status='claimed' RETURNING id",[req.params.id]);if(!rows.length)fail('任务未被领取',409);res.json({ok:true});}));
  app.post('/api/v1/composition-imports/jobs/:id/result',wrap(async(req,res)=>{
    const client=await db.connect();try{await client.query('BEGIN');const job=(await client.query('SELECT * FROM composition_import_jobs WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!job)fail('任务不存在',404);if(job.status==='done'){await client.query('COMMIT');return res.json({ok:true,alreadyDone:true});}if(job.status!=='claimed')fail('任务未被领取',409);
      const batch=(await client.query('SELECT * FROM composition_batches WHERE id=$1 FOR UPDATE',[job.batch_id])).rows[0];const photos=(await client.query('SELECT * FROM composition_photos WHERE batch_id=$1 ORDER BY slot_no',[batch.id])).rows;
      const groups=validateImportGroups(req.body?.groups,photos.length),rosterRows=await roster(),corrections=(await client.query('SELECT id,normalized_detected_name,normalized_detected_number,student_id FROM student_identity_corrections')).rows;
      for(let i=0;i<groups.length;i++){const g=groups[i];if(!g.isEssay)continue;const identity=resolveRosterIdentity(rosterRows,g,corrections),matched=identity.status==='matched',complete=g.completion==='complete';
        const status=!matched?'needs_identity':!complete?'needs_review':hasRubric(batch.grade_level)?'pending':'needs_rubric';
        const c=(await client.query(`INSERT INTO compositions(id,batch_id,title,student_id,student_name,student_number,detected_name,detected_number,identity_status,identity_note,completion,source_photo_numbers,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,[uid(),batch.id,trim(g.title,100)||`未识别题目（第 ${i+1} 篇）`,matched?identity.student.id:null,matched?identity.student.display_name:null,matched?identity.student.student_number:null,trim(g.studentName,40),trim(g.studentNumber,40),matched?'matched':'needs_identity',matched?identity.nameConflict?'照片姓名与名册不一致；已按学号匹配，请复核':identity.source==='correction'?'按历史纠正匹配，请复核':null:identity.reason,g.completion,g.pageIndices,status])).rows[0];
        for(let n=0;n<g.pageIndices.length;n++)await client.query('INSERT INTO composition_group_photos(composition_id,photo_id,page_order) VALUES($1,$2,$3)',[c.id,photos[g.pageIndices[n]-1].id,n+1]);
        if(matched&&complete)await queueScore(client,{...c,grade_level:batch.grade_level});
      }
      const promptHash=/^[a-f0-9]{64}$/.test(req.body?.workerMeta?.promptHash||'')?req.body.workerMeta.promptHash:null;
      const workerVersion=trim(req.body?.workerMeta?.workerVersion,80);
      await client.query("UPDATE composition_import_jobs SET status='done',result=$2,prompt_hash=$3,worker_version=$4,completed_at=now() WHERE id=$1",[job.id,JSON.stringify({groups}),promptHash,workerVersion]);await client.query("UPDATE composition_batches SET status='done',updated_at=now() WHERE id=$1",[batch.id]);await client.query('COMMIT');res.json({ok:true});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.post('/api/v1/composition-imports/jobs/:id/fail',wrap(async(req,res)=>{const job=(await q("UPDATE composition_import_jobs SET status='failed',error_message=$2,completed_at=now() WHERE id=$1 AND status='claimed' RETURNING batch_id",[req.params.id,trim(req.body?.error||'分篇失败',160)]))[0];if(!job)fail('任务不存在',404);await q("UPDATE composition_batches SET status='failed',error_message=$2 WHERE id=$1",[job.batch_id,trim(req.body?.error||'分篇失败',160)]);res.json({ok:true});}));
  app.get('/api/v1/composition-grading-jobs/next',wrap(async(_req,res)=>{
    const client=await db.connect();let job;try{await client.query('BEGIN');job=(await client.query("SELECT * FROM composition_grading_jobs WHERE status='queued' OR (status='claimed' AND claimed_at<now()-interval '20 minutes') ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED")).rows[0];if(job)await client.query("UPDATE composition_grading_jobs SET status='claimed',attempts=attempts+1,claimed_at=now() WHERE id=$1",[job.id]);await client.query('COMMIT');}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    if(!job)return res.json({job:null});await q("UPDATE compositions SET status='processing' WHERE id=$1 AND status='queued'",[job.composition_id]);const c=(await q('SELECT c.*,b.grade_level FROM compositions c JOIN composition_batches b ON b.id=c.batch_id WHERE c.id=$1',[job.composition_id]))[0];const photos=await q('SELECT p.id FROM composition_group_photos g JOIN composition_photos p ON p.id=g.photo_id WHERE g.composition_id=$1 ORDER BY g.page_order',[c.id]);
    res.json({job:{id:job.id,title:c.title,gradeLevel:c.grade_level,rubricId:c.rubric_id,rubricVersion:c.rubric_version,studentName:c.student_name,imageUrls:photos.map(p=>`/composition-photos/${p.id}/image`)}});
  }));
  app.post('/api/v1/composition-grading-jobs/:id/result',wrap(async(req,res)=>{
    const notes=req.body?.annotations;
    if(!Array.isArray(notes)||notes.length<2||notes.length>5)fail('每篇作文须有 2—5 条旁批');
    const client=await db.connect();try{await client.query('BEGIN');const job=(await client.query('SELECT * FROM composition_grading_jobs WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!job)fail('任务不存在',404);if(job.status==='done'){await client.query('COMMIT');return res.json({ok:true,alreadyDone:true});}if(job.status!=='claimed')fail('任务未被领取',409);
      const composition=(await client.query('SELECT c.*,b.grade_level FROM compositions c JOIN composition_batches b ON b.id=c.batch_id WHERE c.id=$1 FOR UPDATE OF c',[job.composition_id])).rows[0];
      const rubric=compositionRubricForGrade(composition?.grade_level),scores=normalizeCompositionScore(req.body?.scores,rubric);
      if(!scores)fail('评分结果无效');if(req.body.total!==scores.total)fail('总分与分项不一致');
      const scoreMark=normalizeCompositionScoreMark(req.body?.scoreMark);
      const markPromptHash=/^[a-f0-9]{64}$/.test(req.body?.workerMeta?.scoreMarkPromptHash||'')?req.body.workerMeta.scoreMarkPromptHash:null;
      const photos=(await client.query('SELECT p.id,p.image_file FROM composition_group_photos g JOIN composition_photos p ON p.id=g.photo_id WHERE g.composition_id=$1 ORDER BY g.page_order',[job.composition_id])).rows;
      if(!hasRequiredCompositionNotes(notes,photos.length))fail('每篇作文须有 2—5 条旁批，包含亮点和建议，且每条都须定位');
      const placedMark=scoreMark&&photos[0]?.image_file?
        await fs.readFile(photos[0].image_file).then(bytes=>placeCompositionScoreMark(bytes,scores.total,scoreMark,notes)).catch(()=>null):null;
      // A case cannot be offered for teacher review before its marked pages can render.
      for(const page of photos.map((_,index)=>index+1)){
        const photo=photos[page-1];
        if(!photo?.image_file)fail('作文原图缺失，无法生成旁批图',409);
        const pageNotes=notes.filter(note=>note.page===page).map(note=>({
          note:trim(note.note,200),category:note.category,anchor:note.anchor,source:'ai'}));
        if(page===1&&placedMark)pageNotes.push({note:String(scores.total),category:'隐藏分数',
          anchor:placedMark,source:'score_mark'});
        await renderCompositionMarkedImage(await fs.readFile(photo.image_file),pageNotes);
      }
      for(const note of orderCompositionNotes(notes)){const page=Number(note.page),text=trim(note.note,200),quote=trim(note.quote,120),category=trim(note.category,30);if(!Number.isInteger(page)||page<1||page>photos.length||!text||!['亮点','建议','错字','病句','书写','结构','内容','其他'].includes(category))fail('旁批内容或页码无效');const anchor=note.anchor&&typeof note.anchor==='object'&&['x','y','w','h'].every(k=>Number.isFinite(note.anchor[k])&&note.anchor[k]>=0&&note.anchor[k]<=1)?note.anchor:null;
        await client.query('INSERT INTO composition_annotations(id,composition_id,photo_id,page_order,note,quote,category,anchor) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[uid(),job.composition_id,photos[page-1].id,page,text,quote,category,anchor]);}
      if(placedMark)await client.query("INSERT INTO composition_annotations(id,composition_id,photo_id,page_order,note,category,anchor,source) VALUES($1,$2,$3,1,$4,'隐藏分数',$5,'score_mark')",
        [uid(),job.composition_id,photos[0].id,String(scores.total),JSON.stringify({...placedMark,...(markPromptHash?{promptHash:markPromptHash}:{})})]);
      const score=scores;
      const hasTeacherOverrides=composition.teacher_score!==null&&composition.teacher_score!==undefined||
        composition.teacher_comment!==null&&composition.teacher_comment!==undefined;
      const systemChecked=!!placedMark&&!hasTeacherOverrides;
      await client.query("UPDATE compositions SET status=CASE WHEN $7 THEN 'reviewed' ELSE 'done' END,score=$2,overall_comment=$3,rubric_id=$4,rubric_version=$5,reviewed_at=CASE WHEN $7 THEN now() ELSE NULL END,review_source=CASE WHEN $7 THEN 'system' ELSE NULL END,error_message=$6,updated_at=now() WHERE id=$1",[job.composition_id,JSON.stringify(score),trim(req.body.overallComment,1000),rubric.id,rubric.version,systemChecked?null:hasTeacherOverrides?'已有教师修改，请核对重新生成的评分与旁批':'标题旁分数未能可靠定位，评分与旁批已保存',systemChecked]);
      await client.query("UPDATE composition_grading_jobs SET status='done',prompt_hash=$2,worker_version=$3,completed_at=now() WHERE id=$1",[job.id,/^[a-f0-9]{64}$/.test(req.body?.workerMeta?.promptHash||'')?req.body.workerMeta.promptHash:null,trim(req.body?.workerMeta?.workerVersion,80)]);
      await client.query('COMMIT');
      for(const page of new Set([1,...notes.map(note=>note.page)]))await markedImage(photos[page-1].id).catch(error=>console.error('生成旁批图片失败',photos[page-1].id,error.message));
      res.json({ok:true,scoreMarked:!!placedMark});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.post('/api/v1/composition-grading-jobs/:id/fail',wrap(async(req,res)=>{const error=trim(req.body?.error||'评分失败',160),row=(await q("UPDATE composition_grading_jobs SET status='failed',error_message=$2,completed_at=now() WHERE id=$1 AND status='claimed' RETURNING composition_id",[req.params.id,error]))[0];if(!row)fail('任务不存在',404);await q("UPDATE compositions SET status='failed',error_message=$2,updated_at=now() WHERE id=$1",[row.composition_id,error]);res.json({ok:true});}));
}
