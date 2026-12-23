import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {mountHomeworkDesigns} from '../src/homework-designs.js';
import {mountTeachingCycles} from '../src/teaching-cycles.js';

const rows=value=>({rows:value,rowCount:value.length});
const school='11111111-1111-4111-8111-111111111111';
const teacher='22222222-2222-4222-8222-222222222222';
const klass='33333333-3333-4333-8333-333333333333';
const catalog=[
  {code:'chinese',name:'语文',available:true,features:['teaching.cycle.use','homework.design.use']},
  {code:'math',name:'数学',available:false,features:['teaching.cycle.use','homework.design.use']}
];
const app=()=>({routes:new Map(),get(route,handler){this.routes.set('GET '+route,handler);},post(route,handler){this.routes.set('POST '+route,handler);},put(route,handler){this.routes.set('PUT '+route,handler);},patch(route,handler){this.routes.set('PATCH '+route,handler);},delete(route,handler){this.routes.set('DELETE '+route,handler);}});
const response=()=>({statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}});

test('资源查询不能绕过关闭的数学科目',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'subject-routes-'));
  try{
    await mkdir(path.join(dir,'resources/xuzhou'),{recursive:true});
    await writeFile(path.join(dir,'resources/xuzhou/catalog.json'),JSON.stringify({files:[]}));
    const server=app();
    await mountHomeworkDesigns(server,{db:{query:async()=>{throw new Error('不应访问班级数据');}},dataDir:dir,rosterClassId:klass,rosterDb:{query:async()=>rows(catalog)}});
    const res=response();
    await server.routes.get('GET /api/v1/homework-resources')({query:{subject:'数学',grade:'4',semester:'上'},teacherSubjects:['chinese','math']},res);
    assert.equal(res.statusCode,403);
    assert.match(res.body.error,/未开通/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('教学改进写入拒绝“其他”和教师未负责的数学科目',async()=>{
  const server=app();let wrote=false;
  const db={query:async sql=>{
    if(sql.startsWith('SELECT class_id FROM organization_teacher_classes'))return rows([{class_id:klass}]);
    if(sql.startsWith('SELECT s.code,s.name,s.available,s.sort_order'))return rows([{...catalog[0]},{...catalog[1],available:true}]);
    wrote=true;throw new Error('不应写入');
  }};
  mountTeachingCycles(server,{db,need:(_key,handler)=>handler});
  const body={classId:klass,subject:'数学',topic:'测试',sourceType:'课堂作业',finding:'测试',evidenceNote:'测试',plannedChange:'测试',checkTask:'测试'};
  const route=server.routes.get('POST /api/v1/identity/teaching-cycles');
  const req={organizationUser:{role:'teacher',organization_id:school,user_id:teacher,teacher_subjects:['chinese']},body};
  await assert.rejects(route(req,response()),{status:403});
  await assert.rejects(route({...req,body:{...body,subject:'其他'}},response()),{status:422});
  assert.equal(wrote,false);
});
