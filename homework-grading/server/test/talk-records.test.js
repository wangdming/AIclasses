import test from 'node:test';
import assert from 'node:assert/strict';
import {mountTeacherTalkRecords,validateTalkRecord,validateTalkBatch} from '../src/talk-records.js';

const studentId='11111111-1111-4111-8111-111111111111';
const teacherId='22222222-2222-4222-8222-222222222222';
const otherId='33333333-3333-4333-8333-333333333333';
const recordId='44444444-4444-4444-8444-444444444444';
const body={studentId,occurredOn:'2026-11-28',content:'今天讨论了课堂学习方法。',ratings:{academic:1,attitude:-1}};

test('谈话记录只接受 800 字以内正文和评价项加减分',()=>{
  assert.deepEqual(validateTalkRecord(body).ratings,{academic:1,attitude:-1});
  assert.deepEqual(validateTalkRecord({...body,ratings:{}}).ratings,{});
  assert.equal(validateTalkRecord({...body,content:'字'.repeat(800)}).content.length,800);
  assert.throws(()=>validateTalkRecord({...body,content:'字'.repeat(801)}),/800 字/);
  assert.throws(()=>validateTalkRecord({...body,ratings:{fitness:0}}),/评价项无效/);
  assert.throws(()=>validateTalkRecord({...body,ratings:{unknown:1}}),/评价项无效/);
  assert.throws(()=>validateTalkRecord({...body,occurredOn:'2026-02-30'}),/日期无效/);
  assert.deepEqual(validateTalkBatch({...body,studentIds:[studentId,otherId]}).studentIds,[studentId,otherId]);
  assert.throws(()=>validateTalkBatch({...body,studentIds:[studentId,studentId]}),/不同的学生/);
  assert.throws(()=>validateTalkBatch({...body,studentIds:[]}),/1 至 5000/);
  const classroom=Array.from({length:151},(_,index)=>`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`);
  assert.equal(validateTalkBatch({...body,studentIds:classroom}).studentIds.length,151);
  assert.throws(()=>validateTalkBatch({...body,studentIds:[...classroom,...Array.from({length:4850},(_,index)=>`00000001-0000-4000-8000-${String(index).padStart(12,'0')}`)]}),/1 至 5000/);
  assert.deepEqual(validateTalkRecord({...body,ratingNotes:{academic:'  本周积极举手  '}}).ratingNotes,{academic:'本周积极举手'});
  assert.throws(()=>validateTalkRecord({...body,ratingNotes:{academic:'字'.repeat(51)}}),/50 字/);
  assert.throws(()=>validateTalkRecord({...body,ratingNotes:{fitness:'无评价'}}),/评价备注无效/);
  assert.deepEqual(validateTalkRecord({...body,ratings:{custom_1:1},ratingNotes:{custom_1:'持续进步'}},new Set(['custom_1'])).ratings,{custom_1:1});
});

test('多名学生一次保存采用事务，名册缺员时整批不写入',async()=>{
  const routes=new Map(),sqls=[],calls=[];
  const app={post:(path,fn)=>routes.set(path,fn),get(){},patch(){},delete(){}};
  let missing=false;
  const db={query:async()=>({rows:[]}),connect:async()=>({
    query:async(sql,args=[])=>{sqls.push(sql);calls.push({sql,args});
      if(sql.includes('FROM public.organization_users'))return {rowCount:missing?1:2,rows:[]};
      if(sql.includes('INSERT INTO teacher_talk_records'))return {rowCount:2,rows:[{id:recordId},{id:studentId}]};
      return {rowCount:0,rows:[]};},release(){},
  })};
  mountTeacherTalkRecords(app,{db,rosterDb:{query:async()=>({rowCount:1,rows:[]})},rosterClassId:otherId});
  const invoke=()=>new Promise(resolve=>{
    const req={body:{...body,studentIds:[studentId,otherId]},teacherId,organizationId:otherId};
    const res={statusCode:200,status(code){this.statusCode=code;return this;},json(data){resolve({status:this.statusCode,data});}};
    routes.get('/api/v1/talks/records/batch')(req,res);
  });
  const accepted=await invoke();assert.equal(accepted.status,201);assert.equal(accepted.data.created,2);
  assert.ok(sqls.includes('BEGIN')&&sqls.includes('COMMIT'));
  assert.ok(calls.some(({sql,args})=>sql.includes('INSERT INTO teacher_talk_records')&&args[1].length===2&&args[2]===teacherId));
  assert.ok(calls.some(({sql})=>sql.includes('FROM public.organization_users')&&!sql.includes("status='active'")));
  sqls.length=0;missing=true;
  const rejected=await invoke();assert.equal(rejected.status,409);
  assert.ok(sqls.includes('ROLLBACK'));assert.ok(!sqls.some(sql=>sql.includes('INSERT INTO teacher_talk_records')));
});

