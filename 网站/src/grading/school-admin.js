const $=id=>document.getElementById(id),base='/grading-api/api/v1/identity';
let session=null,structure={grades:[],classes:[]},members=[],activeView='overview',preview=[],editingTeacher=null,editingStudent=null,credential=null,toastTimer;
const actionLabels={grade_created:'添加年级',class_created:'添加班级',class_deleted:'删除班级',teacher_created:'注册教师',teacher_profile_updated:'维护教师',teacher_classes_changed:'调整任教',password_reset:'重置密码',student_roster_created:'添加学生',student_roster_updated:'修改学生',student_roster_deleted:'删除学生',class_roster_cleared:'清空班级名册',student_account_activated:'开通学生登录',roster_imported:'导入名册',composition_rubric_updated:'维护作文评分标准',parent_homework_upload_enabled_at_registration:'注册时系统开放家长拍照',student_profile_class_enabled:'开放班级长期学情',student_profile_class_disabled:'关闭班级长期学情',student_practice_class_enabled:'开放班级逐人练习',student_practice_class_disabled:'关闭班级逐人练习'};
const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=String(text);return node;};
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3500);}
async function api(path,method='GET',body){const token=sessionStorage.getItem('wswy_role_token'),form=body instanceof FormData;const response=await fetch(base+path,{method,credentials:'same-origin',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body&&!form?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:form?body:JSON.stringify(body)});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||`请求失败 ${response.status}`);return data;}
function confirmAction(title,message,confirmLabel='确定'){return new Promise(resolve=>{const dialog=$('action-dialog');$('action-title').textContent=title;$('action-message').textContent=message;$('action-confirm').textContent=confirmLabel;let finished=false;const done=value=>{if(finished)return;finished=true;dialog.close();resolve(value);};$('action-cancel').onclick=()=>done(false);$('action-confirm').onclick=()=>done(true);dialog.oncancel=e=>{e.preventDefault();done(false);};dialog.showModal();$('action-confirm').focus();});}
function option(value,label){const node=el('option','',label);node.value=value;return node;}
function showView(view){if(!['overview','teachers','roster','structure','composition-rubrics','student-profile-settings','audit'].includes(view))view='overview';activeView=view;for(const area of document.querySelectorAll('[data-view]'))area.hidden=area.dataset.view!==view;for(const button of document.querySelectorAll('[data-view-link]')){if(button.dataset.viewLink===view)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');}history.replaceState(null,'','#'+view);document.querySelector('.app-shell').classList.remove('nav-open');$('nav-toggle').setAttribute('aria-expanded','false');window.scrollTo({top:0,behavior:'instant'});if(view==='composition-rubrics')refreshCompositionRubrics().catch(error=>toast(error.message));if(view==='student-profile-settings'){refreshStudentProfileSettings().catch(error=>toast(error.message));refreshStudentPracticeSettings().catch(error=>toast(error.message));}}
async function refreshCompositionRubrics(){
  const data=await api('/manage/composition-rubrics'),list=$('composition-rubrics-list');list.replaceChildren();
  for(const grade of data.grades||[]){
    const row=el('div','school-rubric-row'),head=el('strong','',grade.gradeName),
      state=el('p','muted',grade.sourceName?`已上传：${grade.sourceName}`:'尚未上传本校评分标准'),
      input=el('input'),button=el('button','secondary',grade.sourceName?'替换文件':'上传文件');
    input.type='file';input.accept='.pdf,.docx';input.setAttribute('aria-label',`${grade.gradeName}作文评分标准文件`);
    button.type='button';button.onclick=async()=>{
      const file=input.files?.[0];if(!file)return toast('请选择 PDF 或 DOCX 文件');
      const form=new FormData();form.append('file',file);form.append('fileName',file.name);
      button.disabled=true;
      try{await api('/manage/composition-rubrics/'+grade.gradeId,'POST',form);
        $('composition-rubrics-status').textContent=`${grade.gradeName}评分标准已保存，新批改任务将使用。`;
        await refreshCompositionRubrics();toast('评分标准已保存');
      }catch(error){toast(error.message);}finally{button.disabled=false;}
    };
    row.append(head,state,input,button);
    if(grade.text){const details=el('details'),summary=el('summary','','查看提取文字'),body=el('pre','school-rubric-text',grade.text);
      details.append(summary,body);row.append(details);}
    list.append(row);
  }
  if(!list.children.length)list.append(el('p','school-empty','尚无年级，请先在“年级班级”添加。'));
}
function classLabel(c){return `${c.grade_name||structure.grades.find(g=>g.id===c.grade_id)?.name||''} · ${c.name}`;}
async function refreshStudentProfileSettings(){
  const list=$('student-profile-settings-list');list.replaceChildren();
  const data=await api('/manage/student-profile-settings');
  for(const item of data.classes||[]){
    const row=el('div','school-row'),actions=el('div','school-row-actions');
    const button=actionButton(item.enabled?'关闭学情功能':'确认审定后开放',async()=>{
      const enabled=!item.enabled;
      if(enabled&&!await confirmAction('开放班级长期学情',`请确认学校已审定 ${item.grade_name} · ${item.name} 的长期学情使用范围、证据处理与个人信息保护安排。教师发布前仍需逐条核对。`,'已审定，开放'))return;
      if(!enabled&&!await confirmAction('关闭班级长期学情',`关闭 ${item.grade_name} · ${item.name} 的新增草案与发布？已保存版本将保留供授权教师回看和审计。`,'确认关闭'))return;
      button.disabled=true;
      try{await api('/manage/student-profile-settings/'+item.id,'PATCH',{enabled,schoolReviewed:enabled});await refreshStudentProfileSettings();$('student-profile-settings-status').textContent=enabled?'已开放班级长期学情':'已关闭班级长期学情';}
      catch(error){toast(error.message);button.disabled=false;}
    });
    actions.append(button);
    row.append(rowInfo(`${item.grade_name} · ${item.name}`,item.enabled?'已开放':'未开放'),actions);
    list.append(row);
  }
  if(!list.children.length)list.append(el('p','school-empty','尚无班级。'));
}
async function refreshStudentPracticeSettings(){
  const list=$('student-practice-settings-list');list.replaceChildren();
  const data=await api('/manage/student-practice-settings');
  for(const item of data.classes||[]){
    const row=el('div','school-row'),actions=el('div','school-row-actions');
    const button=actionButton(item.enabled?'关闭逐人练习':'确认审定后开放',async()=>{
      const enabled=!item.enabled;
      if(enabled&&!await confirmAction('开放班级逐人练习',
        `请确认学校已审定 ${item.grade_name} · ${item.name} 的逐人练习使用范围和个人信息保护安排。教师只可提交本人原创资源，逐题核对后发放。`,'已审定，开放'))return;
      if(!enabled&&!await confirmAction('关闭班级逐人练习',
        `关闭 ${item.grade_name} · ${item.name} 的新增练习草案与发放？已保存记录仍供授权教师回看。`,'确认关闭'))return;
      button.disabled=true;
      try{await api('/manage/student-practice-settings/'+item.id,'PATCH',{enabled,schoolReviewed:enabled});
        await refreshStudentPracticeSettings();
        $('student-practice-settings-status').textContent=enabled?'已开放班级逐人练习':'已关闭班级逐人练习';}
      catch(error){toast(error.message);button.disabled=false;}
    });
    actions.append(button);
    row.append(rowInfo(`${item.grade_name} · ${item.name}`,item.enabled?'已开放':'未开放'),actions);
    list.append(row);
  }
  if(!list.children.length)list.append(el('p','school-empty','尚无班级。'));
}
function fillSelect(node,classes,placeholder){const value=node.value;node.replaceChildren();if(placeholder)node.append(option('',placeholder));for(const c of classes)node.append(option(c.id,classLabel(c)));if([...node.options].some(x=>x.value===value)&&value)node.value=value;else if(classes.length)node.value=classes[0].id;}
function renderChecks(container,chosen=[],onChange){container.replaceChildren();for(const c of structure.classes){const label=el('label','school-checkbox'),input=el('input');input.type='checkbox';input.value=c.id;input.checked=chosen.includes(c.id);if(onChange)input.addEventListener('change',onChange);label.append(input,document.createTextNode(classLabel(c)));container.append(label);}if(!structure.classes.length)container.append(el('p','muted','尚无班级，请先在“年级班级”添加。'));}
const checked=id=>[...$(id).querySelectorAll('input:checked')].map(x=>x.value);
function renderStructure(){for(const id of ['roster-class','export-class','student-class','edit-student-class'])fillSelect($(id),structure.classes,id==='roster-class'?'选择班级':null);for(const id of ['class-grade','new-class-grade']){const node=$(id),value=node.value;node.replaceChildren(option('','选择年级'));for(const grade of structure.grades)node.append(option(grade.id,grade.name));node.value=value;}
  renderChecks($('teacher-classes'));renderChecks($('teacher-homeroom'));const list=$('classes-list');list.replaceChildren();for(const c of structure.classes){const row=el('div','school-row'),info=el('div'),actions=el('div','school-row-actions'),button=el('button','secondary danger','删除空班级');button.type='button';info.append(el('strong','',classLabel(c)));button.onclick=async()=>{if(!await confirmAction('删除班级',`删除 ${classLabel(c)}？仅空班级可删除。`,'删除'))return;try{await api('/manage/classes/'+c.id,'DELETE');await refresh();toast('班级已删除');}catch(e){toast(e.message);}};actions.append(button);row.append(info,actions);list.append(row);}if(!list.children.length)list.append(el('p','school-empty','尚无班级。'));}
function rowInfo(title,subtitle){const info=el('div');info.append(el('strong','',title),el('small','',subtitle));return info;}
function actionButton(label,fn,danger=false){const button=el('button',danger?'secondary danger':'secondary',label);button.type='button';button.onclick=fn;return button;}
function renderTeachers(){const list=$('teachers-list');list.replaceChildren();for(const teacher of members.filter(x=>x.role==='teacher')){const names=(teacher.teacher_classes||[]).map(x=>`${x.className}${x.isHomeroom?'（班主任）':''}`).join('、')||'未分配班级';const subjects=(teacher.teacher_subjects||[]).map(x=>({chinese:'语文',math:'数学',english:'英语'}[x]||x)).join('、')||'未设置科目';const row=el('div','school-row'),actions=el('div','school-row-actions');actions.append(actionButton('维护账号',()=>openTeacher(teacher)));row.append(rowInfo(teacher.display_name,`${teacher.phone||'未设置手机号'} · ${subjects} · ${teacher.status==='active'?'启用':'停用'} · ${names}`),actions);list.append(row);}if(!list.children.length)list.append(el('p','school-empty','暂无教师。'));}
function renderStudents(){const classId=$('roster-class').value,list=$('students-list');list.replaceChildren();const students=window.WswyRosterSearch.sort(members.filter(x=>x.role==='student'&&x.class_id===classId));for(const student of students){const row=el('div','school-row'),actions=el('div','school-row-actions');actions.append(actionButton('维护',()=>openStudent(student)));if(!student.login_provisioned)actions.append(actionButton('开通登录',()=>openStudentActivation(student)));actions.append(actionButton('删除',async()=>{if(!await confirmAction('删除学生',`从名册删除 ${student.display_name}（学号 ${student.student_number}）？`,'删除'))return;try{await api('/manage/students/'+student.id,'DELETE');await refresh();toast('学生已删除');}catch(e){toast(e.message);}},true));row.append(rowInfo(`${student.student_number}　${student.display_name}`,student.status==='active'?'已开通登录':'名册记录 · 未开通登录'),actions);list.append(row);}if(!list.children.length)list.append(el('p','school-empty',classId?'该班级暂无学生。':'请选择班级。'));$('clear-class-roster').hidden=!classId||!students.length;}
function renderAudit(events,target){const box=$(target);box.replaceChildren();for(const event of events){const row=el('div','school-row');row.append(rowInfo(actionLabels[event.action]||event.action,`${new Date(event.created_at).toLocaleString('zh-CN')} · ${event.actor_kind==='school_admin'?'学校管理员':'超级管理员'}`));box.append(row);}if(!box.children.length)box.append(el('p','school-empty','暂无操作记录。'));}
function renderDashboard(data){const c=data.counts||{};$('overview-school').textContent=data.school||session.user.organizationName;$('header-school').textContent=session.user.organizationName;$('welcome').textContent=`${session.user.displayName}，你好`;const map={teachers:'count-teachers',students:'count-students',classes:'count-classes',grades:'count-grades',assignments:'count-assignments',teaching_notes:'count-teaching',homeworkDesigns:'count-designs',markingCases:'count-marking',markedPages:'count-pages',essayDrafts:'count-drafts',talkNotes:'count-talks'};for(const [key,target] of Object.entries(map))$(target).textContent=Number.isFinite(Number(c[key]))?Number(c[key]).toLocaleString('zh-CN'):'—';renderAudit(data.recent||[],'recent-audit');}
async function refreshParentHomeworkSetting(){
  const button=$('parent-homework-setting-toggle');
  const current=await api('/manage/parent-homework-setting');
  button.dataset.approved=String(current.approved);
  button.textContent=current.approved?'关闭家长自愿拍照':'开放家长自愿拍照';
  $('parent-homework-setting-status').textContent=current.approved?'已开放：教师仍须逐项选择，家长填写学生与班主任资料匹配后绑定设备。':'未开放：新作业只能由教师收纸本和拍照；重新开放须由学校管理员确认。';
}
$('parent-homework-setting-toggle').onclick=async()=>{
  const button=$('parent-homework-setting-toggle'),approved=button.dataset.approved!=='true';
  if(approved&&!await confirmAction('开放家长自愿拍照','请确认学校已审定此使用场景、个人信息保护安排，并告知家长按学校、学生和班主任全名匹配后即绑定。此操作不会强制家长拍照。','确认开放'))return;
  try{await api('/manage/parent-homework-setting','PATCH',{approved,schoolReviewed:approved});await refreshParentHomeworkSetting();toast(approved?'家长拍照渠道已开放':'家长拍照渠道已关闭');}catch(e){toast(e.message);}
};
async function refresh(){const [dashboard,structureData,memberData]=await Promise.all([api('/manage/dashboard'),api('/manage/structure'),api('/manage/members')]);structure={...structureData,grades:window.WswyClassOrder.sortGrades(structureData.grades||[]),classes:window.WswyClassOrder.sort(structureData.classes||[],structureData.grades||[])};members=memberData.members||[];renderDashboard(dashboard);renderStructure();renderTeachers();renderStudents();}
function showCredential(data){if(!data.temporaryPassword){toast('已关联该手机号的现有账号，沿用原密码登录');return;}credential={phone:data.phone,temporaryPassword:data.temporaryPassword};$('credential-phone').textContent=credential.phone;$('credential-password').textContent=credential.temporaryPassword;$('credential-dialog').showModal();}
async function confirmedAccountId(phone,name,role='教师'){const found=await api('/manage/accounts/lookup?phone='+encodeURIComponent(phone));if(!found.exists)return null;const yes=await confirmAction('确认关联已有账号',`手机号 ${phone} 已有统一账号。请核对这确实是 ${name} 本人的手机号；关联后将沿用原密码登录${role}身份。`,'确认关联');if(!yes)throw new Error('已取消关联');return found.accountId;}
function openTeacher(teacher){editingTeacher=teacher;$('edit-teacher-name').value=teacher.display_name;$('edit-teacher-phone').value=teacher.phone||'';$('edit-teacher-status').value=teacher.status;for(const input of $('edit-teacher-subjects').querySelectorAll('input'))input.checked=(teacher.teacher_subjects||[]).includes(input.value);const assigned=(teacher.teacher_classes||[]).map(x=>x.classId),homeroom=(teacher.teacher_classes||[]).filter(x=>x.isHomeroom).map(x=>x.classId);renderChecks($('edit-teacher-classes'),assigned);renderChecks($('edit-teacher-homeroom'),homeroom);$('teacher-dialog-title').textContent=`维护教师 · ${teacher.display_name}`;$('teacher-dialog').showModal();}
function openStudentActivation(student){editingStudent=student;$('student-activate-title').textContent=`开通学生登录 · ${student.display_name}`;$('student-activate-phone').value='';$('student-activate-dialog').showModal();}
function openStudent(student){editingStudent=student;$('edit-student-class').value=student.class_id;$('edit-student-number').value=student.student_number;$('edit-student-name').value=student.display_name;$('student-dialog-title').textContent=`维护学生 · ${student.display_name}`;$('student-dialog').showModal();}
document.querySelectorAll('[data-view-link]').forEach(button=>button.onclick=()=>showView(button.dataset.viewLink));document.querySelectorAll('[data-jump]').forEach(button=>button.onclick=()=>showView(button.dataset.jump));
$('roster-class').onchange=renderStudents;
$('roster-files').onchange=()=>{preview=[];$('roster-preview').replaceChildren();const count=$('roster-files').files.length;$('roster-import-button').disabled=!count;$('roster-result').textContent=count?`已选择 ${count} 份名册，点击“导入”后将先核对内容。`:'';};
$('teacher-form').onsubmit=async e=>{e.preventDefault();const classIds=checked('teacher-classes'),homeroomClassIds=checked('teacher-homeroom'),teacherSubjects=checked('teacher-subjects'),name=$('teacher-name').value.trim(),phone=$('teacher-phone').value.trim(),newName=$('new-class-name').value.trim();if(!teacherSubjects.length)return toast('请选择负责科目');if(homeroomClassIds.some(x=>!classIds.includes(x)))return toast('班主任班级须先选为负责班级');if(!classIds.length&&!newName)return toast('请选择或新建负责班级');const newClass=newName?{gradeId:$('new-class-grade').value,name:newName,isHomeroom:$('new-class-homeroom').checked}:null;if(newClass&&!newClass.gradeId)return toast('请选择新班级所属年级');try{const existingAccountId=await confirmedAccountId(phone,name),result=await api('/manage/teachers','POST',{phone,displayName:name,classIds,homeroomClassIds,teacherSubjects,newClass,confirmedAccountId:existingAccountId});$('teacher-form').reset();await refresh();showCredential(result);toast('教师已注册');}catch(error){toast(error.message);}};
$('teacher-edit-form').onsubmit=async e=>{e.preventDefault();if(!editingTeacher)return;const classIds=checked('edit-teacher-classes'),homeroomClassIds=checked('edit-teacher-homeroom'),teacherSubjects=checked('edit-teacher-subjects'),phone=$('edit-teacher-phone').value.trim(),changed=phone!==editingTeacher.phone;if(!teacherSubjects.length)return toast('请选择负责科目');if(homeroomClassIds.some(x=>!classIds.includes(x)))return toast('班主任班级须先选为负责班级');if(!classIds.length)return toast('至少选择一个负责班级');if(changed&&!await confirmAction('修改登录手机号','手机号属于统一账号；修改后该账号全部身份将使用新号码登录，并退出所有设备。','确认修改'))return;try{const result=await api('/manage/teachers/'+editingTeacher.id+'/profile','PATCH',{displayName:$('edit-teacher-name').value.trim(),phone,status:$('edit-teacher-status').value,classIds,homeroomClassIds,teacherSubjects,confirmGlobalPhoneChange:changed});$('teacher-dialog').close();await refresh();toast(result.phoneChanged?'手机号已更新，相关设备已退出':'教师信息已更新');}catch(error){toast(error.message);}};
$('reset-teacher-password').onclick=async()=>{if(!editingTeacher||!await confirmAction('重置密码',`将重置 ${editingTeacher.display_name} 的统一账号密码，并退出其所有设备。`,'重置'))return;try{const data=await api('/manage/teachers/'+editingTeacher.id+'/reset-password','POST',{});$('teacher-dialog').close();showCredential(data);toast('密码已重置');}catch(e){toast(e.message);}};
$('teacher-dialog-close').onclick=()=>$('teacher-dialog').close();$('student-dialog-close').onclick=()=>$('student-dialog').close();$('student-activate-close').onclick=()=>$('student-activate-dialog').close();
$('student-activate-form').onsubmit=async e=>{e.preventDefault();if(!editingStudent)return;const phone=$('student-activate-phone').value.trim();try{const confirmed=await confirmedAccountId(phone,editingStudent.display_name,'学生');const result=await api('/manage/students/'+editingStudent.id+'/activate','POST',{phone,confirmedAccountId:confirmed});$('student-activate-dialog').close();await refresh();showCredential(result);toast('学生登录已开通');}catch(error){toast(error.message);}};
$('clear-class-roster').onclick=async()=>{const classId=$('roster-class').value,klass=structure.classes.find(c=>c.id===classId),count=members.filter(x=>x.role==='student'&&x.class_id===classId).length;if(!klass||!count)return;const title=classLabel(klass);if(!await confirmAction('清空班级名册',`将删除 ${title} 的 ${count} 条学生记录，并撤销相应学生身份。该班级已有教学资料时，系统会拒绝清理。`,'清空名册'))return;try{const result=await api('/manage/classes/'+classId+'/students','DELETE');await refresh();toast(`已清空 ${result.removed} 条名册记录`);}catch(error){toast(error.message);}};
$('student-form').onsubmit=async e=>{e.preventDefault();try{await api('/manage/students','POST',{classId:$('student-class').value,studentNumber:$('student-number').value.trim(),displayName:$('student-name').value.trim()});$('student-form').reset();await refresh();toast('学生已添加');}catch(error){toast(error.message);}};
$('student-edit-form').onsubmit=async e=>{e.preventDefault();if(!editingStudent)return;try{await api('/manage/students/'+editingStudent.id,'PATCH',{classId:$('edit-student-class').value,studentNumber:$('edit-student-number').value.trim(),displayName:$('edit-student-name').value.trim()});$('student-dialog').close();await refresh();toast('学生信息已更新');}catch(error){toast(error.message);}};
$('grade-form').onsubmit=async e=>{e.preventDefault();try{await api('/manage/grades','POST',{name:$('grade-name').value.trim()});$('grade-form').reset();await refresh();toast('年级已添加');}catch(error){toast(error.message);}};
$('class-form').onsubmit=async e=>{e.preventDefault();try{await api('/manage/classes','POST',{gradeId:$('class-grade').value,name:$('class-name').value.trim()});$('class-form').reset();await refresh();toast('班级已添加');}catch(error){toast(error.message);}};
$('roster-import-button').onclick=async()=>{
  const input=$('roster-files'),files=[...input.files],button=$('roster-import-button');
  if(!files.length)return toast('请选择名册文件');
  const form=new FormData();for(const file of files)form.append('files',file);
  button.disabled=true;input.disabled=true;preview=[];$('roster-preview').replaceChildren();
  $('roster-result').textContent='正在检查名册…';
  try{
    const data=await api('/manage/rosters/preview','POST',form);
    preview=data.files||[];const box=$('roster-preview');
    for(const file of preview){
      const item=el('div','school-preview');
      item.append(el('strong','',`${file.fileName} · ${file.destination?.gradeName||''}${file.destination?.className||''}`),el('p','',`${file.rows?.length||0} 人可导入 · ${file.skipped?.length||0} 行跳过 · ${file.destination?.action||''}`));
      for(const issue of file.issues||[])item.append(el('p','error',issue));
      box.append(item);
    }
    const count=preview.reduce((n,file)=>n+(file.rows?.length||0),0);
    if(!count||preview.some(file=>file.issues?.length)){
      $('roster-result').textContent='名册有待修正的问题，未导入。请按上方提示修改文件。';
      return;
    }
    const targets=preview.map(file=>`${file.destination.gradeName}${file.destination.className}（${file.rows.length} 人，跳过 ${file.skipped.length} 行）`).join('、');
    $('roster-result').textContent=`检查完成：${count} 名学生可导入。`;
    if(!await confirmAction('确认导入名册',`请核对：${targets}。确认后写入名册。`,'确认导入')){
      $('roster-result').textContent='已取消导入，名册未修改。';
      return;
    }
    const imported=await api('/manage/rosters/import','POST',{files:preview.map(file=>({fileName:file.fileName,rows:file.rows}))});
    preview=[];box.replaceChildren();input.value='';
    $('roster-result').textContent=`导入完成：新增 ${imported.created} 人，已有 ${imported.unchanged} 人。`;
    try{await refresh();toast('名册已导入');}
    catch{toast('名册已导入，列表刷新失败，请重新打开页面查看');}
  }catch(error){$('roster-result').textContent=error.message;toast(error.message);}
  finally{input.disabled=false;button.disabled=!input.files.length;}
};
$('export-button').onclick=async()=>{const classId=$('export-class').value;if(!classId)return toast('请选择班级');try{const token=sessionStorage.getItem('wswy_role_token'),response=await fetch(base+'/manage/classes/'+classId+'/roster.xlsx',{credentials:'same-origin',headers:token?{Authorization:'Bearer '+token}:{}});if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'导出失败');}const blob=await response.blob(),a=document.createElement('a'),disp=response.headers.get('Content-Disposition')||'',matched=disp.match(/filename\*=UTF-8''([^;]+)/i);a.href=URL.createObjectURL(blob);a.download=matched?decodeURIComponent(matched[1]):'班级名册.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);toast('名册已下载');}catch(error){toast(error.message);}};
$('copy-credential').onclick=async()=>{if(!credential)return;try{await navigator.clipboard.writeText(`手机号：${credential.phone}\n临时密码：${credential.temporaryPassword}\n登录地址：https://school.example.org/grading/account.html`);toast('已复制');}catch{toast('复制失败，请手动记录');}};
$('close-credential').onclick=()=>{$('credential-dialog').close();credential=null;};
$('logout').onclick=async()=>{try{await api('/logout','POST',{});}catch{}sessionStorage.removeItem('wswy_role_token');location.href='/grading/account.html';};

(async()=>{try{session=await api('/session');if(session.user.mustChangePassword){location.replace('/grading/account.html');return;}if(session.user.role!=='school_admin'){if(session.user.role==='leader'){$('denied-title').textContent='校领导入口';$('denied-text').textContent='校领导功能尚未开放，当前仅保留账号入口。';}else{$('denied-title').textContent='请切换学校管理员身份';$('denied-text').textContent='当前身份不能访问此工作台。';}$('denied').hidden=false;return;}for(const id of ['teacher-subjects','edit-teacher-subjects'])window.WswySubjectControls.checkboxes($(id),session.subjectCatalog);$('dashboard').hidden=false;await refresh();await refreshParentHomeworkSetting();$('loading').hidden=true;$('content').hidden=false;showView(location.hash.slice(1));}catch(error){$('dashboard').hidden=true;$('denied').hidden=false;$('denied-title').textContent='无法打开学校工作台';$('denied-text').textContent=error.message;}})();
