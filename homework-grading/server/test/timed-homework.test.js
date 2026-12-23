import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectManifest,parseTimedFilename,normalizeUploadFilename,mountTimedHomework,
  resolvedTimedGrouping} from '../src/timed-homework.js';
import {buildClassSchema,rewriteImages} from '../src/class-workspaces.js';
import {compositionRubricForGrade,normalizeCompositionScore} from '../src/composition-rubric.js';
import {normalizeTimedRubric} from '../src/timed-rubric.js';
import {readFileSync} from 'node:fs';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

const hash='a'.repeat(64);
const entry=(name,size=1024)=>({fileName:name,size,sha256:hash});
const rows=value=>({rows:value,rowCount:value.length});
const batch='11111111-1111-4111-8111-111111111111';
const group='22222222-2222-4222-8222-222222222222';
const teacher='33333333-3333-4333-8333-333333333333';
const student='44444444-4444-4444-8444-444444444444';
const school='55555555-5555-4555-8555-555555555555';
const klass='66666666-6666-4666-8666-666666666666';
const app=()=>({routes:new Map(),get(route,...handlers){this.routes.set('GET '+route,handlers.at(-1));},
  post(route,...handlers){this.routes.set('POST '+route,handlers.at(-1));},
  patch(route,...handlers){this.routes.set('PATCH '+route,handlers.at(-1));},
  delete(route,...handlers){this.routes.set('DELETE '+route,handlers.at(-1));}});
const response=()=>({statusCode:200,status(value){this.statusCode=value;return this;},json(value){this.body=value;return this;}});

test('后续可靠页码与缺页计零结果消除分组阶段的错误缺页警告',()=>{
  const grouping={warning:'仅拍到第1至5页和第7页，缺少第6页，无法核对完整页序。',
    pageIndices:[1,2,3,4,5],confidence:.92};
  const report={pages:[1,2,3,4,7].map(printedPage=>({printedPage,printedTotal:7})),
    missingPrintedPages:[5,6],missingPageScoring:{complete:true,printedPages:[5,6]}};
  const result=resolvedTimedGrouping(grouping,report);
  assert.equal(result.warning,'');
  assert.equal(result.resolution,'printed_pages_verified');
  assert.equal(result.resolvedWarning,grouping.warning);
  assert.equal(grouping.warning.includes('缺少第6页'),true);
  assert.equal(resolvedTimedGrouping({...grouping,
    warning:'缺少同一份试卷的第5、6页，当前段内无法核对这两页归属。'},report).warning,'');
  assert.equal(resolvedTimedGrouping({...grouping,
    warning:'第5页作文页未显示姓名栏，归属依据前后页连续性判断。'},report).warning,'');
  assert.equal(resolvedTimedGrouping({...grouping,confidence:.7,
    warning:'当前组缺少第5、6页，无法确认完整页序衔接。'},report).warning,'');
  assert.equal(resolvedTimedGrouping({...grouping,confidence:.7,
    warning:'缺第5、6页，无法确认是否同一份作业。'},report).warning,
    '缺第5、6页，无法确认是否同一份作业。');
  assert.equal(resolvedTimedGrouping(grouping,{...report,missingPrintedPages:[6]}),grouping);
  assert.equal(resolvedTimedGrouping({...grouping,warning:'学生身份不明'},report).warning,'学生身份不明');
  assert.equal(resolvedTimedGrouping({...grouping,confidence:.5},report).warning,grouping.warning);
  assert.match(resolvedTimedGrouping({...grouping,
    warning:'缺少第5、6页；第7页学号不一致'},report).warning,/学号不一致/);
});

test('限时作业文件名仅用于分组，按数值顺序排序并报告缺失序号',()=>{
  assert.deepEqual(parseTimedFilename('限时作业7_2.jpg'),{groupNo:7,sequenceNo:2});
  assert.equal(parseTimedFilename('限时作业7_0.jpg'),null);
  assert.equal(parseTimedFilename('其他7_2.jpg'),null);
  const groups=inspectManifest([entry('限时作业2_10.jpg'),entry('限时作业1_2.jpg'),
    entry('限时作业2_1.jpg'),entry('限时作业1_1.jpg')]);
  assert.deepEqual(groups.map(x=>x.groupNo),[1,2]);
  assert.deepEqual(groups[0].pages.map(x=>x.sequenceNo),[1,2]);
  assert.deepEqual(groups[1].pages.map(x=>x.sequenceNo),[1,10]);
  assert.deepEqual(groups[1].missingSequenceNumbers,[2,3,4,5,6,7,8,9]);
  assert.throws(()=>inspectManifest([entry('限时作业1_1.jpg'),entry('限时作业1_1.png')]),/重复顺序号/);
});

test('限时作业领取可恢复过期任务，运行中可续期而不改变批改结果',async()=>{
  const sql=[];
  const client={query:async(statement)=>{
    sql.push(statement);
    if(statement.includes('SELECT j.id,j.group_id'))return rows([{id:batch,group_id:group}]);
    if(statement.includes('SELECT batch_id,group_no'))return rows([{batch_id:batch,group_no:1}]);
    return rows([]);
  },release(){}};
  const db={connect:async()=>client,query:async(statement)=>{
    sql.push(statement);
    if(statement.includes('SELECT id,file_name,sequence_no'))return rows([{id:group,file_name:'限时作业1_1.jpg',sequence_no:1}]);
    if(statement.includes('UPDATE timed_homework_jobs SET claimed_at'))return rows([{id:batch}]);
    return rows([]);
  }};
  const routes=app();
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([{name:'四年级'}])},rosterClassId:klass,imageDir:'/tmp'});
  const next=response();await routes.routes.get('GET /api/v1/timed-homework/jobs/next')({},next);
  assert.equal(next.body.job.id,batch);
  assert.match(sql.find(text=>text.includes('SELECT j.id,j.group_id')),/COALESCE\(j.claimed_at,j.created_at\)/);
  assert.ok(sql.some(text=>text.includes("SET status='processing',claimed_at=now()")));
  const renewed=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/heartbeat')(
    {params:{id:batch}},renewed);
  assert.deepEqual(renewed.body,{ok:true});
  const invalid=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/heartbeat')(
    {params:{id:'invalid'}},invalid);
  assert.equal(invalid.statusCode,404);
});

test('班级私有 schema 不包含家长端全局表，包含限时作业表',()=>{
  const source=readFileSync(new URL('../src/schema.sql',import.meta.url),'utf8');
  const schema=buildClassSchema(source);
  assert.match(schema,/CREATE TABLE IF NOT EXISTS timed_homework_jobs/);
  assert.doesNotMatch(schema,/CREATE TABLE IF NOT EXISTS parent_devices/);
  assert.doesNotMatch(schema,/CREATE TABLE IF NOT EXISTS organization_users/);
});

test('限时作业原图地址重写为需教师权限的班级路由',()=>{
  const id='77777777-7777-4777-8777-777777777777';
  const rewritten=rewriteImages({photos:[{imageUrl:'/grading-api/api/v1/timed-homework/photos/'+id+'/image',
    markedImageUrl:'/grading-api/api/v1/timed-homework/photos/'+id+'/marked'}]},klass);
  assert.equal(rewritten.photos[0].imageUrl,'/grading-api/api/v1/classes/'+klass+'/timed-homework/photos/'+id+'/image');
  assert.equal(rewritten.photos[0].markedImageUrl,'/grading-api/api/v1/classes/'+klass+'/timed-homework/photos/'+id+'/marked');
  assert.equal(rewriteImages({blankPaper:{fileUrl:'/grading-api/api/v1/timed-homework/blank-papers/'+id+'/file'}},klass)
    .blankPaper.fileUrl,'/grading-api/api/v1/classes/'+klass+'/timed-homework/blank-papers/'+id+'/file');
  assert.equal(rewriteImages({references:[{imageUrl:'/grading-api/api/v1/timed-homework/references/'+id+'/image'}]},klass)
    .references[0].imageUrl,'/grading-api/api/v1/classes/'+klass+'/timed-homework/references/'+id+'/image');
});

test('四年级复制六年级作文标准，保持独立标准编号和相同分值',()=>{
  const fourth=compositionRubricForGrade('四年级');
  const rubric=compositionRubricForGrade('六年级');assert.equal(rubric.total,40);
  assert.equal(fourth.id,'grade4-composition-40');
  assert.deepEqual(fourth.dimensions,rubric.dimensions);
  assert.equal(compositionRubricForGrade('三年级'),null);
  assert.deepEqual(normalizeCompositionScore({content:12,structure:6,language:9,handwriting:3},rubric),
    {content:12,structure:6,language:9,handwriting:3,total:30,band:'二等'});
  assert.equal(normalizeCompositionScore({content:17,structure:6,language:9,handwriting:3},rubric),null);
});

test('删除批次只移走本教师该批次原图和级联记录，其他批次原图保留',async()=>{
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-timed-delete-'));
  const own=path.join(temporary,'timed-'+batch+'.jpg'),other=path.join(temporary,'timed-'+group+'.jpg');
  await fs.writeFile(own,'own');await fs.writeFile(other,'other');
  let deleted=false,deletedSql='';
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT id FROM timed_homework_batches'))return rows(args[1]===teacher?[{id:batch}]:[]);
    if(sql.includes('SELECT image_file FROM timed_homework_photos'))return rows([{image_file:own}]);
    if(sql.startsWith('DELETE FROM timed_homework_batches')){deleted=true;deletedSql=sql;return rows([]);}
    return rows([]);
  },release(){}};
  const routes=app();mountTimedHomework(routes,{db:{connect:async()=>client,query:async()=>rows([])},rosterDb:{},rosterClassId:klass,imageDir:temporary});
  const handler=routes.routes.get('DELETE /api/v1/timed-homework/batches/:id');
  try{
    const denied=response();await handler({params:{id:batch},teacherId:student},denied);
    assert.equal(denied.statusCode,404);assert.equal(deleted,false);assert.equal((await fs.readFile(own,'utf8')),'own');
    const allowed=response();await handler({params:{id:batch},teacherId:teacher},allowed);
    assert.equal(allowed.statusCode,200);assert.equal(deleted,true);
    assert.match(deletedSql,/WHERE id=\$1 AND created_by=\$2/);
    await assert.rejects(fs.stat(own),{code:'ENOENT'});
    assert.equal((await fs.readFile(other,'utf8')),'other');
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
});

