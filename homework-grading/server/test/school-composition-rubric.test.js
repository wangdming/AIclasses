import test from 'node:test';
import assert from 'node:assert/strict';
import {Document,Paragraph,Packer} from 'docx';
import {mountSchoolManagement} from '../src/school-management.js';

const org='11111111-1111-4111-8111-111111111111';
const grade='22222222-2222-4222-8222-222222222222';
const gradeOther='33333333-3333-4333-8333-333333333333';
const res=()=>({statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}});

test('学校作文标准按本校年级隔离，保存可提取文字的 DOCX 并提供后续读取',async()=>{
  const routes=new Map(),calls=[];
  const app={};
  for(const method of ['get','post','patch','put','delete'])app[method]=(path,...handlers)=>
    routes.set(method.toUpperCase()+' '+path,handlers);
  const db={query:async(sql,args=[])=>{
    calls.push({sql,args});
    if(sql.includes('FROM organization_grades WHERE organization_id='))
      return {rows:args[1]===grade?[{id:grade,name:'四年级'}]:[]};
    if(sql.includes('INSERT INTO public.organization_composition_rubrics'))
      return {rows:[{source_name:args[2],source_sha256:args[3],updated_at:new Date()}]};
    if(sql.includes('FROM organization_grades g'))return {rows:[{grade_id:grade,grade_name:'四年级',
      source_name:'四年级作文标准.docx',source_sha256:'a'.repeat(64),rubric_text:'内容与结构',updated_at:new Date()}]};
    return {rows:[]};
  }};
  mountSchoolManagement(app,{db,need:(_permission,handler)=>handler});
  const text='四年级作文评分标准：内容具体，结构清楚，语句通顺，书写工整。';
  const file=await Packer.toBuffer(new Document({sections:[{children:[new Paragraph(text)]}]}));
  const request={organizationUser:{organization_id:org,role:'school_admin',user_id:org},
    params:{gradeId:gradeOther},file:{buffer:file,originalname:'四年级作文标准.docx'}};
  const save=routes.get('POST /api/v1/identity/manage/composition-rubrics/:gradeId').at(-1);
  const denied=res();await save(request,denied);
  assert.equal(denied.statusCode,403);
  assert.ok(!calls.some(call=>call.sql.includes('INSERT INTO public.organization_composition_rubrics')));
  request.params.gradeId=grade;
  const saved=res();await save(request,saved);
  assert.equal(saved.statusCode,201);
  assert.equal(saved.body.gradeId,grade);
  const inserted=calls.find(call=>call.sql.includes('INSERT INTO public.organization_composition_rubrics'));
  assert.equal(inserted.args[0],org);
  assert.equal(inserted.args[1],grade);
  assert.match(inserted.args[4],/内容具体/);
  const listed=res();await routes.get('GET /api/v1/identity/manage/composition-rubrics')[0](request,listed);
  assert.equal(listed.body.grades[0].gradeId,grade);
  assert.equal(listed.body.grades[0].text,'内容与结构');
});