test('谈话记录名册直接按数据库数字学号排序',async()=>{
  const routes=new Map(),queries=[];
  const app={get:(path,fn)=>routes.set(path,fn),post(){},patch(){},delete(){}};
  mountTeacherTalkRecords(app,{db:{query:async()=>({rows:[]})},rosterDb:{query:async(sql,args)=>{queries.push({sql,args});return {rows:[]};}},rosterClassId:otherId});
  await new Promise(resolve=>routes.get('/api/v1/talks/roster')({organizationId:otherId},{json:resolve}));
  assert.match(queries[0].sql,/ORDER BY student_number NULLS LAST/);
  assert.doesNotMatch(queries[0].sql,/student_number::numeric/);
  assert.deepEqual(queries[0].args,[otherId,otherId]);
});

test('创建须核对当前班级学生；删除限定本人；趋势只汇总本人选项',async()=>{
  const routes=new Map(),queries=[];
  const app={get:(path,fn)=>routes.set('GET '+path,fn),post:(path,fn)=>routes.set('POST '+path,fn),patch:(path,fn)=>routes.set('PATCH '+path,fn),delete:(path,fn)=>routes.set('DELETE '+path,fn)};
  const rosterDb={query:async(sql,args)=>{queries.push({sql,args});return {rowCount:args[0]===studentId?1:0,rows:[]};}};
  const db={query:async(sql,args)=>{
    queries.push({sql,args});
    if(sql.includes('SELECT ratings FROM teacher_talk_records'))return {rows:[{ratings:body.ratings}]};
    if(sql.includes('INSERT INTO teacher_talk_records'))return {rows:[{id:recordId}]};
    if(sql.includes('DELETE FROM teacher_talk_records'))return {rows:[]};
    if(sql.includes('SELECT occurred_on,ratings'))return {rows:[
      {occurred_on:'2026-11-01',ratings:{academic:1,attitude:-1}},
      {occurred_on:'2026-11-02',ratings:{academic:1,fitness:1}},
    ]};
    return {rows:[]};
  }};
  mountTeacherTalkRecords(app,{db,rosterDb,rosterClassId:otherId});
  const invoke=(key,{body:payload={},query={},params={},teacher=teacherId}={})=>new Promise(resolve=>{
    const req={body:payload,query,params,teacherId:teacher,organizationId:otherId};
    const res={statusCode:200,status(code){this.statusCode=code;return this;},json(data){resolve({status:this.statusCode,data});}};
    routes.get(key)(req,res);
  });
  const created=await invoke('POST /api/v1/talks/records',{body});
  assert.equal(created.status,201);
  assert.ok(queries.some(({sql,args})=>sql.includes('organization_id=$2 AND class_id=$3')&&args[0]===studentId&&args[2]===otherId));
  const rejected=await invoke('POST /api/v1/talks/records',{body:{...body,studentId:otherId}});
  assert.equal(rejected.status,404);
  const deleted=await invoke('DELETE /api/v1/talks/records/:id',{params:{id:recordId}});
  assert.equal(deleted.status,404);
  assert.ok(queries.some(({sql,args})=>sql.includes('DELETE FROM teacher_talk_records')&&args[1]===teacherId));
  const edited=await invoke('PATCH /api/v1/talks/records/:id',{params:{id:recordId},body});
  assert.equal(edited.status,404);
  assert.ok(queries.some(({sql,args})=>sql.includes('UPDATE teacher_talk_records')&&args[1]===teacherId));
  const trend=await invoke('GET /api/v1/talks/trends',{query:{studentId,from:'2026-11-01',to:'2026-11-30'}});
  assert.equal(trend.status,200);
  assert.deepEqual(trend.data.totals,{academic:2,attitude:-1,discipline:0,health:0,character:0,fitness:1});
  assert.equal(trend.data.points[1].values.academic,2);
  assert.ok(queries.some(({sql,args})=>sql.includes('SELECT occurred_on,ratings')&&args[0]===teacherId&&args[1]===studentId));
});