test('限时作业查询按日期、题目及本班学生过滤并分页',async()=>{
  const calls=[];
  const db={query:async(sql,args=[])=>{calls.push({sql,args});
    if(sql.includes('SELECT count(*)::int AS n'))return rows([{n:1}]);
    return rows([{id:batch,status:'ready',created_at:'2026-12-02T00:00:00Z',updated_at:'2026-12-02T00:00:00Z',
      manifest:[{groupNo:1}],paper_title:'单元练习',student_id:student,incomplete_result:false}]);
  }};
  const rosterDb={query:async(sql,args)=>{assert.match(sql,/class_id=\$1/);assert.equal(args[0],klass);return rows([{id:student}]);}};
  const routes=app();mountTimedHomework(routes,{db,rosterDb,rosterClassId:klass,imageDir:'/tmp'});
  const res=response();await routes.routes.get('GET /api/v1/timed-homework/batches')({teacherId:teacher,
    query:{date:'2026-12-02',title:'单元',studentName:'姓名',studentNumber:'14',page:'1'}},res);
  assert.equal(res.statusCode,200);assert.equal(res.body.total,1);assert.equal(res.body.batches[0].paperTitle,'单元练习');
  assert.deepEqual(calls[0].args.slice(0,6),[teacher,'2026-12-02','单元','姓名','14',[student]]);
  assert.match(calls[0].sql,/paper_title/);
  assert.match(calls[1].sql,/b\.subject_code=\$7/);
  assert.equal(calls[0].args[6],'chinese');
  assert.match(calls[1].sql,/LIMIT \$8 OFFSET \$9/);
  assert.doesNotMatch(calls[1].sql,/g\.final_score IS NULL/);
  const invalid=response();await routes.routes.get('GET /api/v1/timed-homework/batches')({teacherId:teacher,query:{date:'2026-02-30'}},invalid);
  assert.equal(invalid.statusCode,422);
});

test('限时作业逐份查询返回每个学生分组，且仍按本教师和本班过滤',async()=>{
  const calls=[];
  const db={query:async(sql,args=[])=>{calls.push({sql,args});
    if(sql.includes('SELECT count(*)::int AS n'))return rows([{n:1}]);
    return rows([{id:group,batch_id:batch,group_no:2,paper_title:'单元练习',status:'ready',student_id:student,
      identity_decision:{name:'匿名学生',number:'14'},final_score:'89.00',created_at:'2026-12-02T00:00:00Z',incomplete_result:false}]);
  }};
  const routes=app();mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([{id:student}])},rosterClassId:klass,imageDir:'/tmp'});
  const res=response();await routes.routes.get('GET /api/v1/timed-homework/groups/search')({teacherId:teacher,
    query:{batchId:batch,date:'2026-12-02',title:'单元',studentName:'匿名',studentNumber:'14'}},res);
  assert.equal(res.statusCode,200);assert.equal(res.body.total,1);
  assert.equal(res.body.items[0].id,group);assert.equal(res.body.items[0].batchId,batch);
  assert.doesNotMatch(calls[1].sql,/g\.final_score IS NULL/);
  assert.equal(res.body.items[0].studentNumber,'14');
  assert.match(calls[0].sql,/JOIN timed_homework_batches b ON b.id=g.batch_id/);
  assert.match(calls[0].sql,/b.created_by=\$1/);
  assert.match(calls[0].sql,/b\.id=\$7::uuid/);
  assert.equal(calls[0].args[6],batch);
  assert.match(calls[1].sql,/b\.subject_code=\$8/);
  assert.equal(calls[0].args[7],'chinese');
  assert.match(calls[1].sql,/ORDER BY b.created_at DESC,g.group_no,g.id LIMIT \$9 OFFSET \$10/);
  const invalid=response();await routes.routes.get('GET /api/v1/timed-homework/groups/search')({teacherId:teacher,
    query:{batchId:'not-a-uuid'}},invalid);
  assert.equal(invalid.statusCode,422);
});

test('多选删除只移走所选学生作业，保留同批其他分组',async()=>{
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-timed-bulk-'));
  const own=path.join(temporary,'timed-'+batch+'.jpg'),other=path.join(temporary,'timed-'+student+'.jpg');
  await fs.writeFile(own,'image');await fs.writeFile(other,'other');
  const statements=[];let active=false;
  const client={query:async(sql,args=[])=>{statements.push(sql);
    if(sql.includes('SELECT g.id,g.batch_id,g.group_no'))return rows([{id:group,batch_id:batch,group_no:1}]);
    if(sql.startsWith('SELECT id,status,manifest FROM timed_homework_batches'))return rows([{id:batch,status:active?'processing':'ready',manifest:[{groupNo:1},{groupNo:2}]}]);
    if(sql.startsWith('SELECT id,batch_id,group_no,status FROM timed_homework_groups'))return rows([
      {id:group,batch_id:batch,group_no:1,status:'ready'},{id:student,batch_id:batch,group_no:2,status:'ready'}]);
    if(sql.startsWith('SELECT image_file'))return rows([{image_file:own}]);
    if(sql.startsWith('UPDATE timed_homework_batches')){assert.deepEqual(JSON.parse(args[1]),[{groupNo:2}]);return rows([]);}
    return rows([]);
  },release(){}};
  const routes=app();mountTimedHomework(routes,{db:{connect:async()=>client},rosterDb:{},rosterClassId:klass,imageDir:temporary});
  const handler=routes.routes.get('POST /api/v1/timed-homework/groups/bulk-delete');
  try{
    active=true;const blocked=response();await handler({body:{ids:[group]},teacherId:teacher},blocked);
    assert.equal(blocked.statusCode,409);assert.equal(statements.at(-1),'ROLLBACK');
    assert.equal((await fs.readFile(own,'utf8')),'image');
    statements.length=0;active=false;
    const allowed=response();await handler({body:{ids:[group]},teacherId:teacher},allowed);
    assert.equal(allowed.statusCode,200);assert.equal(allowed.body.deleted,1);
    assert.ok(statements.some(sql=>sql.startsWith('DELETE FROM timed_homework_groups WHERE id=ANY')));
    assert.ok(statements.some(sql=>sql.startsWith('UPDATE timed_homework_batches SET manifest=')));
    assert.equal(statements.some(sql=>sql.startsWith('DELETE FROM timed_homework_batches WHERE id=ANY')),false);
    assert.equal(statements.at(-1),'COMMIT');await assert.rejects(fs.stat(own),{code:'ENOENT'});
    assert.equal((await fs.readFile(other,'utf8')),'other');
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
});

test('删除批次最后一份作业时级联清理批次与共用评分标准',async()=>{
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-timed-last-group-'));
  const reference=path.join(temporary,'timed-ref-'+batch+'.pdf');await fs.writeFile(reference,'reference');
  const statements=[];
  const client={query:async(sql)=>{statements.push(sql);
    if(sql.includes('SELECT g.id,g.batch_id,g.group_no'))return rows([{id:group,batch_id:batch,group_no:1}]);
    if(sql.startsWith('SELECT id,status,manifest FROM timed_homework_batches'))return rows([{id:batch,status:'ready',manifest:[{groupNo:1}]}]);
    if(sql.startsWith('SELECT id,batch_id,group_no,status FROM timed_homework_groups'))return rows([{id:group,batch_id:batch,group_no:1,status:'ready'}]);
    if(sql.startsWith('SELECT source_file FROM timed_homework_references'))return rows([{source_file:reference}]);
    if(sql.startsWith('SELECT source_file FROM timed_homework_blank_papers'))return rows([]);
    return rows([]);
  },release(){}};
  const routes=app();mountTimedHomework(routes,{db:{connect:async()=>client},rosterDb:{},rosterClassId:klass,imageDir:temporary});
  try{
    const res=response();await routes.routes.get('POST /api/v1/timed-homework/groups/bulk-delete')({body:{ids:[group]},teacherId:teacher},res);
    assert.equal(res.statusCode,200);assert.equal(res.body.referenceCount,1);
    assert.ok(statements.some(sql=>sql.startsWith('DELETE FROM timed_homework_batches WHERE id=ANY')));
    await assert.rejects(fs.stat(reference),{code:'ENOENT'});
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
});

test('私有原图仅批次创建教师可读，缺失文件返回具体原因',async()=>{
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-timed-image-'));
  const file=path.join(temporary,'timed-'+batch+'.jpg');await fs.writeFile(file,'image bytes');
  const photo=group,routes=app();
  const db={query:async sql=>sql.includes('SELECT p.image_file')?rows([{image_file:file,mime_type:'image/jpeg',created_by:teacher}]):rows([])};
  mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:temporary});
  const handler=routes.routes.get('GET /api/v1/timed-homework/photos/:id/image');
  const res=()=>({...response(),headers:{},set(k,v){this.headers[k]=v;return this;},type(v){this.mime=v;return this;},send(v){this.bytes=v;return this;}});
  try{
    const denied=res();await handler({params:{id:photo},teacherId:student,isWorker:false},denied);
    assert.equal(denied.statusCode,404);assert.equal(denied.bytes,undefined);
    const allowed=res();await handler({params:{id:photo},teacherId:teacher,isWorker:false},allowed);
    assert.equal(allowed.statusCode,200);assert.equal(allowed.mime,'image/jpeg');
    assert.equal(allowed.headers['Cache-Control'],'private, no-store');assert.equal(allowed.bytes.toString(),'image bytes');
    await fs.unlink(file);const missing=res();await handler({params:{id:photo},teacherId:teacher,isWorker:false},missing);
    assert.equal(missing.statusCode,404);assert.match(missing.body.error,/原图文件缺失/);
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
});

test('教师查看原图可临时旋转，源文件及非法角度保持受控',async()=>{
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-timed-rotation-'));
  const file=path.join(temporary,'timed-'+batch+'.jpg');
  const image=await sharp({create:{width:30,height:50,channels:3,background:'#ffffff'}}).jpeg().toBuffer();
  await fs.writeFile(file,image);
  const routes=app(),db={query:async()=>rows([{image_file:file,mime_type:'image/jpeg',created_by:teacher}])};
  mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:temporary});
  const handler=routes.routes.get('GET /api/v1/timed-homework/photos/:id/image');
  const res=()=>({...response(),set(){return this;},type(value){this.mime=value;return this;},send(value){this.bytes=value;return this;}});
  try{
    const rotated=res();await handler({params:{id:group},query:{rotation:'90'},teacherId:teacher},rotated);
    assert.equal(rotated.statusCode,200);assert.equal(rotated.mime,'png');
    const meta=await sharp(rotated.bytes).metadata();assert.deepEqual([meta.width,meta.height],[50,30]);
    assert.deepEqual(await fs.readFile(file),image,'临时查看不得更改上传原图');
    const invalid=res();await handler({params:{id:group},query:{rotation:'45'},teacherId:teacher},invalid);
    assert.equal(invalid.statusCode,422);
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
});

