import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
const fail=message=>{throw Object.assign(new Error(message),{status:409});};
export async function attachDraftPdf({db,job,imageDir,batchId,teacherId,secret,actor}){
  const client=await db.connect(),created=[];
  let committing=false;
  try{
    await client.query('BEGIN');
    const batch=await client.query("SELECT id FROM essay_drafts WHERE id=$1 AND kind='batch' AND created_by=$2 FOR UPDATE",[batchId,teacherId]);
    if(!batch.rowCount||teacherId!==job.teacherId)fail('批次归属不匹配');
    const slots=(await client.query('SELECT * FROM essay_import_slots WHERE batch_id=$1 ORDER BY slot_no FOR UPDATE',[batchId])).rows;
    if(!slots.length||slots.length!==job.pages.length||slots.length>100)fail('PDF 页数与清单不一致');
    const latest=(await client.query('SELECT status FROM essay_import_jobs WHERE batch_id=$1 ORDER BY created_at DESC LIMIT 1',[batchId])).rows[0];
    for(const [i,page] of job.pages.entries()){
      const slot=slots[i];
      if(slot.slot_no!==i+1||page.number!==i+1||slot.source_fingerprint.trim()!==page.fingerprint)fail('原件与草稿清单不一致');
      if(slot.status==='uploaded'){
        if(slot.upload_sha256?.trim()!==page.sha256||!slot.page_id)fail('该页已保存不同照片');
        continue;
      }
      if(latest&&latest.status!=='failed')fail('本批次已开始识别');
      const id=crypto.randomUUID(),file=path.join(imageDir,'import-'+id+'.jpg');
      if(!/^page-\d+\.jpg$/.test(job.names[i]))fail('页面文件无效');
      const source=path.join(job.dir,job.names[i]);
      const meta=await sharp(source,{limitInputPixels:40000000}).metadata();
      if(meta.format!=='jpeg')fail('页面格式无效');
      await fs.link(source,file);created.push(file);
      const hash=crypto.createHash('sha256');
      for await(const bytes of (await fs.open(file,'r')).createReadStream())hash.update(bytes);
      if(hash.digest('hex')!==page.sha256)fail('页面校验失败');
      await client.query('INSERT INTO essay_draft_pages(id,draft_id,image_file,width,height,page_order) VALUES($1,$2,$3,$4,$5,$6)',
        [id,batchId,file,meta.width,meta.height,page.number]);
      await client.query("UPDATE essay_import_slots SET status='uploaded',page_id=$3,upload_sha256=$4,uploaded_at=now() WHERE batch_id=$1 AND slot_no=$2",
        [batchId,page.number,id,page.sha256]);
      await client.query('INSERT INTO essay_draft_events(id,draft_id,action,actor_key) VALUES($1,$2,$3,$4)',
        [crypto.randomUUID(),batchId,'batch_photo_uploaded',crypto.createHmac('sha256',secret).update(actor).digest('hex').slice(0,24)]);
    }
    if(created.length)await client.query('UPDATE essay_drafts SET updated_at=now() WHERE id=$1',[batchId]);
    committing=true;await client.query('COMMIT');
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    if(!committing)for(const file of created)await fs.rm(file,{force:true}).catch(()=>{});
    throw error;
  }finally{await client.release();}
}
