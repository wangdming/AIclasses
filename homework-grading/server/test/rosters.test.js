import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import express from 'express';
import {parseRoster,parseRosterFilename,resolveTarget,normalizeRosterFilename,mountTeacherRosterImport,mountRosters,mountScopedRosters} from '../src/rosters.js';
import {rosterNumber,observedNumber} from '../src/student-number.js';

test('数据库学号使用可精确保留的数字文本接口，OCR 的前导零仅用于匹配',()=>{
  assert.equal(rosterNumber('123456789012345678901234567890'),'123456789012345678901234567890');
  assert.equal(rosterNumber(0),'0');
  for(const value of ['001','A1','1.5','-1','1'.repeat(41),Number.MAX_SAFE_INTEGER+1])assert.equal(rosterNumber(value),null);
  assert.equal(observedNumber('００７'),'7');
});

test('名册只接受数字学号并拒绝前导零，跳过姓名空白行',async()=>{
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Sheet1');
  sheet.addRow(['学号','姓名']);sheet.addRow([1,'甲同学']);sheet.addRow(['002',null]);sheet.addRow([3,'乙同学']);sheet.addRow(['004','丙同学']);
  const parsed=await parseRoster(Buffer.from(await book.xlsx.writeBuffer()),'四年级4班.xlsx');
  assert.deepEqual(parsed.rows.map(x=>[x.studentNumber,x.name]),[['1','甲同学'],['3','乙同学']]);
  assert.deepEqual(parsed.skipped.map(x=>x.studentNumber),['002']);
  assert.match(parsed.issues[0],/前导零/);
});

test('同一文件重复学号与缺学号须阻止导入',async()=>{
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Sheet1');
  sheet.addRow(['学号','姓名']);sheet.addRow([1,'甲同学']);sheet.addRow([1,'乙同学']);sheet.addRow([null,'丙同学']);
  const parsed=await parseRoster(Buffer.from(await book.xlsx.writeBuffer()),'四年4班名册.xlsx');
  assert.equal(parsed.rows.length,1);
  assert.equal(parsed.issues.length,2);
});

test('名册文件名接受明确写法和紧凑写法，歧义拒绝',()=>{
  assert.deepEqual(parseRosterFilename('四年级4班班级名单.xlsx'),{gradeNumber:4,classNumber:4,gradeName:'四年级',className:'4班',label:'四年级4班'});
  assert.equal(parseRosterFilename('4年2班.xlsx').label,'四年级2班');
  for(const name of ['四4班班级名单.xlsx','44班.xlsx','四四班.xlsx','四（4）班.xlsx','４４班.xlsx'])assert.equal(parseRosterFilename(name).label,'四年级4班');
  assert.equal(parseRosterFilename('101班.xlsx').label,'十年级1班');
  assert.equal(parseRosterFilename('四年级44班.xlsx').label,'四年级44班');
  assert.throws(()=>parseRosterFilename('111班.xlsx'),/多种解释/);
  assert.throws(()=>parseRosterFilename('十一一班.xlsx'),/多种解释/);
  assert.throws(()=>parseRosterFilename('四年级4班-五年级1班.xlsx'),/多种解释/);
  assert.throws(()=>parseRosterFilename('十三年级4班.xlsx'),/未识别/);
  assert.throws(()=>parseRosterFilename('4班.xlsx'),/未识别/);
  assert.equal(normalizeRosterFilename(Buffer.from('四年级4班.xlsx','utf8').toString('latin1')),'四年级4班.xlsx');
});