test('名册搜索按学号或姓名筛选，同名仍保留多个带学号候选',()=>{
  const source=readFileSync(new URL('../../../网站/src/grading/roster-search.js',import.meta.url),'utf8');
  const window={};
  // This component exposes a pure filter as well as its browser UI.
  const students=[{id:'1',number:'02',name:'匿名同名'},{id:'2',number:'12',name:'匿名同名'},
    {id:'3',number:'3',name:'匿名甲'}];
  const run=new Function('window',source+'\nreturn window.WswyRosterSearch;');
  const {filter,sort}=run(window);
  assert.deepEqual(filter(students,'12').map(x=>x.id),['2']);
  assert.deepEqual(filter(students,'同名').map(x=>x.id),['1','2']);
  assert.deepEqual(filter(students,'不存在'),[]);
  const shuffled=['20','2','19','10','1','3','9'].map((number,index)=>({id:String(index),number,name:'学生'}));
  assert.deepEqual(sort(shuffled).map(x=>x.number),['1','2','3','9','10','19','20']);
  assert.deepEqual(filter(shuffled,'').map(x=>x.number),['1','2','3','9','10','19','20']);
  assert.deepEqual(sort([{number:'A2'},{number:''},{number:'02'},{number:'2'}]).map(x=>x.number),['02','2','A2','']);
});

test('中文上传名可从 multipart 的 Latin-1 形式还原，非法 UUID 被拒绝',async()=>{
  const filename='限时作业1_1.jpg';
  assert.equal(normalizeUploadFilename(Buffer.from(filename).toString('latin1')),filename);
  const routes=app();
  mountTimedHomework(routes,{db:{query:async()=>rows([])},rosterDb:{},rosterClassId:klass,imageDir:'/tmp'});
  const res=response();
  await routes.routes.get('GET /api/v1/timed-homework/batches/:id')(
    {params:{id:'11111111-1111-4111-8111-not-a-real-uuid'},teacherId:teacher},res);
  assert.equal(res.statusCode,404);
});

test('相同原图重传返回已保存，照片字节保持原样并阻止批次外文件',async()=>{
  const image=await sharp({create:{width:12,height:8,channels:3,background:'#fff'}}).jpeg().toBuffer();
  const sha256=crypto.createHash('sha256').update(image).digest('hex');
  const filename='限时作业1_1.jpg',fileNameLatin=Buffer.from(filename).toString('latin1');
  const manifest=[{groupNo:1,sequenceNo:1,fileName:filename,size:image.length,sha256}];
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-timed-upload-'));
  let existing=null;
  const db={
    query:async(sql,args)=>{
      if(sql.includes('FROM timed_homework_batches WHERE id='))return rows([{id:batch,created_by:teacher,manifest,status:'uploading'}]);
      if(sql.includes('FROM timed_homework_photos WHERE batch_id='))return rows(existing?[existing]:[]);
      if(sql.includes('SELECT id FROM timed_homework_groups'))return rows([{id:group}]);
      if(sql.includes('INSERT INTO timed_homework_photos')){existing={id:args[0],sha256};return rows([]);}
      return rows([]);
    }
  };
  const routes=app();mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:temporary});
  const handler=routes.routes.get('POST /api/v1/timed-homework/batches/:id/photos');
  try{
    const request={params:{id:batch},teacherId:teacher,file:{originalname:fileNameLatin,buffer:image,size:image.length}};
    const first=response();await handler(request,first);
    assert.equal(first.statusCode,201);assert.equal(first.body.alreadyUploaded,false);
    const names=(await fs.readdir(temporary)).sort();
    assert.deepEqual(names,['timed-'+first.body.id+'.jpg','timed-'+first.body.id+'.jpg.views']);
    assert.deepEqual(await fs.readdir(path.join(temporary,names[1])),['sheet-v1-y.json']);
    assert.deepEqual(await fs.readFile(path.join(temporary,names[0])),image);
    const second=response();await handler(request,second);
    assert.equal(second.statusCode,200);assert.equal(second.body.alreadyUploaded,true);
    const mini=response();await handler({...request,body:{fileName:filename},file:{...request.file,originalname:'wx-temp-file'}},mini);
    assert.equal(mini.statusCode,200);assert.equal(mini.body.alreadyUploaded,true);
    assert.deepEqual((await fs.readdir(temporary)).sort(),names);
    const wrong=response();await handler({...request,file:{...request.file,originalname:'限时作业2_1.jpg'}},wrong);
    assert.equal(wrong.statusCode,422);
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
});

test('限时作业不能将不在当前班级名册的学生确认为身份',async()=>{
  const routes=app(),db={query:async sql=>sql.includes('FROM timed_homework_groups g')?rows([{id:group,batch_id:batch,analysis:{identity:{}}}]):rows([])};
  const rosterDb={query:async()=>rows([])};
  mountTimedHomework(routes,{db,rosterDb,rosterClassId:klass,imageDir:'/tmp'});
  const res=response(),handler=routes.routes.get('PATCH /api/v1/timed-homework/groups/:id/identity');
  await handler({params:{id:group},teacherId:teacher,organizationId:school,body:{studentId:student}},res);
  assert.equal(res.statusCode,403);
  assert.match(res.body.error,/本班名册/);
});

test('教师下拉选择本班学生后保存身份并撤销旧审定状态',async()=>{
  const routes=app(),statements=[];
  const client={query:async(sql,args=[])=>{statements.push([sql,args]);return rows(sql.includes('RETURNING edit_version')?[{edit_version:2}]:[]);},release(){}};
  const db={query:async sql=>sql.includes('FROM timed_homework_groups g')?
    rows([{id:group,batch_id:batch,status:'reviewed',analysis:{identity:{autoSuggestion:null}}}]):rows([]),
    connect:async()=>client};
  const rosterDb={query:async()=>rows([{id:student,display_name:'测试学生',student_number:'25'}])};
  mountTimedHomework(routes,{db,rosterDb,rosterClassId:klass,imageDir:'/tmp'});
  const res=response(),handler=routes.routes.get('PATCH /api/v1/timed-homework/groups/:id/identity');
  await handler({params:{id:group},teacherId:teacher,organizationId:school,
    body:{studentId:student,note:'教师从下拉框选择'}},res);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.identityDecision.studentId,student);
  assert.equal(res.body.identityDecision.source,'teacher');
  assert.ok(statements.some(([sql,args])=>sql.includes("status=CASE WHEN status='reviewed' THEN 'ready'")&&args[1]===student));
});

test('名册候选按填涂优先，只有明确的手写学号字段才能进入备用匹配',async()=>{
  const routes=app();
  let saved=null,decision=null;
  const client={query:async(sql,args)=>{
    if(sql.includes('UPDATE timed_homework_groups SET analysis=')){
      saved=JSON.parse(args[1]);decision=args[3]?JSON.parse(args[3]):null;
    }
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'ready'}]);
    return rows([]);
  },release(){}};
  const db={connect:async()=>client,query:async sql=>{
    if(sql.includes('SELECT group_id,status FROM timed_homework_jobs'))return rows([{group_id:group,status:'processing'}]);
    return rows([]);
  }};
  const rosterDb={query:async sql=>sql.includes('SELECT g.name')?rows([{name:'四年级'}]):
    rows([{id:student,student_number:'14',display_name:'匿名学生'}])};
  mountTimedHomework(routes,{db,rosterDb,rosterClassId:klass,imageDir:'/tmp'});
  const handler=routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result');
  const report=(filled,r1,r2,conflict=false)=>({pages:[],confirmedErrors:[],pendingItems:[],
    identity:{filledStudentNumber:filled,region1:r1,region2:r2,conflict}});
  const send=async reportValue=>{const res=response();await handler({params:{id:batch},body:{report:reportValue}},res);assert.equal(res.statusCode,200);return saved.identity.autoSuggestion;};
  assert.equal((await send(report('14',{studentNumber:'14',classValue:'四4班'},{studentNumber:'15',classValue:'五4班'}))).studentId,student);
  assert.equal(saved.scoring.compositionScore,null);
  assert.equal(saved.scoring.suggestedScore,null);
  assert.match(saved.scoring.missingBasis,/作文内容或评分依据不足/);
  assert.equal(await send(report('',{studentNumber:'14',classValue:'四4班'},{studentNumber:'14',classValue:'四4班'})),null);
  assert.equal(await send(report('',{studentNumber:''},{studentNumber:'14'})),null);
  assert.equal(await send(report('14',{studentNumber:'14'},{studentNumber:''},true)),null);
  const handwritten=report('',{studentNumber:'14'},{studentNumber:''});
  handwritten.identity.handwrittenStudentNumber='14';
  handwritten.identity.numberSource='handwritten';
  assert.equal((await send(handwritten)).studentId,student);
  assert.equal(decision.source,'handwritten_number');
  assert.deepEqual(decision.evidence,{handwrittenStudentNumber:'14'});
  const ambiguous=report('14',{studentNumber:'14'},{studentNumber:''});
  ambiguous.identity.handwrittenStudentNumber='15';
  ambiguous.identity.numberSource='handwritten';
  assert.equal(await send(ambiguous),null);
});

