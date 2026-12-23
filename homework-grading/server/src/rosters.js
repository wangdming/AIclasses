import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import multer from 'multer';
import {rosterNumber} from './student-number.js';

const id=()=>crypto.randomUUID();
const error=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const validId=value=>/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(String(value||''));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:2*1024*1024,files:12,parts:24}}).array('files',12);
const uploadOne=multer({storage:multer.memoryStorage(),limits:{fileSize:2*1024*1024,files:1,parts:2}}).array('files',1);
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>{if(!e.status)console.error('roster operation failed',e);res.status(e.status||500).json({error:e.status?e.message:'名册操作失败'});});
const uploadName=(req,file)=>req.files?.length===1&&typeof req.body?.fileName==='string'&&req.body.fileName.length<=120?req.body.fileName:file.originalname;
const singleValue=cell=>{
  const v=cell?.value;
  if(v===null||v===undefined)return '';
  if(typeof v==='number'){
    if(!Number.isSafeInteger(v))error('学号超过 Excel 可精确保存的范围，请将学号列改为文本');
    const format=String(cell.numFmt||'');
    return /^0{2,40}$/.test(format)?String(v).padStart(format.length,'0'):String(v);
  }
  if(typeof v==='string')return v.trim();
  if(typeof v==='object'&&Array.isArray(v.richText))return v.richText.map(x=>x.text||'').join('').trim();
  if(typeof v==='object'&&v.text)return String(v.text).trim();
  if(typeof v==='object'&&v.formula)error('名册不能使用公式，请粘贴为值后重试');
  return String(v).trim();
};
const studentNumber=value=>String(value??'').trim();
const studentName=value=>String(value||'').trim();
const excelNumber=value=>{const text=String(value??'');return text&&text.length<=15?Number(text):text;};
export function normalizeRosterFilename(value){
  const raw=String(value||'');
  const decoded=Buffer.from(raw,'latin1').toString('utf8');
  return !decoded.includes('\ufffd')&&/[\u3400-\u9fff]/.test(decoded)?decoded:raw;
}
const chineseDigits='零一二三四五六七八九';
function numberOf(raw){
  if(/^\d+$/.test(raw))return Number(raw);
  if(raw==='十')return 10;
  const parts=raw.split('十');
  if(parts.length>2)return NaN;
  const digit=s=>s?chineseDigits.indexOf(s):0;
  if(parts.length===2)return (parts[0]?digit(parts[0]):1)*10+digit(parts[1]);
  return digit(raw);
}
const gradeWord=n=>n<=10?'一二三四五六七八九十'[n-1]:n===11?'十一':'十二';
export function parseRosterFilename(fileName){
  const name=normalizeRosterFilename(fileName).normalize('NFKC');
  if(!/\.xlsx$/i.test(name))error('仅支持 .xlsx 文件');
  const han='[一二三四五六七八九十]{1,3}',num=`(?:\\d{1,2}|${han})`,candidates=[];
  const add=(grade,klass)=>{const gradeNumber=numberOf(grade),classNumber=numberOf(klass);if(Number.isInteger(gradeNumber)&&gradeNumber>=1&&gradeNumber<=12&&Number.isInteger(classNumber)&&classNumber>=1&&classNumber<=99)candidates.push([gradeNumber,classNumber]);};
  const explicit=new RegExp(`(${num})\\s*年(?:级)?[\\s._()\\-]*(${num})[\\s)]*班`,'g');
  for(const m of name.matchAll(explicit))add(m[1],m[2]);
  const separated=new RegExp(`(${num})[\\s._()\\-]+(${num})[\\s)]*班`,'g');
  for(const m of name.matchAll(separated))if(!/年(?:级)?[\s._()-]*$/.test(name.slice(0,m.index)))add(m[1],m[2]);
  for(const m of name.matchAll(/([一二三四五六七八九十\d]{2,})班/g)){
    const prefix=name.slice(0,m.index);
    if(/年(?:级)?[\s._()-]*$/.test(prefix))continue;
    const token=m[1];
    for(let start=Math.max(0,token.length-5);start<token.length-1;start++){
      for(let split=start+1;split<token.length;split++){
        const grade=token.slice(start,split),klass=token.slice(split);
        if(/^0/.test(grade)||/^0/.test(klass))continue;
        add(grade,klass);
      }
    }
  }
  const unique=[...new Map(candidates.map(pair=>[pair.join(':'),pair])).values()];
  if(unique.length!==1)error(`${name}：${unique.length?'年级和班级有多种解释':'未识别到年级和班级'}。请改成“四年级4班名单.xlsx”这样的清晰文件名`);
  const [gradeNumber,classNumber]=unique[0];
  return {gradeNumber,classNumber,gradeName:`${gradeWord(gradeNumber)}年级`,className:`${classNumber}班`,label:`${gradeWord(gradeNumber)}年级${classNumber}班`};
}
export function gradeNumberOfName(name){const m=String(name).match(/([一二三四五六七八九十]{1,3}|\d{1,2})年(?:级)?/);return m?numberOf(m[1]):NaN;}
export function classNumberOfName(name,gradeNumber){
  try{const target=parseRosterFilename(`${name}.xlsx`);if(target.gradeNumber===gradeNumber)return target.classNumber;}catch{}
  const m=String(name).match(/([一二三四五六七八九十]{1,3}|\d{1,2})班/);return m?numberOf(m[1]):NaN;
}
export async function resolveTarget(client,organizationId,target,create=false){
  const gradeRows=(await client.query('SELECT id,name FROM organization_grades WHERE organization_id=$1',[organizationId])).rows;
  const grades=gradeRows.filter(g=>gradeNumberOfName(g.name)===target.gradeNumber);
  if(grades.length>1)error(`${target.label}：学校有多个同序号年级，无法确定归属；请先人工整理年级`,409);
  let grade=grades[0],createdGrade=false,createdClass=false;
  const gradeExisted=!!grade;
  if(!grade&&create){grade={id:id(),name:target.gradeName};await client.query('INSERT INTO organization_grades(id,organization_id,name) VALUES($1,$2,$3)',[grade.id,organizationId,grade.name]);createdGrade=true;}
  let klass=null,classExisted=false;
  if(grade){
    const rows=(await client.query('SELECT id,name FROM organization_classes WHERE organization_id=$1 AND grade_id=$2',[organizationId,grade.id])).rows;
    const matches=rows.filter(c=>classNumberOfName(c.name,target.gradeNumber)===target.classNumber);
    if(matches.length>1)error(`${target.label}：该年级有多个同序号班级，无法确定归属；请先人工整理班级`,409);
    klass=matches[0]||null;classExisted=!!klass;
    if(!klass&&create){klass={id:id(),name:target.className};await client.query('INSERT INTO organization_classes(id,organization_id,grade_id,name) VALUES($1,$2,$3,$4)',[klass.id,organizationId,grade.id,klass.name]);createdClass=true;}
  }
  return {classId:klass?.id||null,gradeName:grade?.name||target.gradeName,className:klass?.name||target.className,action:classExisted?'更新已有班级':gradeExisted?'创建班级':'创建年级和班级',createdGrade,createdClass};
}