test('自动识别目标班级，首导创建，复导更新；同序号歧义拒绝',async()=>{
  const grades=[],classes=[];
  const db={async query(sql,args){
    if(sql.startsWith('SELECT id,name FROM organization_grades'))return {rows:grades.filter(x=>x.org===args[0])};
    if(sql.startsWith('SELECT id,name FROM organization_classes'))return {rows:classes.filter(x=>x.org===args[0]&&x.grade_id===args[1])};
    if(sql.startsWith('INSERT INTO organization_grades')){grades.push({id:args[0],org:args[1],name:args[2]});return {rows:[]};}
    if(sql.startsWith('INSERT INTO organization_classes')){classes.push({id:args[0],org:args[1],grade_id:args[2],name:args[3]});return {rows:[]};}
    throw new Error(`unexpected SQL: ${sql}`);
  }};
  const target=parseRosterFilename('四年级4班.xlsx');
  assert.equal((await resolveTarget(db,'school-a',target)).action,'创建年级和班级');
  const first=await resolveTarget(db,'school-a',target,true);
  assert.equal(first.action,'创建年级和班级');
  assert.equal(first.createdGrade,true);
  assert.equal(first.createdClass,true);
  const second=await resolveTarget(db,'school-a',target,true);
  assert.equal(second.action,'更新已有班级');
  assert.equal(second.classId,first.classId);
  assert.equal(classes.length,1);
  classes[0].name='四4班';
  assert.equal((await resolveTarget(db,'school-a',target,true)).classId,first.classId);
  grades.push({id:'other-grade',org:'school-a',name:'小学四年级'});
  await assert.rejects(resolveTarget(db,'school-a',target,true),/多个同序号年级/);
  assert.equal((await resolveTarget(db,'school-b',target)).action,'创建年级和班级');
});