test('填涂学号唯一匹配时自动关联学生，并按作业页题保存逐题分数',async()=>{
  const routes=app(),updates=[],scores=[];
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'ready'}]);
    if(sql.includes('UPDATE timed_homework_groups SET analysis=')){assert.match(sql,/status='ready'/);updates.push(args);}
    if(sql.includes('INSERT INTO timed_homework_question_scores'))scores.push(args);
    return rows([]);
  },release(){}};
  const db={connect:async()=>client,query:async sql=>{
    if(sql.includes('SELECT group_id,status FROM timed_homework_jobs'))return rows([{group_id:group,status:'processing'}]);
    if(sql.includes('SELECT g.batch_id,b.canonical_rubric,b.subject_code')&&sql.includes('FROM timed_homework_groups g'))return rows([{batch_id:batch,canonical_rubric:null,subject_code:'chinese'}]);
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{query:async sql=>sql.includes('organization_grades')?rows([{name:'四年级'}]):rows([{id:student,student_number:'14',display_name:'匿名学生'}])},
    rosterClassId:klass,imageDir:'/tmp'});
  const report={pages:[{sequenceNo:1,questions:[{number:'1',studentAnswer:'A'},{number:'2',studentAnswer:'开头描写春天，结尾呼应主题。'}]}],
    confirmedErrors:[],pendingItems:[],identity:{filledStudentNumber:'14',region1:{},region2:{},conflict:false},
    questionScores:[{sequenceNo:1,questionIndex:0,maxScore:2,awardedScore:2,isComposition:false,category:'语言基础类',needsReview:false},
      {sequenceNo:1,questionIndex:1,studentAnswer:'开头描写春天，结尾呼应主题。',maxScore:20,awardedScore:10,isComposition:true,category:'表达类',needsReview:false,
        marginalNotes:[{excerpt:'开头',comment:'开头有趣'},{excerpt:'结尾',comment:'结尾呼应主题'}]}]};
  const res=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result')(
    {params:{id:batch},body:{report}},res);
  assert.equal(res.statusCode,200);
  assert.equal(JSON.parse(updates[0][3]).source,'filled_number');
  assert.equal(updates[0][2],student);
  assert.equal(JSON.parse(updates[0][1]).scoring.awardedScore,85);
  assert.equal(JSON.parse(updates[0][6]).statistics.find(item=>item.category==='表达类').wrong,1);
  assert.equal(JSON.parse(updates[0][1]).verification.status,'output_incomplete');
  assert.equal(updates[0].length,7);
  assert.equal(updates[0][4],85);
  assert.deepEqual(scores.map(x=>[x[2],x[3],x[8],x[9]]),[[1,0,70,70],[1,1,30,15]]);
  assert.equal(JSON.parse(scores[1][11]).length,2);
});

test('上传 80 分标准后保存 100 分换算结果，并把四类试卷分析关联到该作业',async()=>{
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-timed-analysis-'));
  const imageFile=path.join(temporary,'timed-'+batch+'.jpg');
  await sharp({create:{width:900,height:700,channels:3,background:'#fff'}}).jpeg().toFile(imageFile);
  const document={sourceFile:'标准.pdf',paperTitle:'试卷',totalScore:80,sections:[],unresolved:[],questions:[
    {number:'一-1',answer:'甲',analysis:'',criteria:'正确给分',maxScore:20,isComposition:false,category:'语言基础类'},
    {number:'二-1',answer:'乙',analysis:'',criteria:'正确给分',maxScore:30,isComposition:false,category:'阅读类'},
    {number:'五',answer:'开放作文',analysis:'',criteria:'按题意给分',maxScore:30,isComposition:true,category:'表达类'}]};
  const rubric=normalizeTimedRubric({version:1,documents:[document],issues:[]},[{fileName:'标准.pdf',text:'原文'}]);
  const updates=[];
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'reviewed'}]);
    if(sql.includes('UPDATE timed_homework_groups SET analysis='))updates.push({sql,args});
    return rows([]);
  },release(){}};
  const db={connect:async()=>client,query:async sql=>{
    if(sql.includes('SELECT group_id,status FROM timed_homework_jobs'))return rows([{group_id:group,status:'processing'}]);
    if(sql.includes('SELECT g.batch_id,b.canonical_rubric'))return rows([{batch_id:batch,canonical_rubric:rubric}]);
    if(sql.includes('SELECT id FROM timed_homework_references'))return rows([{id:batch}]);
    if(sql.includes('SELECT image_file,sequence_no FROM timed_homework_photos'))return rows([{image_file:imageFile,sequence_no:1}]);
    return rows([]);
  }};
  const routes=app();mountTimedHomework(routes,{db,
    rosterDb:{query:async sql=>sql.includes('organization_grades')?rows([{name:'四年级'}]):rows([{id:student,student_number:'14',display_name:'匿名学生'}])},
    rosterClassId:klass,imageDir:temporary});
  const report={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[
    {number:'一-1',studentAnswer:'甲'},{number:'二-1',studentAnswer:'乙'},
    {number:'五',prompt:'作文',studentAnswer:'春天来了，我看见花开。'}]}],
    confirmedErrors:[],pendingItems:[],identity:{filledStudentNumber:'14',conflict:false},
    questionScores:[
      {sequenceNo:1,questionIndex:0,maxScore:20,awardedScore:20,needsReview:false,studentAnswer:'甲',referenceAnswer:'甲'},
      {sequenceNo:1,questionIndex:1,maxScore:30,awardedScore:30,needsReview:false,studentAnswer:'乙',referenceAnswer:'乙'},
      {sequenceNo:1,questionIndex:2,maxScore:30,awardedScore:30,needsReview:false,isComposition:true,
        studentAnswer:'春天来了，我看见花开。',referenceAnswer:'开放作文',marginalNotes:[
          {excerpt:'春天来了',comment:'开头清楚'},{excerpt:'我看见花开',comment:'观察具体'}]}],answerMarks:[]};
  try{
    const res=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result')(
      {params:{id:batch},body:{report}},res);
    assert.equal(res.statusCode,200);
    const saved=JSON.parse(updates[0].args[1]);
    assert.equal(saved.scoring.fullScore,100);
    assert.deepEqual(saved.questionScores.map(row=>row.maxScore),[28,42,30]);
    assert.equal(saved.paperAnalysis.statistics.reduce((sum,item)=>sum+item.count,0),3);
    assert.match(saved.paperAnalysis.text,/优势点.*作文30\/30分.*薄弱点.*改进措施/s);
    assert.ok(saved.paperAnalysis.text.length<=100);
    assert.equal(JSON.parse(updates[0].args[6]).text,saved.paperAnalysis.text);
    assert.match(updates[0].sql,/status='ready'/);
    assert.match(updates[0].sql,/reviewed_at=NULL,review_source=NULL/);
    assert.equal(saved.verification.status,'output_incomplete');
    assert.equal(saved.verification.beforeLocation,'ready_for_teacher');
    assert.equal(saved.locationGaps.length,3);
    assert.equal(saved.scoring.awardedScore,100);
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
});

test('限时作业逐题得分和原图渲染通过后提交教师审核',async()=>{
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-timed-system-review-'));
  const imageFile=path.join(temporary,'timed-'+batch+'.jpg');
  await sharp({create:{width:900,height:700,channels:3,background:'#fff'}}).jpeg().toFile(imageFile);
  const rubric={version:1,documents:[{paperTitle:'试卷',questions:[
    {number:'一1',maxScore:2,answer:'正确答案',criteria:'答对给 2 分'}]}],issues:[]};
  const updates=[];
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'reviewed'}]);
    if(sql.includes('UPDATE timed_homework_groups SET analysis='))updates.push({sql,args});
    return rows([]);
  },release(){}};
  const db={connect:async()=>client,query:async sql=>{
    if(sql.includes('SELECT group_id,status FROM timed_homework_jobs'))return rows([{group_id:group,status:'processing'}]);
    if(sql.includes('SELECT g.batch_id,b.canonical_rubric'))return rows([{batch_id:batch,canonical_rubric:rubric}]);
    if(sql.includes('SELECT id FROM timed_homework_references'))return rows([{id:batch}]);
    if(sql.includes('SELECT image_file,sequence_no FROM timed_homework_photos'))return rows([{image_file:imageFile,sequence_no:1}]);
    return rows([]);
  }};
  const rosterDb={query:async()=>rows([{id:student,student_number:'14',display_name:'匿名学生'}])};
  const routes=app();mountTimedHomework(routes,{db,rosterDb,rosterClassId:klass,imageDir:temporary});
  const report={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[{number:'一、1.',studentAnswer:'正确答案'}]}],
    confirmedErrors:[],pendingItems:[],identity:{filledStudentNumber:'14',conflict:false},
    questionScores:[{sequenceNo:1,questionIndex:0,maxScore:2,awardedScore:2,needsReview:false,
      questionNumber:'一、1.',answerRegion:{x:.2,y:.3,w:.12,h:.07,confidence:.95},
      studentAnswer:'正确答案',referenceAnswer:'正确答案'}],answerMarks:[]};
  try{
    const res=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result')(
      {params:{id:batch},body:{report}},res);
    assert.equal(res.statusCode,200);
    assert.match(updates[0].sql,/status='ready'/);
    assert.match(updates[0].sql,/reviewed_at=NULL,review_source=NULL/);
    assert.equal(JSON.parse(updates[0].args[1]).verification.status,'ready_for_teacher');
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
});