export async function parseRoster(buffer,fileName='名册.xlsx',assignedTarget=null){
  fileName=normalizeRosterFilename(fileName);
  if(assignedTarget&&!/\.xlsx$/i.test(fileName))error('仅支持 .xlsx 文件');
  const target=assignedTarget||parseRosterFilename(fileName);
  const workbook=new ExcelJS.Workbook();
  try{await workbook.xlsx.load(buffer);}catch{error(`${fileName} 无法读取，请检查是否为有效 Excel 文件`);}
  const sheet=workbook.worksheets.find(s=>singleValue(s.getRow(1).getCell(2))==='姓名');
  if(!sheet)error(`${fileName} 的首行 B 列应为“姓名”，A 列应为学号`);
  if(sheet.rowCount>151)error(`${fileName} 超过 150 名册行，请按班级拆分`);
  const rows=[],skipped=[],issues=[],seen=new Map();
  for(let i=2;i<=sheet.rowCount;i++){
    const row=sheet.getRow(i),number=studentNumber(singleValue(row.getCell(1))),name=studentName(singleValue(row.getCell(2)));
    if(!number&&!name)continue;
    if(!name){skipped.push({row:i,studentNumber:number,reason:'姓名为空，按已转学跳过'});continue;}
    if(!number){issues.push(`第 ${i} 行有姓名但没有学号`);continue;}
    if(!rosterNumber(number)||name.length>80||/[\r\n]/.test(name)){issues.push(`第 ${i} 行的学号须为不带前导零的 1—40 位数字，姓名不能超过 80 字`);continue;}
    if(seen.has(number)){issues.push(`第 ${i} 行与第 ${seen.get(number)} 行学号重复：${number}`);continue;}
    seen.set(number,i);rows.push({row:i,studentNumber:number,name});
  }
  if(!rows.length&&!issues.length)issues.push('未找到可导入的学生');
  return {fileName,sheetName:sheet.name,rows,skipped,issues,target};
}

