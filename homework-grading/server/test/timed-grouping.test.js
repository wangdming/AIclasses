import test from 'node:test';
import assert from 'node:assert/strict';
import {groupTimedTemplatePages,inspectOcrManifest,mergeTimedWindows,validateTimedWindow,timedLargeJsonRequest} from '../src/timed-grouping.js';
import {mountTimedHomework} from '../src/timed-homework.js';

const file=(name,number)=>({fileName:name,size:1024,sha256:'a'.repeat(64),groupNo:1,sequenceNo:number});
const group=(pages,name='',confidence=0.9)=>({pageIndices:pages,studentName:name,studentNumber:'',confidence,reason:'页码与笔迹相连',warning:''});

test('OCR 模式按上传槽位保存任意照片文件名，拒绝跳号和越界文件',()=>{
  assert.deepEqual(inspectOcrManifest([file('随手拍.jpg',1),file('扫描 PDF-第001页.jpg',2)]).map(x=>x.sequenceNo),[1,2]);
  assert.throws(()=>inspectOcrManifest([file('随手拍.jpg',2)]),/清单无效/);
  assert.throws(()=>inspectOcrManifest([file('../照片.jpg',1)]),/清单无效/);
  assert.throws(()=>inspectOcrManifest([file('照片.jpg',1),file('第二张.jpg',1)]),/清单无效/);
});

test('2000 张清单与分组结果使用专用请求体上限，超过 2000 张被拒绝',()=>{
  const files=Array.from({length:2000},(_,index)=>file('作业.jpg',index+1));
  assert.equal(inspectOcrManifest(files).length,2000);
  assert.throws(()=>inspectOcrManifest([...files,file('多余.jpg',2001)]),/2000/);
  const classId='44444444-4444-4444-8444-444444444444';
  const jobId='22222222-2222-4222-8222-222222222222';
  assert.equal(timedLargeJsonRequest('POST',`/api/v1/classes/${classId}/timed-homework/batches`),true);
  assert.equal(timedLargeJsonRequest('POST',`/api/v1/classes/${classId}/timed-homework/grouping-jobs/${jobId}/result`),true);
  assert.equal(timedLargeJsonRequest('POST',`/api/v1/classes/${classId}/other/batches`),false);
});

test('模型分组覆盖每张照片一次，并按 OCR 给出的页序排列',()=>{
  const groups=validateTimedWindow([group([3,1],'甲'),group([2,4],'乙')],4);
  assert.deepEqual(mergeTimedWindows([{start:0,count:4,groups}],4).map(x=>x.pageIndices),[[3,1],[2,4]]);
  assert.throws(()=>validateTimedWindow([group([1,2]),group([2,3])],3),/重复/);
  assert.throws(()=>validateTimedWindow([group([1])],2),/未分组/);
});

test('同版底稿页码完整循环可直接分组，缺页和不确定几何不猜测',()=>{
  const pages=[1,2,3,4,5,6,1,2,4,6].map(templatePage=>({status:'aligned',templatePage}));
  const groups=groupTimedTemplatePages(pages,7);
  assert.deepEqual(groups.map(group=>group.pageIndices),[[1,2,3,4,5,6],[7,8,9,10]]);
  assert.deepEqual(validateTimedWindow(groups,pages.length).map(group=>group.pageIndices),
    [[1,2,3,4,5,6],[7,8,9,10]]);
  assert.throws(()=>groupTimedTemplatePages(pages.slice(1),7),/无法确定分组/);
  assert.throws(()=>groupTimedTemplatePages([{status:'unmatched',templatePage:1}],7),/未能可靠匹配/);
  assert.throws(()=>groupTimedTemplatePages([pages[0],pages[1],pages[1]],7),/无法确定分组/);
  assert.throws(()=>groupTimedTemplatePages([pages[0],{status:'aligned',templatePage:8}],7),/未能可靠匹配/);
});