test('缺末页作文已在前页计零时仍记录缺页处理完成',async()=>{
  const routes=app(),updates=[];
  const rubric=normalizeTimedRubric({version:1,documents:[{sourceFile:'标准.pdf',paperTitle:'试卷',totalScore:100,
    sections:[],unresolved:[],questions:[
    {number:'一1',maxScore:70,answer:'参考答案',category:'语言基础类'},
    {number:'五',maxScore:30,answer:'作文要求',isComposition:true,category:'表达类'}]}],issues:[]},
    [{fileName:'标准.pdf',text:'原文'}]);
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'ready'}]);
    if(sql.includes('UPDATE timed_homework_groups SET analysis='))updates.push(args);
    return rows([]);
  },release(){}};
  const db={connect:async()=>client,query:async sql=>{
    if(sql.includes('SELECT group_id,status FROM timed_homework_jobs'))return rows([{group_id:group,status:'processing'}]);
    if(sql.includes('SELECT g.batch_id,b.canonical_rubric'))return rows([{batch_id:batch,canonical_rubric:rubric}]);
    if(sql.includes('SELECT id FROM timed_homework_references'))return rows([{id:batch}]);
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([])},rosterClassId:klass,imageDir:'/tmp'});
  const report={paperTitle:'试卷',missingPrintedPages:[7],pages:[
    {sequenceNo:1,printedPage:1,questions:[{number:'一1',studentAnswer:'已答'}]},
    {sequenceNo:6,printedPage:6,questions:[{number:'五',studentAnswer:'未填写'}]}],
    confirmedErrors:[],pendingItems:[],identity:{filledStudentNumber:'',conflict:false},
    questionScores:[{sequenceNo:1,questionIndex:0,questionNumber:'一1',maxScore:70,
      awardedScore:60,studentAnswer:'已答',referenceAnswer:'参考答案',category:'语言基础类',needsReview:false},
      {sequenceNo:6,questionIndex:0,questionNumber:'五',maxScore:30,awardedScore:0,
        studentAnswer:'未填写',referenceAnswer:'作文要求',isComposition:true,category:'表达类',needsReview:false}]};
  const res=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result')(
    {params:{id:batch},body:{report:structuredClone(report)}},res);
  assert.equal(res.statusCode,200);
  const saved=JSON.parse(updates[0][1]);
  assert.deepEqual(saved.missingPageScoring,{printedPages:[7],questionNumbers:[],complete:true});
  assert.equal(saved.scoring.fullScore,100);
  assert.equal(saved.scoring.awardedScore,60);
  assert.equal(saved.scoringIssues.length,0);
});

test('待核综合题的独立订正位置可保存，评分状态保持待核',async()=>{
  const routes=app(),scores=[],updates=[];
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'ready'}]);
    if(sql.includes('INSERT INTO timed_homework_question_scores'))scores.push(args);
    if(sql.includes('UPDATE timed_homework_groups SET analysis='))updates.push(args);
    return rows([]);
  },release(){}};
  const db={connect:async()=>client,query:async sql=>{
    if(sql.includes('SELECT group_id,status FROM timed_homework_jobs'))return rows([{group_id:group,status:'processing'}]);
    if(sql.includes('SELECT g.batch_id,b.canonical_rubric'))return rows([{batch_id:batch,canonical_rubric:null}]);
    if(sql.includes('SELECT id FROM timed_homework_references'))return rows([{id:batch}]);
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([])},rosterClassId:klass,imageDir:'/tmp'});
  const report={pages:[{sequenceNo:1,questions:[{number:'一',studentAnswer:'先查予部，再查8画'}]}],
    confirmedErrors:[],pendingItems:[],identity:{filledStudentNumber:'',conflict:false},
    questionScores:[{sequenceNo:1,questionIndex:0,studentAnswer:'先查予部，再查8画',
      referenceAnswer:'一3：人；10；①；③',maxScore:16,awardedScore:12,needsReview:true}],
    answerMarks:Array.from({length:9},(_,index)=>({sequenceNo:1,questionIndex:0,x:.04+index*.1,y:.5,w:.05,h:.05,confidence:.9,correctAnswer:'人；10'}))};
  const res=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result')(
    {params:{id:batch},body:{report}},res);
  assert.equal(res.statusCode,200);
  assert.equal(scores.length,1);
  assert.equal(scores[0][12],true);
  assert.equal(JSON.parse(scores[0][14]).length,9);
  assert.deepEqual(JSON.parse(scores[0][14])[0],{x:.04,y:.5,w:.05,h:.05,correctAnswer:'人；10'});
  assert.equal(JSON.parse(updates[0][1]).scoring.awardedScore,null);
  assert.deepEqual(JSON.parse(updates[0][1]).outputIssues,[]);
});

test('错题原图定位缺失时右侧旁批仍可生成，预渲染失败单独拦截',async()=>{
  const routes=app(),updates=[];
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'ready'}]);
    if(sql.includes('UPDATE timed_homework_groups SET analysis='))updates.push(args);
    return rows([]);
  },release(){}};
  const db={connect:async()=>client,query:async sql=>{
    if(sql.includes('SELECT group_id,status FROM timed_homework_jobs'))return rows([{group_id:group,status:'processing'}]);
    if(sql.includes('SELECT g.batch_id,b.canonical_rubric'))return rows([{batch_id:batch,canonical_rubric:null}]);
    if(sql.includes('SELECT id FROM timed_homework_references'))return rows([{id:batch}]);
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([])},rosterClassId:klass,imageDir:'/tmp'});
  const report={pages:[{sequenceNo:1,questions:[{number:'1',studentAnswer:'错'}]}],
    confirmedErrors:[],pendingItems:[],identity:{filledStudentNumber:'',conflict:false},
    questionScores:[{sequenceNo:1,questionIndex:0,studentAnswer:'错',referenceAnswer:'对',
      maxScore:2,awardedScore:0,needsReview:false}],answerMarks:[]};
  const res=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result')(
    {params:{id:batch},body:{report}},res);
  assert.equal(res.statusCode,200);
  const saved=JSON.parse(updates[0][1]);
  assert.equal(saved.verification.status,'output_incomplete');
  assert.deepEqual(saved.outputIssues,[]);
});

test('评分已覆盖时旧识别待核不再阻断；原始提示仍保留供追溯',async()=>{
  const routes=app(),updates=[];
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'ready'}]);
    if(sql.includes('UPDATE timed_homework_groups SET analysis='))updates.push(args);
    return rows([]);
  },release(){}};
  const rubric={version:1,documents:[{paperTitle:'试卷',questions:[
    {number:'一1',maxScore:2,answer:'正确答案',criteria:'答对给分'}]}],issues:[]};
  const db={connect:async()=>client,query:async sql=>{
    if(sql.includes('SELECT group_id,status FROM timed_homework_jobs'))return rows([{group_id:group,status:'processing'}]);
    if(sql.includes('SELECT g.batch_id,b.canonical_rubric'))return rows([{batch_id:batch,canonical_rubric:rubric}]);
    if(sql.includes('SELECT id FROM timed_homework_references'))return rows([{id:batch}]);
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([])},rosterClassId:klass,imageDir:'/tmp'});
  const report={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[{number:'一、1.',studentAnswer:'正确答案'}]}],
    confirmedErrors:[],pendingItems:[{sequenceNo:1,questionNumber:'一1',reason:'识别时没有评分标准'}],
    scoringIssues:['已按题目评分，教师可核对'],identity:{filledStudentNumber:'',conflict:false},
    questionScores:[{sequenceNo:1,questionIndex:0,maxScore:2,awardedScore:2,needsReview:false,
      studentAnswer:'正确答案',referenceAnswer:'正确答案'}],answerMarks:[]};
  const res=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result')(
    {params:{id:batch},body:{report}},res);
  assert.equal(res.statusCode,200);
  const saved=JSON.parse(updates[0][1]);
  assert.deepEqual(saved.pendingItems,[]);
  assert.equal(saved.recognitionPendingItems.length,1);
  assert.equal(saved.verification.status,'output_incomplete');
  assert.equal(saved.scoring.awardedScore,2);
});

test('评分项合计与上传标准不一致时，不保存虚假的满分或暂算总分',async()=>{
  const routes=app(),updates=[];
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'ready'}]);
    if(sql.includes('UPDATE timed_homework_groups SET analysis='))updates.push(args);
    return rows([]);
  },release(){}};
  const rubric={version:1,documents:[{paperTitle:'试卷',questions:[
    {number:'四1',maxScore:2,answer:'两个词语',criteria:'合计2分'}]}],issues:[]};
  const db={connect:async()=>client,query:async sql=>{
    if(sql.includes('SELECT group_id,status FROM timed_homework_jobs'))return rows([{group_id:group,status:'processing'}]);
    if(sql.includes('SELECT g.batch_id,b.canonical_rubric'))return rows([{batch_id:batch,canonical_rubric:rubric}]);
    if(sql.includes('SELECT id FROM timed_homework_references'))return rows([{id:batch}]);
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([])},rosterClassId:klass,imageDir:'/tmp'});
  const report={paperTitle:'试卷',pages:[{sequenceNo:1,questions:[
    {number:'四1(1)',studentAnswer:'甲'},{number:'四1(2)',studentAnswer:'乙'}]}],
    confirmedErrors:[],pendingItems:[],identity:{filledStudentNumber:'',conflict:false},
    questionScores:[0,1].map(questionIndex=>({sequenceNo:1,questionIndex,maxScore:2,
      awardedScore:1,needsReview:false,referenceAnswer:'两个词语'})),answerMarks:[]};
  const res=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result')(
    {params:{id:batch},body:{report}},res);
  assert.equal(res.statusCode,200);
  const saved=JSON.parse(updates[0][1]);
  assert.equal(saved.scoring.fullScore,null);
  assert.equal(saved.scoring.provisionalScore,null);
  assert.match(saved.scoringIssues.join('；'),/满分合计 4 分，与评分标准 2 分不一致/);
  assert.equal(saved.verification.status,'output_incomplete');
});

test('总分修改自动保存到本教师作业，保留原逐题识别结果',async()=>{
  const routes=app(),writes=[];let updateSql='';
  const original={pages:[],identity:{filledStudentNumber:'14'},questionScores:[{awardedScore:70}]};
  const db={query:async(sql,args=[])=>{
    if(sql.includes('FROM timed_homework_groups g'))return rows([{id:group,batch_id:batch,analysis:original,edited_result:null}]);
    if(sql.includes('SET final_score=')){writes.push(args);updateSql=sql;return rows([{edit_version:2}]);}
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([])},rosterClassId:klass,imageDir:'/tmp'});
  const handler=routes.routes.get('PATCH /api/v1/timed-homework/groups/:id/total-score');
  const saved=response();await handler({params:{id:group},teacherId:teacher,body:{score:86.5}},saved);
  assert.deepEqual(saved.body,{ok:true,score:86.5,editVersion:2});
  assert.equal(writes[0][1],86.5);
  assert.deepEqual(JSON.parse(writes[0][2]).questionScores,original.questionScores);
  assert.equal(JSON.parse(writes[0][2]).totalScoreOverride.source,'teacher');
  assert.equal(JSON.parse(writes[0][2]).paperAnalysis,null);
  assert.match(updateSql,/reviewed_at=NULL/);
  assert.match(updateSql,/paper_analysis=CASE WHEN paper_analysis->>'source'='teacher' THEN paper_analysis END/);
  assert.match(updateSql,/status=CASE WHEN status='reviewed' THEN 'ready'/);
  const invalid=response();await handler({params:{id:group},teacherId:teacher,body:{score:1000.001}},invalid);
  assert.equal(invalid.statusCode,422);assert.equal(writes.length,1);
});