test('教师只向负责的已有班级预览并导入一份名册，学生默认不能登录',async()=>{
  const orgId='11111111-1111-4111-8111-111111111111',classId='22222222-2222-4222-8222-222222222222',teacherId='33333333-3333-4333-8333-333333333333';
  const calls=[],stored=new Map();
  const db={
    query:async(sql,args)=>{
      calls.push({sql,args});
      if(sql.includes('SELECT c.id,c.name AS class_name'))return {rowCount:1,rows:[{id:classId,class_name:'4班',grade_name:'四年级'}]};
      if(sql.includes('student_number=ANY'))return {rowCount:0,rows:[]};
      throw new Error('unexpected SQL '+sql);
    },
    connect:async()=>{
      let pending=[];
      return {query:async(sql,args=[])=>{
        calls.push({sql,args});
        if(sql==='BEGIN')return {rowCount:0,rows:[]};
        if(sql==='COMMIT'){for(const [number,name] of pending)stored.set(number,name);return {rowCount:0,rows:[]};}
        if(sql==='ROLLBACK'){pending=[];return {rowCount:0,rows:[]};}
        if(sql.includes('SELECT status FROM organizations'))return {rowCount:1,rows:[{status:'active'}]};
        if(sql.includes('SELECT 1 FROM organization_teacher_classes'))return {rowCount:1,rows:[{}]};
        if(sql.includes('SELECT student_number,display_name FROM organization_users')){
          const rows=args[2].filter(n=>stored.has(n)).map(n=>({student_number:n,display_name:stored.get(n)}));
          return {rows,rowCount:rows.length};
        }
        if(sql.includes('INSERT INTO organization_users')){
          for(const row of JSON.parse(args[0]))pending.push([row.number,row.name]);
          return {rowCount:pending.length,rows:[]};
        }
        if(sql.includes('INSERT INTO organization_account_audit'))return {rowCount:1,rows:[]};
        throw new Error('unexpected SQL '+sql);
      },release(){}};
    },
  };
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.organizationUser={role:req.get('x-role')||'teacher',organization_id:orgId,user_id:teacherId};next();});
  const need=(key,fn)=>async(req,res)=>{assert.equal(key,'school.roster.import');try{await fn(req,res);}catch(error){res.status(error.status||500).json({error:error.message});}};
  const allowedClass=async(_req,id)=>{if(id!==classId)throw Object.assign(new Error('无权访问此班级'),{status:403});};
  mountTeacherRosterImport(app,{db,need,allowedClass});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/v1/identity/teacher/classes/'+classId+'/roster';
  try{
    const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('Sheet1');sheet.addRow(['学号','姓名']);sheet.addRow(['1','模拟学生甲']);
    const form=new FormData();form.append('files',new Blob([await workbook.xlsx.writeBuffer()]),'名单.xlsx');
    const previewResponse=await fetch(url+'/preview',{method:'POST',body:form});assert.equal(previewResponse.status,200);
    const preview=(await previewResponse.json()).file;
    assert.equal(preview.destination.classId,classId);assert.equal(preview.rows[0].studentNumber,'1');assert.deepEqual(preview.issues,[]);
    const miniForm=new FormData();miniForm.append('fileName','原始名单.xlsx');
    miniForm.append('files',new Blob([await workbook.xlsx.writeBuffer()]),'wx-temp-file');
    const miniPreviewResponse=await fetch(url+'/preview',{method:'POST',body:miniForm});assert.equal(miniPreviewResponse.status,200);
    const miniPreview=(await miniPreviewResponse.json()).file;
    assert.equal(miniPreview.fileName,'原始名单.xlsx');assert.equal(miniPreview.rows[0].studentNumber,'1');
    const body=JSON.stringify({fileName:preview.fileName,rows:preview.rows});
    const imported=await fetch(url+'/import',{method:'POST',headers:{'content-type':'application/json'},body});
    assert.equal(imported.status,200);assert.deepEqual(await imported.json(),{created:1,unchanged:0,classId});
    assert.equal(stored.get('1'),'模拟学生甲');
    assert.ok(calls.some(({sql,args})=>sql.includes('INSERT INTO organization_users')&&sql.includes("'disabled'")&&args[2]===classId));
    const repeated=await fetch(url+'/import',{method:'POST',headers:{'content-type':'application/json'},body});
    assert.deepEqual(await repeated.json(),{created:0,unchanged:1,classId});
    const denied=await fetch(url.replace(classId,'44444444-4444-4444-8444-444444444444')+'/import',{method:'POST',headers:{'content-type':'application/json'},body});
    assert.equal(denied.status,403);
    const wrongRole=await fetch(url+'/import',{method:'POST',headers:{'content-type':'application/json','x-role':'school_admin'},body});
    assert.equal(wrongRole.status,403);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('学校与平台名册预览接收微信临时文件名对应的原始文件名',async()=>{
  const orgId='11111111-1111-4111-8111-111111111111';
  const db={query:async sql=>{
    if(sql.includes('SELECT id FROM organizations'))return {rows:[{id:orgId}]};
    if(sql.startsWith('SELECT id,name FROM organization_grades'))return {rows:[]};
    throw new Error('unexpected SQL '+sql);
  }};
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.organizationUser={role:'school_admin',organization_id:orgId,user_id:orgId};next();});
  const need=(_key,fn)=>async(req,res)=>{try{await fn(req,res);}catch(error){res.status(error.status||500).json({error:error.message});}};
  mountRosters(app,{db});mountScopedRosters(app,{db,need,allowedClass:async()=>{}});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  try{
    const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('Sheet1');sheet.addRow(['学号','姓名']);sheet.addRow(['1','模拟学生甲']);
    const buffer=await workbook.xlsx.writeBuffer();
    for(const path of ['/api/v1/admin/organizations/'+orgId+'/rosters/preview','/api/v1/identity/manage/rosters/preview']){
      const form=new FormData();form.append('fileName','四年级4班名单.xlsx');form.append('files',new Blob([buffer]),'wx-temp-file');
      const response=await fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',body:form});
      assert.equal(response.status,200,path);
      const data=await response.json();assert.equal(data.files[0].fileName,'四年级4班名单.xlsx');assert.equal(data.files[0].target.label,'四年级4班');
    }
  }finally{await new Promise(resolve=>server.close(resolve));}
});