function validateImportFiles(files,requireClassId=false,assignedClass=false){
  if(!Array.isArray(files)||!files.length||files.length>12)error('一次请选择 1—12 份名册');
  let total=0;const keys=new Map();
  return files.map((file,index)=>{
    if(!Array.isArray(file?.rows)||file.rows.length>150||requireClassId&&!validId(file.classId))error(`第 ${index+1} 份名册的班级或行数无效`);
    const fileName=normalizeRosterFilename(file.fileName).slice(0,120),target=assignedClass?null:parseRosterFilename(fileName);
    if(assignedClass&&!/\.xlsx$/i.test(fileName))error('仅支持 .xlsx 文件');
    const rows=file.rows.map(item=>{
      const number=rosterNumber(item?.studentNumber),name=studentName(item?.name);
      if(number===null||!name||name.length>80||/[\r\n]/.test(name))error('名册学号须为不带前导零的 1—40 位数字，姓名不能为空或超过 80 字');
      const key=`${requireClassId?file.classId:`${target.gradeNumber}:${target.classNumber}`}\u0000${number}`,prior=keys.get(key);
      if(prior&&prior!==name)error(`同一班级的学号 ${number} 对应不同姓名，请先核对`);
      keys.set(key,name);return {studentNumber:number,name};
    });
    total+=rows.length;return {fileName,target,classId:requireClassId?file.classId:null,rows};
  }).filter(file=>file.rows.length);
}