test('教师评价项按创建者隔离，维护后保留历史评价键',async()=>{
  const routes=new Map(),queries=[],custom='custom_123';
  const app={get:(path,fn)=>routes.set('GET '+path,fn),post:(path,fn)=>routes.set('POST '+path,fn),patch:(path,fn)=>routes.set('PATCH '+path,fn),delete:(path,fn)=>routes.set('DELETE '+path,fn)};
  const db={query:async(sql,args=[])=>{
    if(sql.includes('UPDATE teacher_talk_records'))return {rows:[]};
    return {rows:[]};}};
  const saved=new Map([[teacherId,[{key:custom,label:'课堂合作',active:true,deleted:false,builtin:false,sort_order:5}]]]);
  const rosterDb={query:async(sql,args=[])=>{queries.push({sql,args});
    if(sql.includes('SELECT key,label,active,deleted'))return {rows:saved.get(args[0])||[]};
    if(sql.includes('INSERT INTO public.teacher_talk_rating_items')&&sql.includes('deleted=true')){
      const items=saved.get(args[1])||[],existing=items.find(item=>item.key===args[0]);
      if(existing)existing.deleted=true;else items.push({key:args[0],label:args[2],active:false,deleted:true,builtin:args[3],sort_order:args[4]});
      saved.set(args[1],items);return {rows:[{key:args[0]}]};
    }
    return {rowCount:1,rows:[]};}};
  mountTeacherTalkRecords(app,{db,rosterDb,rosterClassId:otherId});
  const invoke=(key,payload={})=>new Promise(resolve=>routes.get(key)({teacherId:payload.teacher||teacherId,body:payload.body||{},params:payload.params||{}},
    {statusCode:200,status(code){this.statusCode=code;return this;},json(value){resolve({status:this.statusCode,value});}}));
  const found=await invoke('GET /api/v1/talks/rating-items');
  assert.equal(found.value.items.filter(item=>!item.deleted).length,5);
  assert.deepEqual(found.value.items.filter(item=>!item.deleted).slice(0,4).map(item=>item.label),
    ['学习成绩','学习态度','遵守纪律','身心健康']);
  assert.equal(found.value.items.find(item=>item.key===custom).label,'课堂合作');
  assert.ok(queries.some(({sql,args})=>sql.includes('FROM public.teacher_talk_rating_items')&&args[0]===teacherId));
  const deleted=await invoke('DELETE /api/v1/talks/rating-items/:key',{params:{key:'academic'}});
  assert.equal(deleted.status,200);
  const remaining=await invoke('GET /api/v1/talks/rating-items');
  assert.equal(remaining.value.items.find(item=>item.key==='academic').deleted,true);
  const other=await invoke('GET /api/v1/talks/rating-items',{teacher:otherId});
  assert.equal(other.value.items.find(item=>item.key==='academic').deleted,false);
  assert.deepEqual(validateTalkRecord({...body,ratings:{[custom]:1}},new Set([custom])).ratings,{[custom]:1});
  const tooLong=await invoke('POST /api/v1/talks/rating-items',{body:{label:'一二三四五六七八九'}});
  assert.equal(tooLong.status,422);
  assert.match(tooLong.value.error,/2 至 8 字/);
  const eight=await invoke('POST /api/v1/talks/rating-items',{body:{label:'一二三四五六七八'}});
  assert.equal(eight.status,201);
});