test('教师提交的待核列表不能抹掉服务端逐题缺口和错题图片缺口',async()=>{
  const original={pages:[{sequenceNo:1}],confirmedErrors:[],pendingItems:[{questionNumber:'一1'}],
    outputIssues:['红叉位置未确定'],scoring:{sourceType:'uploaded_reference'},
    questionScores:[{sequenceNo:1,questionIndex:0,questionNumber:'一1',maxScore:2,awardedScore:null,
      needsReview:true,isComposition:false,studentAnswer:'未辨认',referenceAnswer:'示例答案',basis:'评分标准'}]};
  let saved=null;
  const client={query:async(sql,args=[])=>{
    if(sql.startsWith('UPDATE timed_homework_groups SET edited_result=')){saved=JSON.parse(args[1]);return rows([{edit_version:2}]);}
    if(sql.includes('jsonb_to_recordset'))return {rowCount:JSON.parse(args[1]).length};
    return rows([]);
  },release(){}};
  const db={query:async sql=>sql.includes('FROM timed_homework_groups g')?
    rows([{id:group,batch_id:batch,analysis:original,edited_result:null}]):rows([]),connect:async()=>client};
  const routes=app();mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:'/tmp'});
  const input={...original,pages:[],pendingItems:[],outputIssues:[],questionScores:[{
    sequenceNo:1,questionIndex:0,maxScore:2,awardedScore:null,needsReview:false,studentAnswer:'未辨认'}]};
  const res=response();await routes.routes.get('PATCH /api/v1/timed-homework/groups/:id/review')(
    {params:{id:group},teacherId:teacher,body:{result:input}},res);
  assert.equal(res.statusCode,200);
  assert.equal(saved.pages.length,1);
  assert.equal(saved.outputIssues.length,1);
  assert.equal(saved.pendingItems.length,1);
  assert.equal(saved.scoring.needsReview,true);
});

test('已核实拆分的题目可再次保存，按修订题目而非原始合并行校验',async()=>{
  const merged={pages:[{sequenceNo:1}],scoring:{sourceType:'uploaded_reference'},
    questionScores:[{sequenceNo:1,questionIndex:0,questionNumber:'一、随文拼音字词'}]};
  const fixed={sequenceNo:1,maxScore:2,awardedScore:2,needsReview:false,isComposition:false,
    studentAnswer:'已核作答',referenceAnswer:'参考答案',basis:'原图及评分标准核实'};
  const edited={...structuredClone(merged),questionScores:[
    {...fixed,questionIndex:0,questionNumber:'一-1'},
    {...fixed,questionIndex:1,questionNumber:'一-2',maxScore:8,awardedScore:8}]};
  let saved=null;
  const client={query:async(sql,args=[])=>{
    if(sql.startsWith('UPDATE timed_homework_groups SET edited_result=')){saved=JSON.parse(args[1]);return rows([{edit_version:2}]);}
    if(sql.includes('jsonb_to_recordset'))return {rowCount:JSON.parse(args[1]).length};
    return rows([]);
  },release(){}};
  const db={query:async sql=>sql.includes('FROM timed_homework_groups g')?
    rows([{id:group,batch_id:batch,analysis:merged,edited_result:edited}]):rows([]),
    connect:async()=>client};
  const routes=app();mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:'/tmp'});
  const res=response();await routes.routes.get('PATCH /api/v1/timed-homework/groups/:id/review')(
    {params:{id:group},teacherId:teacher,body:{result:edited}},res);
  assert.equal(res.statusCode,200);
  assert.equal(saved.questionScores.length,2);
  assert.deepEqual(saved.questionScores.map(row=>row.questionNumber),['一-1','一-2']);
  assert.match(saved.paperAnalysis.text,/2道题得满分/);
});

test('教师补标红叉必须在原图界内且正确答案来自该题参考答案，保存后清除图片缺口',async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-mark-review-'));
  const imageFile=path.join(imageDir,'timed-11111111-1111-4111-8111-111111111111.jpg');
  await sharp({create:{width:240,height:320,channels:3,background:'#ffffff'}}).jpeg().toFile(imageFile);
  const original={pages:[{sequenceNo:1}],confirmedErrors:[],pendingItems:[],
    outputIssues:['1 处错题答案尚未生成可信红叉及旁批'],
    scoring:{sourceType:'uploaded_reference'},questionScores:[{sequenceNo:1,questionIndex:0,
      questionNumber:'四-2',maxScore:3,awardedScore:1,needsReview:false,isComposition:false,
      studentAnswer:'错处',referenceAnswer:'正确答案甲；正确答案乙',basis:'评分标准',answerAnchor:null}]};
  let saved=null,anchor=null;
  const client={query:async(sql,args=[])=>{
    if(sql.startsWith('UPDATE timed_homework_groups SET edited_result=')){saved=JSON.parse(args[1]);return rows([{edit_version:2}]);}
    if(sql.includes('jsonb_to_recordset')){anchor=JSON.stringify(JSON.parse(args[1])[0].answerAnchor);return {rowCount:JSON.parse(args[1]).length};}
    return rows([]);
  },release(){}};
  const db={query:async sql=>sql.includes('FROM timed_homework_groups g')?
    rows([{id:group,batch_id:batch,analysis:original,edited_result:null}]):
    sql.includes('FROM timed_homework_photos')?rows([{sequence_no:1,image_file:imageFile}]):rows([]),connect:async()=>client};
  const routes=app();mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir});
  const handler=routes.routes.get('PATCH /api/v1/timed-homework/groups/:id/review');
  const mark={x:.2,y:.3,w:.03,h:.02,correctAnswer:'正确答案甲'};
  const send=async answerAnchor=>{const res=response();await handler({params:{id:group},teacherId:teacher,
    body:{result:{...original,questionScores:[{...original.questionScores[0],answerAnchor}]}}},res);return res;};
  assert.equal((await send([{...mark,x:.99}])).statusCode,422);
  assert.equal((await send([{...mark,correctAnswer:'标准外答案'}])).statusCode,422);
  assert.equal(saved,null);
  const unmarked=await send(null);
  assert.equal(unmarked.statusCode,200);
  assert.equal(unmarked.body.score,1,'右侧旁批可显示得分与订正，原图定位属于附加标记');
  assert.equal(saved.scoring.awardedScore,1);
  assert.equal((await send([mark])).statusCode,200);
  assert.deepEqual(saved.outputIssues,[]);
  assert.deepEqual(JSON.parse(anchor),[mark]);
  await fs.rm(imageDir,{recursive:true,force:true});
});

test('教师修改不符合题意作文分数时同步刷新等第，避免旁批显示旧等第',async()=>{
  const original={pages:[{sequenceNo:1}],pendingItems:[],outputIssues:[],scoringIssues:[],
    scoring:{sourceType:'uploaded_reference'},questionScores:[{sequenceNo:1,questionIndex:0,
      questionNumber:'作文',maxScore:30,awardedScore:9,needsReview:true,isComposition:true,
      studentAnswer:'作文',referenceAnswer:'',basis:'教师确认不符合题意',marginalNotes:[]}]};
  const edited={...structuredClone(original),teacherFindings:{compositionGradeRule:'legacy_10_point_boundary',
    compositionSequenceNo:1,compositionOffTopicScore:9,compositionGradeLabel:'良好'}};
  let saved=null;
  const client={query:async(sql,args=[])=>{
    if(sql.startsWith('UPDATE timed_homework_groups SET edited_result=')){saved=JSON.parse(args[1]);return rows([{edit_version:2}]);}
    if(sql.includes('jsonb_to_recordset'))return {rowCount:JSON.parse(args[1]).length};
    return rows([]);
  },release(){}};
  const db={query:async sql=>sql.includes('FROM timed_homework_groups g')?
    rows([{id:group,batch_id:batch,analysis:original,edited_result:edited}]):rows([]),connect:async()=>client};
  const routes=app();mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:'/tmp'});
  const input={...edited,questionScores:[{...edited.questionScores[0],awardedScore:10}]};
  const res=response();await routes.routes.get('PATCH /api/v1/timed-homework/groups/:id/review')(
    {params:{id:group},teacherId:teacher,body:{result:input}},res);
  assert.equal(res.statusCode,200);
  assert.equal(saved.teacherFindings.compositionOffTopicScore,10);
  assert.equal(saved.teacherFindings.compositionGradeLabel,'优秀');
});

test('仍缺少可信红叉旁批时不能标记教师已审定',async()=>{
  const routes=app();let approved=false;
  const db={query:async sql=>{
    if(sql.includes('FROM timed_homework_groups g'))return rows([{id:group,batch_id:batch,
      student_id:student,identity_decision:{studentId:student},analysis:{questionScores:[{}]},
      edited_result:{pages:[],pendingItems:[],outputIssues:['红叉位置未确定'],scoring:{needsReview:false},questionScores:[]},
      score_basis:'评分标准',final_score:2}]);
    if(sql.includes("status='reviewed'"))approved=true;
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:'/tmp'});
  const res=response();await routes.routes.get('POST /api/v1/timed-homework/groups/:id/approve')(
    {params:{id:group},teacherId:teacher,body:{}},res);
  assert.equal(res.statusCode,409);assert.match(res.body.error,/旁批/);assert.equal(approved,false);
});