export function mountRosters(app,{db}){
  const query=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  app.post('/api/v1/admin/organizations/:id/rosters/preview',(req,res,next)=>upload(req,res,e=>e?res.status(422).json({error:e.code==='LIMIT_FILE_SIZE'?'单个文件不得超过 2 MiB':'一次最多上传 12 份 .xlsx 名册'}):next()),wrap(async(req,res)=>{
    if(!validId(req.params.id)||!(await query('SELECT id FROM organizations WHERE id=$1',[req.params.id])).length)error('学校不存在',404);
    if(!req.files?.length)error('请选择名册文件');
    const files=[];
    for(const f of req.files){
      const name=uploadName(req,f);
      try{const parsed=await parseRoster(f.buffer,name);parsed.destination=await resolveTarget(db,req.params.id,parsed.target);files.push(parsed);}
      catch(e){if(!e.status)throw e;files.push({fileName:normalizeRosterFilename(name),rows:[],skipped:[],issues:[e.message]});}
    }
    res.json({files});
  }));
  app.post('/api/v1/admin/organizations/:id/rosters/import',wrap(async(req,res)=>{
    if(!validId(req.params.id))error('学校编号无效');
    const files=validateImportFiles(req.body?.files),organizationId=req.params.id;
    if(!files.length)error('没有可导入的学生');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const org=(await client.query('SELECT id,status FROM organizations WHERE id=$1 FOR UPDATE',[organizationId])).rows[0];
      if(!org)error('学校不存在',404);if(org.status!=='active')error('学校已停用',409);
      let created=0,unchanged=0,createdGrades=0,createdClasses=0;const details=[];
      for(const file of files){
        const destination=await resolveTarget(client,organizationId,file.target,true),classId=destination.classId;
        createdGrades+=Number(destination.createdGrade);createdClasses+=Number(destination.createdClass);
        let fileCreated=0,fileUnchanged=0;
        for(const row of file.rows){
          const existing=(await client.query("SELECT id,display_name FROM organization_users WHERE organization_id=$1 AND class_id=$2 AND role='student' AND student_number=$3",[organizationId,classId,row.studentNumber])).rows[0];
          if(existing){if(existing.display_name!==row.name)error(`学号 ${row.studentNumber} 已对应“${existing.display_name}”，与导入姓名“${row.name}”不一致；本批次未写入`,409);unchanged++;fileUnchanged++;continue;}
          const accountId=id(),login='s'+accountId.replaceAll('-','').slice(0,24);
          await client.query("INSERT INTO organization_users(id,organization_id,class_id,login_name,display_name,role,student_number,password_hash,status) VALUES($1,$2,$3,$4,$5,'student',$6,'unprovisioned','disabled')",[accountId,organizationId,classId,login,row.name,row.studentNumber]);
          created++;fileCreated++;
        }
        details.push({fileName:file.fileName,classId,gradeName:destination.gradeName,className:destination.className,action:destination.action,created:fileCreated,unchanged:fileUnchanged});
      }
      await client.query('INSERT INTO organization_account_audit(id,organization_id,action,actor_kind) VALUES($1,$2,$3,$4)',[id(),organizationId,'roster_imported','platform_admin']);
      await client.query('COMMIT');res.json({created,unchanged,createdGrades,createdClasses,details});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});if(e.code==='23505')error('并发导入遇到重复学号，请重新预览并导入',409);throw e;}finally{client.release();}
  }));
  app.get('/api/v1/admin/organizations/:id/classes/:classId/roster.xlsx',wrap(async(req,res)=>{
    if(!validId(req.params.id)||!validId(req.params.classId))error('学校或班级编号无效');
    const info=(await query('SELECT c.name AS class_name,g.name AS grade_name FROM organization_classes c JOIN organization_grades g ON g.id=c.grade_id WHERE c.organization_id=$1 AND c.id=$2',[req.params.id,req.params.classId]))[0];
    if(!info)error('班级不属于当前学校',404);
    const students=await query("SELECT student_number,display_name FROM organization_users WHERE organization_id=$1 AND class_id=$2 AND role='student' ORDER BY student_number NULLS LAST,display_name",[req.params.id,req.params.classId]);
    const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('Sheet1');
    sheet.columns=[{header:'学号',key:'number',width:18},{header:'姓名',key:'name',width:20}];
    sheet.getRow(1).font={bold:true};
    for(const student of students){const row=sheet.addRow({number:excelNumber(student.student_number),name:student.display_name});if(String(student.student_number).length>15)row.getCell(1).numFmt='@';}
    const buffer=Buffer.from(await workbook.xlsx.writeBuffer());
    const gradeNumber=gradeNumberOfName(info.grade_name),classNumber=classNumberOfName(info.class_name,gradeNumber);
    const filename=gradeNumber>=1&&gradeNumber<=12&&classNumber>=1&&classNumber<=99?`${gradeWord(gradeNumber)}年级${classNumber}班-班级名册.xlsx`:`${info.grade_name}-${info.class_name}-班级名册.xlsx`;
    res.set({'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(filename)}`});res.send(buffer);
  }));
}

export function mountScopedRosters(app,{db,need,allowedClass}){
  const query=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  const requireRole=req=>{if(req.organizationUser.role!=='school_admin')error('仅本校管理员可维护名册',403);};
  app.post('/api/v1/identity/manage/rosters/preview',need('school.roster.manage',async(req,res)=>{
    requireRole(req);
    await new Promise((resolve,reject)=>upload(req,res,e=>e?reject(error(e.code==='LIMIT_FILE_SIZE'?'单个文件不得超过 2 MiB':'一次最多上传 12 份 .xlsx 名册')):resolve()));
    if(!req.files?.length)error('请选择名册文件');const files=[];
    for(const f of req.files){const name=uploadName(req,f);try{const parsed=await parseRoster(f.buffer,name);parsed.destination=await resolveTarget(db,req.organizationUser.organization_id,parsed.target);files.push(parsed);}catch(e){if(!e.status)throw e;files.push({fileName:normalizeRosterFilename(name),rows:[],skipped:[],issues:[e.message]});}}
    res.json({files});
  }));
  app.post('/api/v1/identity/manage/rosters/import',need('school.roster.manage',async(req,res)=>{
    requireRole(req);const files=validateImportFiles(req.body?.files),orgId=req.organizationUser.organization_id;
    if(!files.length)error('没有可导入的学生');
    const client=await db.connect();
    try{await client.query('BEGIN');
      const org=(await client.query('SELECT status FROM organizations WHERE id=$1 FOR UPDATE',[orgId])).rows[0];if(org?.status!=='active')error('学校已停用',409);
      let created=0,unchanged=0,createdGrades=0,createdClasses=0;const details=[];
      for(const file of files){let fileCreated=0,fileUnchanged=0;
        const destination=await resolveTarget(client,orgId,file.target,true),classId=destination.classId;
        createdGrades+=Number(destination.createdGrade);createdClasses+=Number(destination.createdClass);
        for(const row of file.rows){
          const existing=(await client.query("SELECT display_name FROM organization_users WHERE organization_id=$1 AND class_id=$2 AND role='student' AND student_number=$3",[orgId,classId,row.studentNumber])).rows[0];
          if(existing){if(existing.display_name!==row.name)error(`学号 ${row.studentNumber} 已对应“${existing.display_name}”，与导入姓名“${row.name}”不一致；本批次未写入`,409);unchanged++;fileUnchanged++;continue;}
          const accountId=id(),login='s'+accountId.replaceAll('-','').slice(0,24);
          await client.query("INSERT INTO organization_users(id,organization_id,class_id,login_name,display_name,role,student_number,password_hash,status) VALUES($1,$2,$3,$4,$5,'student',$6,'unprovisioned','disabled')",[accountId,orgId,classId,login,row.name,row.studentNumber]);created++;fileCreated++;
        }details.push({fileName:file.fileName,gradeName:destination.gradeName,className:destination.className,action:destination.action,created:fileCreated,unchanged:fileUnchanged});
      }
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[id(),orgId,req.organizationUser.user_id,'roster_imported',req.organizationUser.role]);
      await client.query('COMMIT');res.json({created,unchanged,createdGrades,createdClasses,details});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});if(e.code==='23505')error('并发导入遇到重复学号，请重新预览并导入',409);throw e;}finally{client.release();}
  }));
  app.get('/api/v1/identity/manage/classes/:classId/roster.xlsx',need('school.roster.manage',async(req,res)=>{
    requireRole(req);await allowedClass(req,req.params.classId);const orgId=req.organizationUser.organization_id;
    const info=(await query('SELECT c.name AS class_name,g.name AS grade_name FROM organization_classes c JOIN organization_grades g ON g.id=c.grade_id WHERE c.organization_id=$1 AND c.id=$2',[orgId,req.params.classId]))[0];if(!info)error('班级不存在',404);
    const students=await query("SELECT student_number,display_name FROM organization_users WHERE organization_id=$1 AND class_id=$2 AND role='student' ORDER BY student_number NULLS LAST,display_name",[orgId,req.params.classId]);
    const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('Sheet1');sheet.columns=[{header:'学号',key:'number',width:18},{header:'姓名',key:'name',width:20}];sheet.getRow(1).font={bold:true};
    for(const student of students){const row=sheet.addRow({number:excelNumber(student.student_number),name:student.display_name});if(String(student.student_number).length>15)row.getCell(1).numFmt='@';}
    const gradeNumber=gradeNumberOfName(info.grade_name),classNumber=classNumberOfName(info.class_name,gradeNumber);
    const buffer=Buffer.from(await workbook.xlsx.writeBuffer()),filename=gradeNumber>=1&&gradeNumber<=12&&classNumber>=1&&classNumber<=99?`${gradeWord(gradeNumber)}年级${classNumber}班-班级名册.xlsx`:`${info.grade_name}-${info.class_name}-班级名册.xlsx`;
    res.set({'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(filename)}`});res.send(buffer);
  }));
}

export function mountTeacherRosterImport(app,{db,need,allowedClass,uploadAdmission}){
  const teacher=req=>{if(req.organizationUser?.role!=='teacher')error('仅教师可导入本人负责班级的名册',403);};
  async function destination(req){
    teacher(req);
    await allowedClass(req,req.params.classId);
    const result=await db.query(`SELECT c.id,c.name AS class_name,g.name AS grade_name FROM organization_classes c
      JOIN organization_grades g ON g.id=c.grade_id AND g.organization_id=c.organization_id
      WHERE c.id=$1 AND c.organization_id=$2`,[req.params.classId,req.organizationUser.organization_id]);
    if(!result.rowCount)error('班级不存在',404);
    return result.rows[0];
  }
  app.post('/api/v1/identity/teacher/classes/:classId/roster/preview',need('school.roster.import',async(req,res)=>{
    const klass=await destination(req);
    if(uploadAdmission&&!uploadAdmission.acquire(req,res,req.organizationUser.user_id))return;
    await new Promise((resolve,reject)=>uploadOne(req,res,issue=>issue?reject(Object.assign(new Error(issue.code==='LIMIT_FILE_SIZE'?'文件不得超过 2 MiB':'一次只能上传一份 .xlsx 名册'),{status:422})):resolve()));
    if(req.files?.length!==1)error('请选择一份 .xlsx 名册');
    const file=req.files[0],target={classId:klass.id,gradeName:klass.grade_name,className:klass.class_name,label:klass.grade_name+' · '+klass.class_name};
    const suppliedName=typeof req.body?.fileName==='string'&&req.body.fileName.length<=120?req.body.fileName:null;
    const parsed=await parseRoster(file.buffer,suppliedName||file.originalname,target);
    const numbers=parsed.rows.map(row=>row.studentNumber);
    const existing=numbers.length?(await db.query(`SELECT student_number,display_name FROM organization_users
      WHERE organization_id=$1 AND class_id=$2 AND role='student' AND student_number=ANY($3::numeric[])`,[req.organizationUser.organization_id,klass.id,numbers])).rows:[];
    const names=new Map(existing.map(row=>[row.student_number,row.display_name]));
    for(const row of parsed.rows)if(names.has(row.studentNumber)&&names.get(row.studentNumber)!==row.name)parsed.issues.push(`第 ${row.row} 行学号 ${row.studentNumber} 与现有名册姓名不一致`);
    res.json({file:{...parsed,destination:target,unchanged:parsed.rows.filter(row=>names.get(row.studentNumber)===row.name).length}});
  }));
  app.post('/api/v1/identity/teacher/classes/:classId/roster/import',need('school.roster.import',async(req,res)=>{
    const klass=await destination(req),orgId=req.organizationUser.organization_id,teacherId=req.organizationUser.user_id;
    const files=validateImportFiles([{fileName:req.body?.fileName,classId:klass.id,rows:req.body?.rows}],true,true);
    if(files.length!==1)error('没有可导入的学生');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const org=await client.query('SELECT status FROM organizations WHERE id=$1 FOR UPDATE',[orgId]);
      if(org.rows[0]?.status!=='active')error('学校已停用',409);
      const assignment=await client.query(`SELECT 1 FROM organization_teacher_classes WHERE organization_id=$1 AND teacher_id=$2 AND class_id=$3 FOR KEY SHARE`,[orgId,teacherId,klass.id]);
      if(!assignment.rowCount)error('该班级已不在你的负责范围内',403);
      const incoming=files[0].rows;
      const existing=new Map((await client.query(`SELECT student_number,display_name FROM organization_users
        WHERE organization_id=$1 AND class_id=$2 AND role='student' AND student_number=ANY($3::text[]) FOR UPDATE`,
        [orgId,klass.id,incoming.map(row=>row.studentNumber)])).rows.map(row=>[row.student_number,row.display_name]));
      const changes=[];
      for(const row of incoming){
        if(existing.has(row.studentNumber)){
          if(existing.get(row.studentNumber)!==row.name)error(`学号 ${row.studentNumber} 的姓名与现有名册不一致，本次未写入`,409);
        }else changes.push({id:id(),name:row.name,number:row.studentNumber});
      }
      const created=changes.length,unchanged=incoming.length-created;
      if(created)await client.query(`INSERT INTO organization_users(id,organization_id,class_id,login_name,display_name,role,student_number,password_hash,status)
        SELECT r.id,$2,$3,'s'||left(replace(r.id::text,'-',''),24),r.name,'student',r.number,'unprovisioned','disabled'
        FROM jsonb_to_recordset($1::jsonb) AS r(id uuid,name text,number text)`,[JSON.stringify(changes),orgId,klass.id]);
      await client.query(`INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind)
        VALUES($1,$2,$3,'roster_imported','teacher')`,[id(),orgId,teacherId]);
      await client.query('COMMIT');
      res.json({created,unchanged,classId:klass.id});
    }catch(issue){await client.query('ROLLBACK').catch(()=>{});if(issue.code==='23505')error('同班学号已被其他导入占用，请重新预览',409);throw issue;}finally{client.release();}
  }));
}
