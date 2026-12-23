import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {mountTimedBlankTemplate} from '../src/timed-blank-template.js';
import {workerRouteNeedsLease} from '../src/class-workspaces.js';

const teacher='33333333-3333-4333-8333-333333333333';
const other='44444444-4444-4444-8444-444444444444';
const routes=()=>({handlers:new Map(),get(url,...items){this.handlers.set('GET '+url,items.at(-1));},
  post(url,...items){this.handlers.set('POST '+url,items.at(-1));}});
const response=()=>({statusCode:200,status(code){this.statusCode=code;return this;},
  set(){return this;},json(value){this.body=value;return this;}});
const rows=value=>({rows:value,rowCount:value.length});

test('空白试卷上传须是真实 PDF，记录教师和文件哈希，状态只供所属教师查询',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'blank-template-test-'));
  let stored;
  const db={query:async(sql,args)=>{
    if(sql.includes('INSERT INTO timed_blank_template_jobs')){stored={id:args[0],teacher:args[1],file:args[2],sha:args[5]};return rows([]);}
    if(sql.includes('SELECT * FROM timed_blank_template_jobs'))return rows(args[1]===teacher?[{id:stored.id,status:'queued'}]:[]);
    return rows([]);
  }};
  const app=routes();mountTimedBlankTemplate(app,{db,imageDir:dir});
  const upload=app.handlers.get('POST /api/v1/timed-homework/blank-template');
  const status=app.handlers.get('GET /api/v1/timed-homework/blank-template/:id');
  try{
    const invalid=response();await upload({teacherId:teacher,file:{originalname:'paper.pdf',buffer:Buffer.from('not a pdf')}},invalid);
    assert.equal(invalid.statusCode,422);
    const valid=response();await upload({teacherId:teacher,file:{originalname:'paper.pdf',buffer:Buffer.from('%PDF-1.7\n')}},valid);
    assert.equal(valid.statusCode,202);assert.equal(stored.teacher,teacher);
    assert.match(stored.sha,/^[0-9a-f]{64}$/);assert.equal((await fs.readFile(stored.file,'utf8')),'%PDF-1.7\n');
    const mini=response();await upload({teacherId:teacher,body:{fileName:'模拟试卷.pdf'},file:{originalname:'wx-temp-file',buffer:Buffer.from('%PDF-1.7\n')}},mini);
    assert.equal(mini.statusCode,202);assert.match(stored.file,/\.pdf$/);
    const denied=response();await status({teacherId:other,params:{id:stored.id}},denied);
    assert.equal(denied.statusCode,404);
    const owned=response();await status({teacherId:teacher,params:{id:stored.id}},owned);
    assert.equal(owned.body.status,'queued');
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('空白试卷 worker 接口受班级学校租约保护',()=>{
  assert.equal(workerRouteNeedsLease('/timed-homework/blank-template/jobs/next'),true);
  assert.equal(workerRouteNeedsLease('/timed-homework/blank-template/jobs/00000000-0000-0000-0000-000000000000/source'),true);
  assert.equal(workerRouteNeedsLease('/timed-homework/blank-template'),false);
});