test('分段重叠页连接同一份作业，身份或页序冲突会停止自动评分',()=>{
  const chunks=[
    {start:0,count:3,groups:validateTimedWindow([group([1,3],'甲'),group([2],'乙')],3)},
    {start:2,count:3,groups:validateTimedWindow([group([1,2],'甲'),group([3],'丙')],3)}
  ];
  assert.deepEqual(mergeTimedWindows(chunks,5).map(x=>x.pageIndices),[[1,3,4],[2],[5]]);
  chunks[1].groups[0].studentName='另一位学生';
  assert.throws(()=>mergeTimedWindows(chunks,5),/身份冲突/);
  chunks[1].groups[0].studentName='甲';
  const conflicting=[{start:0,groups:[group([1,2,3],'甲')]},
    {start:1,groups:[group([1],'甲'),group([2,3],'甲')]}];
  assert.throws(()=>mergeTimedWindows(conflicting,4),/归属判断不一致/);
  assert.throws(()=>mergeTimedWindows([{start:0,groups:validateTimedWindow([group([1,2], '',0.4)],2)}],2),/无法可靠判断/);
});

test('分组结果在同一事务内重排照片并创建逐组批改任务',async()=>{
  const batchId='11111111-1111-4111-8111-111111111111';
  const jobId='22222222-2222-4222-8222-222222222222';
  const stagingId='33333333-3333-4333-8333-333333333333';
  const photoIds=[1,2,3].map(n=>`${n}0000000-0000-4000-8000-000000000000`);
  const statements=[];
  const client={query:async(sql,args=[])=>{
    statements.push({sql,args});
    if(sql.startsWith('SELECT * FROM timed_homework_grouping_jobs'))return {rows:[{id:jobId,batch_id:batchId,status:'processing'}]};
    if(sql.startsWith('SELECT * FROM timed_homework_batches'))return {rows:[{id:batchId,grouping_mode:'ocr',
      manifest:[file('甲.jpg',1),file('乙.jpg',2),file('丙.jpg',3)]}]};
    if(sql.startsWith('SELECT id,sequence_no FROM timed_homework_photos'))return {rows:photoIds.map((id,index)=>({id,sequence_no:index+1}))};
    if(sql.startsWith('SELECT id FROM timed_homework_groups'))return {rows:[{id:stagingId}]};
    return {rows:[]};
  },release(){}};
  const routes=new Map();
  mountTimedHomework({get:(path,handler)=>routes.set('GET '+path,handler),
    post:(path,...handlers)=>routes.set('POST '+path,handlers.at(-1)),
    delete:(path,handler)=>routes.set('DELETE '+path,handler),
    patch:(path,handler)=>routes.set('PATCH '+path,handler)},
  {db:{connect:async()=>client},rosterDb:{},rosterClassId:'44444444-4444-4444-8444-444444444444',imageDir:'/tmp'});
  const handler=routes.get('POST /api/v1/timed-homework/grouping-jobs/:id/result');
  const response=()=>({statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}});
  const res=response();
  await handler({params:{id:jobId},body:{groups:[group([3,1],'甲'),group([2],'乙')],workerMeta:{promptHash:'a'.repeat(64),workerVersion:'test'}}},res);
  assert.equal(res.statusCode,200);assert.equal(res.body.groupCount,2);
  const moves=statements.filter(x=>x.sql.startsWith('UPDATE timed_homework_photos SET group_id='));
  assert.deepEqual(moves.map(x=>[x.args[0],x.args[2],x.args[3]]),
    [[photoIds[2],1,1],[photoIds[0],1,2],[photoIds[1],2,1]]);
  assert.equal(statements.filter(x=>x.sql.startsWith('INSERT INTO timed_homework_jobs')).length,2);
  assert.equal(statements.at(-1).sql,'COMMIT');
  statements.length=0;
  const invalid=response();
  await handler({params:{id:jobId},body:{groups:[group([1,2]),group([2,3])]}},invalid);
  assert.equal(invalid.statusCode,422);
  assert.equal(statements.some(x=>x.sql.startsWith('UPDATE timed_homework_photos')),false);
  assert.equal(statements.at(-1).sql,'ROLLBACK');
});
