const $=id=>document.getElementById(id),base='/grading-api/api/v1/identity';
async function api(path,method='GET',body){
  const token=sessionStorage.getItem('wswy_role_token');
  const headers=token?{Authorization:'Bearer '+token}:{};
  if(body!==undefined&&!(body instanceof FormData))headers['Content-Type']='application/json';
  const response=await fetch(base+path,{method,credentials:'same-origin',headers,body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||'请求失败');
  return result;
}
function showError(message){$('content').hidden=true;$('error').hidden=false;$('error-message').textContent=message;}
let rosterPreview=null;
function clearRosterPreview(){rosterPreview=null;$('roster-import-result').replaceChildren();$('roster-import-result').hidden=true;$('roster-import-confirm').hidden=true;$('roster-import-status').textContent='';}
function rosterStatus(message,error=false){const target=$('roster-import-status');target.textContent=message;target.classList.toggle('is-error',error);}
function renderClasses(classes){
  const list=$('class-list'),picker=$('roster-import-class'),before=picker.value;
  list.replaceChildren();picker.replaceChildren(new Option('请选择班级',''));
  for(const item of classes){
    const row=document.createElement('div');row.className='compact-item';
    const name=document.createElement('b');name.textContent=item.grade_name+' · '+item.name+(item.is_homeroom?' · 班主任':'');
    const meta=document.createElement('small');meta.textContent=item.student_count+' 名学生';
    row.append(name,meta);list.append(row);
    picker.append(new Option(item.grade_name+' · '+item.name,item.id));
  }
  picker.value=classes.some(item=>item.id===before)?before:'';
  if(!classes.length)list.textContent='尚未分配负责班级，请联系超级管理员。';
}
function renderRosterPreview(file){
  const box=$('roster-import-result');box.replaceChildren();box.hidden=false;
  const title=document.createElement('h4');title.textContent=file.destination.label+' · '+file.fileName;box.append(title);
  const summary=document.createElement('p');summary.textContent=`可导入 ${file.rows.length} 人 · 已有同名同号 ${file.unchanged||0} 人 · 跳过空姓名 ${file.skipped.length} 行`;box.append(summary);
  if(file.rows.length){const sample=document.createElement('p');sample.textContent='前几行：'+file.rows.slice(0,5).map(row=>row.studentNumber+' '+row.name).join('、')+(file.rows.length>5?'……':'');box.append(sample);}
  for(const skipped of file.skipped){const note=document.createElement('p');note.className='teacher-roster-warning';note.textContent=`第 ${skipped.row} 行：${skipped.reason}`;box.append(note);}
  for(const issue of file.issues){const note=document.createElement('p');note.className='teacher-roster-error';note.textContent=issue;box.append(note);}
  $('roster-import-confirm').hidden=!!file.issues.length||!file.rows.length;
}
$('roster-import-class').addEventListener('change',clearRosterPreview);
$('roster-import-file').addEventListener('change',clearRosterPreview);
$('roster-import-preview').addEventListener('click',async()=>{
  const classId=$('roster-import-class').value,file=$('roster-import-file').files?.[0];
  if(!classId)return rosterStatus('请先选择负责班级。',true);
  if(!file)return rosterStatus('请选择一份 .xlsx 名册。',true);
  if(!/\.xlsx$/i.test(file.name)||file.size>2*1024*1024)return rosterStatus('请选择不超过 2 MiB 的 .xlsx 文件。',true);
  const button=$('roster-import-preview');button.disabled=true;clearRosterPreview();rosterStatus('正在预览名册…');
  try{const form=new FormData();form.append('files',file);
    const result=await api('/teacher/classes/'+classId+'/roster/preview','POST',form);
    if($('roster-import-class').value!==classId||$('roster-import-file').files?.[0]!==file)return;
    rosterPreview={classId,file:result.file};renderRosterPreview(result.file);
    rosterStatus(result.file.issues.length?'名册存在问题，请修正文件后重新预览。':'预览完成，请核对班级与学生后确认导入。',!!result.file.issues.length);
  }catch(error){rosterStatus(error.message,true);}finally{button.disabled=false;}
});
$('roster-import-confirm').addEventListener('click',async()=>{
  const preview=rosterPreview;if(!preview||preview.classId!==$('roster-import-class').value||preview.file.issues.length)return;
  const confirmed=window.WswyUI?.confirm?await window.WswyUI.confirm({title:'确认导入学生名册',message:`将 ${preview.file.rows.length} 行学生导入 ${preview.file.destination.label}；同号同名的已有学生会跳过。`,confirmLabel:'确认导入'}):confirm('确定导入当前班级名册吗？');
  if(!confirmed)return;
  const button=$('roster-import-confirm');button.disabled=true;rosterStatus('正在导入名册…');
  try{const result=await api('/teacher/classes/'+preview.classId+'/roster/import','POST',{fileName:preview.file.fileName,rows:preview.file.rows});
    clearRosterPreview();$('roster-import-file').value='';
    const dashboard=await api('/dashboard');renderClasses(window.WswyClassOrder.sort(dashboard.classes||[]));
    rosterStatus(`导入完成：新增 ${result.created} 人，已有 ${result.unchanged} 人。`);
  }catch(error){rosterStatus(error.message,true);}finally{button.disabled=false;}
});
(async()=>{
  try{
    const session=await api('/session');
    if(session.user.mustChangePassword){location.replace('/grading/account.html');return;}
    if(session.user.role!=='teacher'||!session.permissions.includes('portal.view'))throw new Error('此页面仅供教师使用');
    window.WswyTeacherShell?.setSubjects(session.user.teacherSubjects);
    const data=await api('/dashboard');
    data.classes=window.WswyClassOrder.sort(data.classes||[]);
    $('header-school').textContent=session.user.organizationName;
    $('welcome').textContent=session.user.displayName+'，你好';
    $('profile').textContent=session.user.organizationName;
    window.growthCount($('class-count'),data.classes.length);
    window.growthCount($('marking-count'),data.growth.markingCases||0);
    window.growthCount($('essay-count'),data.growth.essayDrafts||0);

    $('as-of').textContent='数据截至 '+new Date(data.asOf).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'});
    renderClasses(data.classes);
    $('roster-import').hidden=!session.permissions.includes('school.roster.import');
    $('content').hidden=false;
  }catch(error){showError(error.message);}
})();
$('logout').addEventListener('click',async()=>{
  await fetch(base+'/logout',{method:'POST',credentials:'same-origin'}).catch(()=>{});
  sessionStorage.removeItem('wswy_role_token');
  location.href='/grading/account.html';
});