test('手动总分与逐题合计不一致时不能审定',async()=>{
  const routes=app();let approved=false;
  const db={query:async sql=>{
    if(sql.includes('FROM timed_homework_groups g'))return rows([{id:group,batch_id:batch,
      student_id:student,identity_decision:{studentId:student},analysis:{questionScores:[{}]},
      edited_result:{pages:[],pendingItems:[],outputIssues:[],scoring:{needsReview:false,awardedScore:8},
        questionScores:[{awardedScore:8,needsReview:false}]},score_basis:'评分标准',final_score:9}]);
    if(sql.includes("status='reviewed'"))approved=true;
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:'/tmp'});
  const res=response();await routes.routes.get('POST /api/v1/timed-homework/groups/:id/approve')(
    {params:{id:group},teacherId:teacher,body:{}},res);
  assert.equal(res.statusCode,409);assert.match(res.body.error,/总分与已保存的逐题得分合计不一致/);
  assert.equal(approved,false);
});

test('同批填涂学号重复时撤销先前自动身份且不自动关联新作业',async()=>{
  const routes=app(),updates=[];
  const priorId='77777777-7777-4777-8777-777777777777';
  const prior={id:priorId,analysis:{identity:{filledStudentNumber:'14',autoSuggestion:{studentId:student}}},
    identity_decision:{source:'filled_number'},student_id:student,status:'ready'};
  const client={query:async(sql,args=[])=>{
    if(sql.includes('SELECT * FROM timed_homework_jobs WHERE id='))return rows([{status:'processing',group_id:group}]);
    if(sql.includes('SELECT batch_id FROM timed_homework_groups'))return rows([{batch_id:batch}]);
    if(sql.includes('AND (analysis->'))return rows([prior]);
    if(sql.includes('UPDATE timed_homework_groups SET'))updates.push([sql,args]);
    if(sql.includes('SELECT status FROM timed_homework_groups'))return rows([{status:'ready'}]);
    return rows([]);
  },release(){}};
  const db={connect:async()=>client,query:async sql=>sql.includes('SELECT group_id,status FROM timed_homework_jobs')?
    rows([{group_id:group,status:'processing'}]):rows([])};
  mountTimedHomework(routes,{db,rosterDb:{query:async sql=>sql.includes('organization_grades')?rows([{name:'四年级'}]):rows([{id:student,student_number:'14',display_name:'匿名学生'}])},
    rosterClassId:klass,imageDir:'/tmp'});
  const report={pages:[],confirmedErrors:[],pendingItems:[],identity:{filledStudentNumber:'14',region1:{},region2:{},conflict:false}};
  const res=response();await routes.routes.get('POST /api/v1/timed-homework/jobs/:id/result')(
    {params:{id:batch},body:{report}},res);
  assert.equal(res.statusCode,200);
  assert.ok(updates.some(([sql,args])=>sql.includes('student_id=NULL')&&args[0]===priorId));
  const current=updates.find(([sql])=>sql.includes('SET analysis='));
  assert.equal(current[1][2],null);
  assert.equal(JSON.parse(current[1][1]).identity.autoSuggestion,null);
});

test('四、六年级使用各自作文四项标准，其他年级由教师给出依据和满分',async()=>{
  for(const grade of ['六年级','四年级','三年级']){
    const routes=app();let saved=null;
    const db={query:async(sql,args)=>{
      if(sql.includes('FROM timed_homework_groups g'))return rows([{id:group,batch_id:batch,analysis:{}}]);
      if(sql.startsWith('UPDATE timed_homework_groups SET edited_result=')){saved=args;return rows([{edit_version:2}]);}
      return rows([]);
    }};
    mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([{name:grade}])},rosterClassId:klass,imageDir:'/tmp'});
    const handler=routes.routes.get('PATCH /api/v1/timed-homework/groups/:id/review');
    const result={pages:[],confirmedErrors:[],pendingItems:[]};
    const request={params:{id:group},teacherId:teacher,body:{result,scoreBasis:'教师核对作文标准',
      compositionReview:grade==='三年级'?{score:8,maxScore:10}:{content:12,structure:6,language:9,handwriting:3}}};
    const res=response();await handler(request,res);assert.equal(res.statusCode,200);
    assert.equal(saved[3],grade==='三年级'?8:30);
    const review=JSON.parse(saved[1]).compositionReview;
    assert.equal(review.source,grade==='三年级'?'teacher':'rubric');
    assert.equal(review.maxScore,grade==='三年级'?10:40);
  }
});

test('未确认学生和评分依据时，服务端拒绝审定',async()=>{
  const routes=app(),db={query:async sql=>sql.includes('FROM timed_homework_groups g')?
    rows([{id:group,batch_id:batch,student_id:null,identity_decision:null,analysis:{},edited_result:{pages:[],pendingItems:[]}}]):rows([])};
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([])},rosterClassId:klass,imageDir:'/tmp'});
  const res=response(),handler=routes.routes.get('POST /api/v1/timed-homework/groups/:id/approve');
  await handler({params:{id:group},teacherId:teacher,body:{}},res);
  assert.equal(res.statusCode,409);assert.match(res.body.error,/学生身份/);
});

test('有学生身份但缺评分依据、待核实题或缺页时不能审定，全部核对后可审定',async()=>{
  const routes=app();let record={id:group,batch_id:batch,student_id:student,identity_decision:{studentId:student},
    analysis:{},edited_result:{pages:[{sequenceNo:1}],pendingItems:[{questionNumber:'1'}]},score_basis:null,final_score:null};
  let approved=false;
  const db={query:async sql=>{
    if(sql.includes('FROM timed_homework_groups g'))return rows([record]);
    if(sql.includes("UPDATE timed_homework_groups SET status='reviewed'")){approved=true;return rows([{edit_version:2}]);}
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([{name:'三年级'}])},rosterClassId:klass,imageDir:'/tmp'});
  const handler=routes.routes.get('POST /api/v1/timed-homework/groups/:id/approve');
  const request={params:{id:group},teacherId:teacher,body:{}};
  let res=response();await handler(request,res);assert.equal(res.statusCode,409);assert.match(res.body.error,/待核实/);
  record={...record,edited_result:{pages:[{sequenceNo:1}],pendingItems:[],missingPrintedPages:[2]}};
  res=response();await handler(request,res);assert.equal(res.statusCode,409);assert.match(res.body.error,/评分依据/);
  record={...record,edited_result:{...record.edited_result,compositionReview:{score:6,maxScore:10,source:'teacher',rubricId:null}},
    score_basis:'教师自定的作文评分依据',final_score:6};
  res=response();await handler(request,res);assert.equal(res.statusCode,409);assert.match(res.body.error,/缺页/);
  res=response();await handler({...request,body:{missingPagesConfirmed:true}},res);
  assert.equal(res.statusCode,200);assert.equal(approved,true);
});

test('受保护的原件、分栏和批改图共用教师与学科权限，分栏按真实作答归属',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-view-api-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'timed-'+batch+'.jpg');
  await sharp({create:{width:900,height:680,channels:3,background:'#fff'}}).jpeg().toFile(file);
  const photo={image_file:file,group_no:1,sequence_no:1,group_id:group,mime_type:'image/jpeg',
    subject_code:'chinese',created_by:teacher,manifest:[{groupNo:1,sequenceNo:1,pageMode:'whole-v1',
      viewRegions:[0,1,2].map(i=>({x:i/3,y:0,w:1/3,h:1,rotation:0}))}],
    saved_scores:[{sequenceNo:1,questionIndex:0,questionNumber:'三-2',answerRegion:{x:.48,y:.4,w:.04,h:.08,confidence:.9}}]};
  const score={question_number:'三-2',question_index:0,max_score:3,awarded_score:1,reference_answer:'示例'};
  const db={query:async sql=>rows(sql.includes('SELECT p.image_file')?[photo]:[score])};
  const routes=app();
  mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:dir});
  async function get(kind,column,teacherId=teacher,homeworkSubject='chinese'){
    const res={...response(),set(){return this;},type(){return this;},send(data){this.data=data;}};
    await routes.routes.get('GET /api/v1/timed-homework/photos/:id/'+kind)(
      {params:{id:batch},query:{column},teacherId,homeworkSubject},res);
    return res;
  }
  for(const kind of ['image','marked']){
    assert.equal((await get(kind,1,student)).statusCode,404);
    assert.equal((await get(kind,1,teacher,'english')).statusCode,404);
    assert.equal((await get(kind,4)).statusCode,404);
  }
  const width=async(kind,i)=>{const r=await get(kind,i);assert.equal(r.statusCode,200);return (await sharp(r.data).metadata()).width;};
  assert.equal(await width('image'),900);
  assert.equal(await width('image',2),300);
  assert.equal(await width('marked',1),300);
  assert.ok(await width('marked',2)>300);
  score.sequence_no=1;
  photo.placements={'1-0':{target:1,questionNumber:'三-2',anchor:{x:.81,y:.4,w:.04,h:.03,panel:2}}};
  assert.equal(await width('marked',2),300);
  assert.ok(await width('marked',3)>300);
  photo.placements['1-0'].target=2;
  assert.equal(await width('marked',3),300);
  photo.sequence_no=2;
  photo.manifest[0].sequenceNo=2;
  assert.ok(await width('marked',3)>300);
  score.awarded_score=3;
  assert.equal(await width('marked',3),300);
});

test('查看器手动定位独立保存，限制本人学科和组内照片，拒绝过期写入',async()=>{
  const appRoutes=app(),photo=crypto.randomUUID();
  const stored={id:group,status:'reviewed',analysis:{viewerPlacements:{}},final_score:91};
  const writes=[];
  const db={query:async(sql,args)=>{
    if(sql.startsWith('SELECT g.*'))return rows(args[1]===teacher&&args[2]==='chinese'?[stored]:[]);
    if(sql.includes('FROM timed_homework_photos p'))return rows(args[1]===photo?[{
      sequence_no:2,group_no:1,manifest:[{pageMode:'whole-v1',groupNo:1,sequenceNo:2,
        viewRegions:[0,1,2].map(i=>({x:i/3,y:0,w:1/3,h:1,rotation:270}))}],
      question_number:'三-3',awarded_score:3,max_score:4}]:[]);
    assert.match(sql,/UPDATE timed_homework_groups SET analysis=jsonb_set/);
    assert.doesNotMatch(sql,/final_score|edited_result|SET status|SET student_id/);
    const [,key,value]=args;
    if(value)stored.analysis.viewerPlacements[key]=JSON.parse(value);
    else delete stored.analysis.viewerPlacements[key];
    writes.push(key);return rows([{id:group}]);
  }};
  mountTimedHomework(appRoutes,{db,rosterDb:{},rosterClassId:klass,imageDir:os.tmpdir()});
  const fn=appRoutes.routes.get('PATCH /api/v1/timed-homework/groups/:id/placement');
  const call=async(extra={},ctx={})=>{
    const res=response();
    await fn({params:{id:group},teacherId:teacher,...ctx,body:{sequenceNo:1,questionIndex:3,
      questionNumber:'三-3',photoId:photo,x:.83,y:.25,panel:2,...extra}},res);
    return res;
  };
  assert.equal((await call({},{teacherId:student})).statusCode,404);
  assert.equal((await call({},{homeworkSubject:'english'})).statusCode,404);
  assert.equal((await call({},{isWorker:true})).statusCode,403);
  for(const invalid of [{photoId:student},{x:-.3},{panel:1},{questionNumber:'三-2'},{questionIndex:-1}]){
    assert.ok((await call(invalid)).statusCode>=400);
  }
  const first=await call();assert.equal(first.statusCode,200);
  assert.equal(first.body.placement.target,2);
  assert.equal(first.body.placement.anchor.panel,2);
  assert.equal((await call()).statusCode,409);
  assert.equal((await call({revision:first.body.placement.revision,reset:true})).statusCode,200);
  assert.deepEqual(stored.analysis.viewerPlacements,{});
  assert.equal(stored.final_score,91);assert.deepEqual(writes,['1-3','1-3']);
});

test('历史整张首次查看自动保存裁边预览，批改读取及原始坐标系不变',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-crop-api-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'timed-'+batch+'.jpg');
  const original=await sharp({create:{width:500,height:400,channels:3,background:'#222'}})
    .extend({top:300,bottom:300,left:0,right:0,background:'#fff'}).jpeg().toBuffer();
  await fs.writeFile(file,original);
  const photo={image_file:file,group_no:1,sequence_no:1,group_id:group,mime_type:'image/jpeg',
    subject_code:'chinese',created_by:teacher,manifest:[]};
  const routes=app();mountTimedHomework(routes,{db:{query:async()=>rows([photo])},rosterDb:{},rosterClassId:klass,imageDir:dir});
  const get=async(preview,isWorker=false,teacherId=teacher)=>{
    const res={...response(),set(name,value){this[name]=value;return this;},type(){return this;},send(data){this.data=data;}};
    await routes.routes.get('GET /api/v1/timed-homework/photos/:id/image')(
      {params:{id:batch},teacherId,isWorker,query:{preview},homeworkSubject:'chinese'},res);
    return res;
  };
  assert.equal((await get('sheet',false,student)).statusCode,404);
  assert.deepEqual((await get('sheet',true)).data,original);
  assert.deepEqual((await get()).data,original);
  assert.deepEqual(await fs.readdir(dir),[path.basename(file)]);
  const sheet=await get('sheet'),bounds=await get('bounds');
  assert.deepEqual(bounds.data,original);
  const m=await sharp(sheet.data).metadata();
  assert.ok(m.height>400&&m.height<450);assert.equal(m.width,500);
  assert.equal(JSON.parse(bounds['X-Timed-Sheet-Rect']).h,m.height/1000);
  assert.deepEqual(await fs.readFile(file+'.views/sheet-v1-y.jpg'),sheet.data);
  assert.deepEqual(await fs.readFile(file),original);
});

test('查询命中后按整批审核，跨页待审、已保存、处理未完、英语和空结果隔离',async()=>{
  const question={questionNumber:'三-1',sequenceNo:1,questionIndex:0,maxScore:3,awardedScore:0,needsReview:true};
  const later={id:'later',group_no:20,status:'ready',analysis:{questionScores:[question]}};
  let count=1,reads=0;
  const db={query:async(sql,args)=>{
    if(sql.includes('SELECT count(*)::int AS n'))return rows([{n:count}]);
    if(sql.includes('LIMIT $9'))return rows(count?[{id:group,batch_id:batch,group_no:1,status:'ready'}]:[]);
    reads++;assert.deepEqual(args,[batch,teacher]);
    assert.match(sql,/b.created_by=\$2 AND b.subject_code='chinese' AND b.status='ready'/);
    assert.doesNotMatch(sql,/LIMIT|student_id/);
    return rows([{id:group,status:'ready',analysis:{questionScores:[]}},later]);
  }};
  const routes=app();mountTimedHomework(routes,{db,imageDir:'/tmp'});
  async function search(query,homeworkSubject='chinese'){
    const res=response();await routes.routes.get('GET /api/v1/timed-homework/groups/search')(
      {teacherId:teacher,query,homeworkSubject},res);
    assert.equal(res.statusCode,200);
    return res.body.batchReview;
  }
  assert.equal(await search({}),null);
  assert.equal(await search({batchId:batch},'english'),null);
  count=0;assert.equal(await search({batchId:batch}),null);
  assert.equal(reads,0);
  count=1;
  assert.deepEqual(await search({batchId:batch,title:'单元'}),{batchId:batch,pendingCount:1,resume:false});
  later.status='processing';assert.equal(await search({batchId:batch}),null);
  later.status='ready';later.analysis.manualAudit={tasks:[{...question,decision:{score:2}}]};
  assert.deepEqual(await search({batchId:batch}),{batchId:batch,pendingCount:0,resume:true});
  later.edited_result={manualAudit:{appliedAt:'done'}};
  assert.deepEqual(await search({batchId:batch}),{batchId:batch,pendingCount:0,resume:false});
});

test('中文详情按旧批次最新逐题得分展示新版分析，英文、总分手改和原始报告互不影响',async()=>{
  const q={sequenceNo:1,questionIndex:0,questionNumber:'三-2',prompt:'仿写句子',
    category:'表达类',maxScore:3,awardedScore:0};
  const old={version:1,text:'原始统计'};
  const analysis={questionScores:[q],paperAnalysis:old};
  const edited={questionScores:[{...q,awardedScore:3}],paperAnalysis:old};
  const record={id:group,group_no:1,status:'ready',analysis,edited_result:edited,paper_analysis:old};
  const routes=app();
  const db={query:async(sql,args)=>{
    assert.match(sql,/^SELECT/);
    if(sql.startsWith('SELECT * FROM timed_homework_batches'))return rows([{id:batch,subject_code:args[2],manifest:[]}]);
    if(sql.startsWith('SELECT * FROM timed_homework_groups'))return rows([record]);
    return rows([]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([{name:'四年级'}])},rosterClassId:klass,imageDir:'/tmp'});
  async function load(homeworkSubject){
    const res=response();
    await routes.routes.get('GET /api/v1/timed-homework/batches/:id')({params:{id:batch},teacherId:teacher,homeworkSubject},res);
    assert.equal(res.statusCode,200);
    return res.body.groups[0].paperAnalysis;
  }
  assert.match((await load('chinese')).text,/仿写得满分/);
  assert.equal(analysis.paperAnalysis.version,1);assert.equal(record.paper_analysis,old);
  assert.equal(await load('english'),null);
  record.edited_result={...edited,totalScoreOverride:{score:2},paperAnalysis:null};
  assert.equal(await load('chinese'),null);
});

test('语文教师独立修改试卷分析，阻止覆盖、越权和超长内容，不更改评分',async()=>{
  const g={id:group,group_no:1,status:'ready',analysis:{questionScores:[]},paper_analysis:{version:2,text:'原文'},final_score:'52.50'};
  const routes=app();
  const db={query:async(sql,args)=>{
    if(sql.startsWith('SELECT g.*'))return rows(args[1]===teacher?[g]:[]);
    assert.match(sql,/SET paper_analysis=\$2/);
    assert.doesNotMatch(sql,/SET final_score/);
    g.paper_analysis=JSON.parse(args[1]);return rows([{id:group}]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:'/tmp'});
  const request=async(body,teacherId=teacher,homeworkSubject='chinese')=>{
    const r=response();
    await routes.routes.get((body?'PATCH':'GET')+' /api/v1/timed-homework/groups/:id/paper-analysis')(
      {params:{id:group},teacherId,homeworkSubject,body},r);return r;
  };
  const {revision}= (await request()).body;
  assert.equal((await request({revision,text:'好'.repeat(101)})).statusCode,422);
  assert.equal((await request({revision,text:'新的反馈'})).body.paperAnalysis.source,'teacher');
  assert.equal((await request({revision,text:'旧窗口'})).statusCode,409);
  assert.equal((await request()).body.paperAnalysis.text,'新的反馈');
  assert.equal((await request(null,student)).statusCode,404);
  assert.equal((await request(null,teacher,'english')).statusCode,403);
  assert.equal(g.final_score,'52.50');
});

test('人工审核轻量队列保留跨组待核顺序和版本，不传照片、学生答案或整批报告',async()=>{
  const routes=app();
  const entry=i=>({id:'g'+i,group_no:i,status:'ready',analysis:{questionScores:[{
    sequenceNo:1,questionIndex:0,questionNumber:'三-2',needsReview:true,maxScore:3,
    studentAnswer:'synthetic private answer',basis:'private basis',awardedScore:null}]}});
  const db={query:async(sql,args)=>{
    if(sql.includes('FROM timed_homework_batches WHERE id=')){
      assert.deepEqual(args,[batch,teacher,'chinese']);
      return rows([{id:batch,status:'ready',subject_code:'chinese'}]);
    }
    assert.match(sql,/FROM timed_homework_groups WHERE batch_id/);
    assert.deepEqual(args,[batch]);return rows([entry(42),entry(1)]);
  }};
  mountTimedHomework(routes,{db,rosterDb:{},rosterClassId:klass,imageDir:'/tmp'});
  const route=routes.routes.get('GET /api/v1/timed-homework/batches/:id'),res=response();
  await route({teacherId:teacher,params:{id:batch},query:{manualReview:'queue'}},res);
  assert.equal(res.body.ready,true);
  assert.deepEqual(res.body.manualReview.pending.map(x=>x.groupNo),[1,42]);
  assert.ok(res.body.manualReview.pending.every(row=>row.version));
  assert.doesNotMatch(JSON.stringify(res.body),/private|manifest|photos|questionScores/);
});
