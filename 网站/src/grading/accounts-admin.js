const $=id=>document.getElementById(id),base='/grading-api/api/v1/admin';
let organizations=[],users=[],grades=[],classes=[],catalog=[],grants=[],selected=null,schoolAdminTarget=null,credential=null,toastTimer,rosterPreview=[],rosterSchool=null,activeView='overview',openStudentId=null,editingTeacherId=null;
const roleLabels={school_admin:'学校管理员',leader:'校领导',teacher:'教师',student:'学生'};
const canRoleUse=(role,key)=>role==='teacher'?['portal.view','profile.change_password','school.structure.view','school.roster.view','teaching.cycle.use','grading.use','drafts.use','talks.use','homework.design.use'].includes(key):role==='school_admin'?['portal.view','profile.change_password','school.structure.view','school.directory.view','school.members.manage','school.roster.manage'].includes(key):['leader','student'].includes(role)?['portal.view','profile.change_password'].includes(key):false;
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;}
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3500);}
async function api(path,method='GET',body){const token=sessionStorage.getItem('wswy_role_token');const r=await fetch(base+path,{method,credentials:'same-origin',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||`请求失败 ${r.status}`);return data;}
function actionDialog({title,message='',label='',value='',confirmLabel='确定',required=false}){return new Promise(resolve=>{const dialog=$('action-dialog'),field=$('action-field'),wrap=$('action-field-wrap'),submit=$('action-submit');$('action-title').textContent=title;$('action-message').textContent=message;$('action-message').hidden=!message;wrap.hidden=!label;$('action-field-label').textContent=label;field.value=value;field.required=required;submit.textContent=confirmLabel;let done=false;const finish=result=>{if(done)return;done=true;dialog.close();resolve(result);};$('action-cancel').onclick=()=>finish(null);submit.onclick=()=>{if(label&&required&&!field.value.trim()){field.reportValidity();return;}finish(label?field.value:true);};dialog.oncancel=event=>{event.preventDefault();finish(null);};dialog.showModal();(label?field:dialog).focus();dialog.scrollTop=0;});}
const askConfirm=(title,message,confirmLabel='确定')=>actionDialog({title,message,confirmLabel});
const askText=(title,value='',message='')=>actionDialog({title,label:title,value,message});
async function confirmedAccountId(phone,name){const found=await api('/accounts/lookup?phone='+encodeURIComponent(phone));if(!found.exists)return null;const summary=[found.platformAdmin?'超级管理员':'',...found.memberships.map(x=>`${x.school} · ${roleLabels[x.role]||x.role} · ${x.display_name}`)].filter(Boolean).join('\n')||'该手机号已有登录账号';if(!await askConfirm('确认关联已有账号',`手机号 ${phone} 已对应以下账号：\n${summary}\n\n请核对这确实是 ${name} 本人的手机号。确认后会让此人用原密码访问新增角色。`,'确认关联'))throw new Error('已取消关联，请核对手机号');return found.accountId;}
function option(value,label){const x=el('option','',label);x.value=value;return x;}
function closeNavigation(){$('dashboard').classList.remove('nav-open');$('nav-toggle').setAttribute('aria-expanded','false');}
function showView(view){if(view==='rosters')view='structure';const valid=['overview','schools','structure','members','permissions','performance','ai','audit'];if(!valid.includes(view))view='overview';if(!selected&&['structure','members','permissions'].includes(view)){view='schools';toast('请先选择学校');}activeView=view;for(const area of document.querySelectorAll('[data-admin-view]'))area.hidden=area.dataset.adminView!==view;for(const button of document.querySelectorAll('[data-admin-nav]')){if(button.dataset.adminNav===view)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');}history.replaceState(null,'','#'+view);closeNavigation();window.scrollTo({top:0,behavior:'instant'});if(view==='ai')loadAiPanel().catch(e=>toast(e.message));if(view==='performance')window.WswyPerformanceView.load().catch(e=>toast(e.message));}
function renderAgents(data){
  const current=data.config,select=$('agent-select'),before=select.value;
  const active=data.agents.find(item=>item.agent_id===current?.agent_id);
  $('agent-current').textContent=current?`${current.activated_at?'当前启用':'默认待启用'}：${active?.display_name||current.agent_id} · 配置版本 ${current.revision} · 服务器进程${data.worker?.online?'在线':'未见近期心跳'}`:'Agent 配置未建立';
  const latest=data.validations?.[0];
  $('agent-validation').textContent=latest?`最近验证：${data.agents.find(x=>x.agent_id===latest.agent_id)?.display_name||latest.agent_id} · ${{queued:'待验证',processing:'验证中',done:'已通过并激活',failed:'失败'}[latest.status]||latest.status}${latest.error_code?'（'+latest.error_code+'）':''}`:'尚无 Agent 切换验证记录';
  select.replaceChildren();
  for(const item of data.agents.filter(x=>x.enabled))select.append(option(item.agent_id,item.display_name));
  select.value=[...select.options].some(x=>x.value===before)?before:current?.agent_id||'doubao_seed_evolving';
  $('agent-form').querySelector('button').disabled=!select.value||latest?.status==='queued'||latest?.status==='processing';
}

const aiNumber=value=>value==null?'未知':Number(value).toLocaleString('zh-CN');
let aiUserUsagePage=1,aiUserUsageHasMore=false;
async function loadUserFeatureUsage(){
  const params=new URLSearchParams({days:$('ai-usage-days').value,page:String(aiUserUsagePage)});
  const user=$('ai-user-usage-user').value.trim(),feature=$('ai-user-usage-feature').value;
  if(user)params.set('user',user);
  if(feature)params.set('feature',feature);
  $('ai-user-usage-status').textContent='正在查询用量…';
  const data=await api('/ai/usage-user-features?'+params);
  const box=$('ai-user-usage-rows');box.replaceChildren();
  for(const item of data.rows){
    const row=el('tr'),person=el('td');
    person.append(el('div','',item.display_name||'未归属用户'));
    if(item.phone)person.append(el('div','',item.phone));
    if(item.user_id)person.append(el('div','usage-user-id',item.user_id));
    row.append(person,el('td','',item.school_name||'平台／未归属'),
      el('td','',data.features[item.feature]||item.feature),
      el('td','',`${aiNumber(item.requests)} / ${aiNumber(item.failed)}`),
      el('td','',aiNumber(item.input_tokens)),el('td','',aiNumber(item.cached_input_tokens)),
      el('td','',aiNumber(item.output_tokens)),el('td','',aiNumber(item.total_tokens)),
      el('td','',aiNumber(item.missing_token_records)));
    box.append(row);
  }
  if(!box.children.length){const row=el('tr'),cell=el('td','','所选条件下暂无用量记录');cell.colSpan=9;row.append(cell);box.append(row);}
  aiUserUsageHasMore=data.hasMore;
  $('ai-user-usage-page').textContent=`第 ${aiUserUsagePage} 页`;
  $('ai-user-usage-prev').disabled=aiUserUsagePage===1;
  $('ai-user-usage-next').disabled=!aiUserUsageHasMore;
  $('ai-user-usage-status').textContent=`本页 ${data.rows.length} 条用户与功能汇总；token 缺失的调用单列显示。`;
}
async function loadAiPanel(){
  const [usage,agents,dimensions]=await Promise.all([api('/ai/usage?days='+$('ai-usage-days').value),api('/ai/agents'),api('/ai/usage-dimensions?days='+$('ai-usage-days').value)]);
  renderAgents(agents);
  window.WswyAiUsageView.render(dimensions.dimensions);
  const totals=usage.totals||{};
  $('ai-usage-summary').replaceChildren(
    el('div','ai-usage-card',`调用 ${aiNumber(totals.requests)} 次 · 失败 ${aiNumber(totals.failed)} 次`),
    el('div','ai-usage-card',`输入 ${aiNumber(totals.input_tokens)} · 缓存输入 ${aiNumber(totals.cached_input_tokens)} · 输出 ${aiNumber(totals.output_tokens)} token`),
    el('div','ai-usage-card',`总耗时 ${aiNumber(Math.round(Number(totals.duration_ms||0)/1000))} 秒 · token 不完整 ${aiNumber(totals.missing_token_records)} 条`)
  );
  const box=$('ai-usage-rows');box.replaceChildren();
  for(const item of usage.daily||[]){
    const row=el('tr');row.append(el('td','',String(item.day).slice(0,10)),el('td','',item.model_id),
      el('td','',item.job_kind),el('td','',`${item.requests} / ${item.failed}`),
      el('td','',`${aiNumber(item.input_tokens)} / ${aiNumber(item.cached_input_tokens)} / ${aiNumber(item.output_tokens)}`),
      el('td','',`${aiNumber(Math.round(Number(item.duration_ms)/1000))} 秒`));box.append(row);
  }
  if(!box.children.length){const row=el('tr'),cell=el('td','','所选时间范围内暂无用量记录');cell.colSpan=6;row.append(cell);box.append(row);}
  await loadUserFeatureUsage();
}
const actionLabels={organization_created:'注册学校',organization_updated:'修改学校',grade_created:'创建年级',class_created:'创建班级',teacher_created:'注册教师',user_created:'创建账号',user_updated:'修改账号',teacher_profile_updated:'维护教师账号',teacher_classes_changed:'调整负责班级',password_reset:'重置密码',student_roster_created:'新增名册学生',student_roster_updated:'修改名册学生'};
function renderAudit(rows){for(const id of ['recent-audit','audit-list']){const box=$(id);box.replaceChildren();if(!rows.length){box.append(el('p','muted','暂无账号操作记录'));continue;}for(const row of rows){const item=el('div','compact-item'),description=el('span','',`${row.school_name||'平台'} · ${actionLabels[row.action]||row.action}`),when=el('small','',new Date(row.created_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}));item.append(description,when);box.append(item);}}}
async function loadMetrics(){const data=await api('/platform-dashboard'+(selected?'?organizationId='+encodeURIComponent(selected):''));window.growthCount?.($('metric-schools'),data.schools.active);$('metric-schools-note').textContent=data.schools.disabled?`停用 ${data.schools.disabled} 所`:'';window.growthCount?.($('metric-teachers'),data.teachers.active);$('metric-teachers-note').textContent=data.teachers.disabled?`停用 ${data.teachers.disabled} 个账号`:'';window.growthCount?.($('metric-students'),data.students.total);window.growthCount?.($('metric-classes'),data.classes.total);$('metric-classes-note').textContent='';$('overview-scope').textContent=`数据截至 ${new Date(data.asOf).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}`;$('overview-time').textContent='最近 8 条';renderAudit(data.recent);window.growthCount?.($('teacher-links-count'),(data.topology||[]).reduce((n,s)=>n+Number(s.teacher_class_links||0),0));window.growthCount?.($('unassigned-count'),data.classes.unassigned);}
function showDashboard(session){for(const id of ['teacher-subjects','teacher-edit-subjects'])window.WswySubjectControls.checkboxes($(id),session.subjectCatalog);$('login').hidden=true;$('dashboard').hidden=false;$('logout').hidden=false;$('nav-toggle').hidden=false;loadOrganizations().then(()=>showView(location.hash.slice(1)||'overview')).catch(e=>toast(e.message));}
async function editSchoolConcurrency(org){
 const raw=await askText('每校 AI 同时处理任务上限（1—100）',String(org.ai_concurrency_limit??20));
 if(raw===null)return;
 const limit=Number(raw.trim());
 if(!Number.isInteger(limit)||limit<1||limit>100)return toast('请输入 1 至 100 的整数');
 try{await api('/organizations/'+org.id+'/ai-concurrency','PATCH',{maxConcurrent:limit});await loadOrganizations();toast('学校 AI 并发上限已更新');}
 catch(error){toast(error.message);}
}
async function loadOrganizations(){organizations=await api('/organizations');const menu=$('organization-select'),before=selected;menu.replaceChildren(option('','全部学校'));for(const org of organizations)menu.append(option(org.id,org.name));selected=organizations.length===1?organizations[0].id:organizations.some(o=>o.id===before)?before:null;menu.value=selected||'';
 const list=$('organizations');list.replaceChildren();for(const org of organizations){const row=el('div','item'),info=el('div'),actions=el('div','item-actions');info.append(el('b','',org.name),el('small','',`${org.user_count} 个账号 · ${org.status==='active'?'启用':'停用'} · AI 并发上限 ${org.ai_concurrency_limit??20}，当前 ${org.ai_active_count??0}`));const admins=el('button','secondary','管理学校管理员');admins.type='button';admins.onclick=()=>openSchoolAdmins(org.id).catch(e=>toast(e.message));const choose=el('button','secondary','年级班级与名册');choose.type='button';choose.onclick=()=>{selected=org.id;menu.value=org.id;loadSelected().then(()=>showView('structure')).catch(e=>toast(e.message));};const rename=el('button','secondary','修改名称');rename.type='button';rename.onclick=async()=>{const name=(await askText('学校名称',org.name))?.trim();if(!name||name===org.name)return;try{await api('/organizations/'+org.id,'PATCH',{name});await loadOrganizations();toast('学校名称已更新');}catch(e){toast(e.message);}};const button=el('button','secondary',org.status==='active'?'停用学校':'启用学校');button.type='button';button.onclick=async()=>{if(org.status==='active'&&!await askConfirm('停用学校',`停用 ${org.name}？该校所有账号会立即退出。`,'确认停用'))return;try{await api('/organizations/'+org.id,'PATCH',{status:org.status==='active'?'disabled':'active'});await loadOrganizations();toast('学校状态已更新');}catch(e){toast(e.message);}};const concurrency=el('button','secondary','设置 AI 并发');concurrency.type='button';concurrency.onclick=()=>editSchoolConcurrency(org);actions.append(admins,choose,rename,concurrency,button);row.append(info,actions);list.append(row);}if(schoolAdminTarget&&organizations.some(o=>o.id===schoolAdminTarget))await refreshSchoolAdmins();else{schoolAdminTarget=null;$('school-admin-work').hidden=true;$('school-admin-scope').textContent='请在上方学校列表点击“管理学校管理员”';}if(selected)await loadSelected();else{$('organization-work').hidden=true;$('selected-org').textContent='';await loadMetrics();}}
async function openSchoolAdmins(organizationId){schoolAdminTarget=organizationId;await refreshSchoolAdmins();$('school-admin-panel').scrollIntoView({behavior:'smooth',block:'start'});}
async function refreshSchoolAdmins(){const org=organizations.find(o=>o.id===schoolAdminTarget);if(!org)return;const members=await api('/users?organizationId='+encodeURIComponent(org.id)),box=$('school-admin-users');box.replaceChildren();$('school-admin-work').hidden=false;$('school-admin-scope').textContent=`${org.name} · ${org.status==='active'?'可注册和维护':'学校已停用，启用后才能注册'}`;for(const input of $('school-admin-form').querySelectorAll('input,button'))input.disabled=org.status!=='active';for(const u of members.filter(x=>x.role==='school_admin'))box.append(memberRow(u,async()=>{await refreshSchoolAdmins();if(selected===schoolAdminTarget)await loadSelected();}));if(!box.children.length)box.append(el('p','muted','这所学校还没有学校管理员。'));}
async function loadSelected(){selected=$('organization-select').value||null;if(rosterSchool!==selected){rosterPreview=[];openStudentId=null;rosterSchool=selected;renderRosterPreview();$('roster-result').textContent='';$('roster-files').value='';$('user-filter-class').value='';}$('organization-work').hidden=!selected;if(!selected){$('selected-org').textContent='';await loadMetrics();if(['structure','members','permissions'].includes(activeView))showView('schools');return;}const org=organizations.find(o=>o.id===selected);$('selected-org').textContent=org.status==='active'?'':'已停用';
 const [structure,members,permissions]=await Promise.all([api('/organizations/'+selected+'/structure'),api('/users?organizationId='+encodeURIComponent(selected)),api('/organizations/'+selected+'/permissions')]);grades=window.WswyClassOrder.sortGrades(structure.grades);classes=window.WswyClassOrder.sort(structure.classes,grades);users=members;catalog=permissions.catalog;grants=permissions.grants;renderStructure();renderUsers();renderRolePermissions();renderRosterExport();await renderUserPermissions();await loadMetrics();}
function renderStructure(){const gradeMenu=$('class-grade'),filterMenu=$('user-filter-class'),oldFilter=filterMenu.value,box=$('structure');gradeMenu.replaceChildren(option('','请选择年级'));filterMenu.replaceChildren(option('','全部班级'));box.replaceChildren();for(const grade of grades){gradeMenu.append(option(grade.id,grade.name));const related=classes.filter(c=>c.grade_id===grade.id);box.append(el('div','item',`${grade.name} · ${related.length?related.map(c=>c.name).join('、'):'尚无班级'}`));for(const c of related){filterMenu.append(option(c.id,`${grade.name} · ${c.name}`));}}filterMenu.value=classes.some(c=>c.id===oldFilter)?oldFilter:'';for(const [target,kind] of [[$('teacher-classes'),'class'],[$('teacher-homeroom'),'homeroom']]){target.replaceChildren();for(const c of classes){const label=el('label','class-check',`${grades.find(g=>g.id===c.grade_id)?.name||''} · ${c.name}`),input=el('input');input.type='checkbox';input.value=c.id;input.name=kind;label.prepend(input);target.append(label);}}}
function renderRosterExport(){const menu=$('roster-export-class'),before=menu.value;menu.replaceChildren(option('','请选择班级'));for(const c of classes){const grade=grades.find(g=>g.id===c.grade_id);menu.append(option(c.id,`${grade?.name||''} · ${c.name}`));}menu.value=classes.some(c=>c.id===before)?before:'';$('roster-export-button').disabled=!menu.value;}
function renderRosterPreview(){const box=$('roster-preview');box.replaceChildren();for(const file of rosterPreview){const card=el('div','roster-card'),title=el('h3','',file.fileName),summary=el('p','muted',`工作表 ${file.sheetName||'—'} · 可导入 ${file.rows.length} 人 · 跳过空姓名 ${file.skipped.length} 行`);card.append(title,summary);if(file.target&&file.destination)card.append(el('span','roster-target',`${file.target.label} · ${file.destination.action}`));if(file.rows.length)card.append(el('p','muted',`前几行：${file.rows.slice(0,6).map(r=>`${r.studentNumber} ${r.name}`).join('、')}${file.rows.length>6?'……':''}`));for(const item of file.skipped)card.append(el('p','roster-warning',`第 ${item.row} 行（学号 ${item.studentNumber||'空'}）：${item.reason}`));for(const issue of file.issues)card.append(el('p','roster-error',issue));box.append(card);}updateRosterImportButton();}
function updateRosterImportButton(){$('roster-import-button').hidden=!rosterPreview.length||rosterPreview.some(f=>!f.target||!f.rows.length||f.issues.length);}
function showCredential(user){if(!user.temporaryPassword){toast('已关联现有手机号，沿用该手机号的密码');return;}credential={phone:user.phone,password:user.temporaryPassword};$('credential-phone').textContent=credential.phone;$('credential-password').textContent=credential.password;$('credential-dialog').showModal();}
function openTeacherEditor(u){
  editingTeacherId=u.id;
  $('teacher-edit-name').value=u.display_name;
  $('teacher-edit-phone').value=u.phone||'';
  $('teacher-edit-status').value=u.status;
  for(const input of $('teacher-edit-subjects').querySelectorAll('input'))input.checked=(u.teacher_subjects||[]).includes(input.value);
  $('teacher-edit-school').textContent=organizations.find(x=>x.id===u.organization_id)?.name||'当前学校';
  $('teacher-edit-error').hidden=true;
  const assignments=new Map((u.teacher_classes||[]).map(x=>[x.classId,x]));
  const responsible=$('teacher-edit-classes'),homeroom=$('teacher-edit-homeroom');
  responsible.replaceChildren();homeroom.replaceChildren();
  for(const c of classes){
    const label=`${grades.find(g=>g.id===c.grade_id)?.name||''} · ${c.name}`;
    for(const [container,kind] of [[responsible,'responsible'],[homeroom,'homeroom']]){
      const line=el('label','teacher-edit-check'),input=el('input'),name=el('span','',label);
      input.type='checkbox';input.value=c.id;input.name=kind;
      input.checked=kind==='responsible'?assignments.has(c.id):!!assignments.get(c.id)?.isHomeroom;
      line.append(input,name);container.append(line);
    }
  }
  const sync=()=>{for(const input of homeroom.querySelectorAll('input')){const active=!!responsible.querySelector(`input[value="${input.value}"]`)?.checked;input.disabled=!active;if(!active)input.checked=false;}};
  responsible.onchange=sync;sync();
  $('teacher-edit-dialog').showModal();
  $('teacher-edit-name').focus();
}
function memberRow(u,refresh){
  const row=el('div','item'),info=el('div'),actions=el('div','item-actions'),teacherClasses=Array.isArray(u.teacher_classes)?u.teacher_classes:[];
  info.append(el('b','',`${u.display_name} · ${roleLabels[u.role]}`),el('small','',`${u.role==='student'?(u.phone||'名册学生，未开通登录'):u.phone||'待补录手机号'}${u.role==='teacher'?` · 科目 ${(u.teacher_subjects||[]).map(x=>({chinese:'语文',math:'数学',english:'英语'}[x]||x)).join('、')||'未设置'}`:''}${u.class_name?` · ${u.grade_name} ${u.class_name}`:''}${u.student_number?` · 学号 ${u.student_number}`:''}${teacherClasses.length?' · 负责 '+teacherClasses.map(x=>x.className+(x.isHomeroom?'（班主任）':'')).join('、'):''} · ${u.role==='student'&&!u.login_provisioned?'名册，暂不能登录':u.status==='active'?'启用':'停用'}`));
  if(u.role==='teacher'){const maintain=el('button','secondary','维护账号');maintain.type='button';maintain.onclick=()=>openTeacherEditor(u);actions.append(maintain);row.append(info,actions);return row;}
  const edit=el('button','secondary',u.role==='student'?'修改名册':'修改姓名');edit.onclick=async()=>{const name=(await askText('修改姓名',u.display_name))?.trim();if(!name)return;let studentNumber=null,classId=null;if(u.role==='student'){studentNumber=(await askText('学号',u.student_number))?.trim();if(!studentNumber)return;const raw=await askText('班级序号','',`留空保持不变：\n${classes.map((c,i)=>`${i+1}. ${grades.find(g=>g.id===c.grade_id)?.name||''} ${c.name}`).join('\n')}`);if(raw===null)return;if(raw.trim()){const n=Number(raw);if(!Number.isInteger(n)||n<1||n>classes.length)return toast('班级序号无效');classId=classes[n-1].id;}}try{await api('/users/'+u.id,'PATCH',{displayName:name,...(studentNumber?{studentNumber}:{}),...(classId?{classId}:{})});await refresh();toast('成员信息已更新');}catch(e){toast(e.message);}};actions.append(edit);
  if(u.role==='teacher'){const assignment=el('button','secondary','负责班级');assignment.onclick=async()=>{const choices=classes.map((c,i)=>`${i+1}. ${grades.find(g=>g.id===c.grade_id)?.name||''} ${c.name}`).join('\n'),current=teacherClasses.map(x=>classes.findIndex(c=>c.id===x.classId)+1).join(','),raw=await askText('负责班级序号',current,`用逗号分隔：\n${choices}`);if(raw===null)return;const indices=[...new Set(raw.split(/[,，\s]+/).filter(Boolean).map(Number))];if(!indices.length||indices.some(n=>!Number.isInteger(n)||n<1||n>classes.length))return toast('班级序号无效');const classIds=indices.map(n=>classes[n-1].id),homeroomClassIds=teacherClasses.filter(x=>x.isHomeroom&&classIds.includes(x.classId)).map(x=>x.classId);try{await api('/users/'+u.id+'/classes','PUT',{classIds,homeroomClassIds});await refresh();toast('负责班级已更新');}catch(e){toast(e.message);}};actions.append(assignment);}
  if(u.role==='student'&&!u.login_provisioned){const activate=el('button','secondary','关联手机号并开通登录');activate.onclick=async()=>{const phone=(await askText('学生本人手机号','', '监护人手机号暂不能作为学生登录账号'))?.trim();if(phone===undefined)return;if(!/^1[3-9]\d{9}$/.test(phone))return toast('请填写有效手机号');try{const accountId=await confirmedAccountId(phone,u.display_name);showCredential(await api('/users/'+u.id+'/activate-student','POST',{phone,confirmedAccountId:accountId}));await refresh();toast('学生角色已开通');}catch(e){toast(e.message);}};actions.append(activate);}
  if(u.role!=='student'||u.login_provisioned){const phoneButton=el('button','secondary',u.phone?'修改手机号':'补录手机号');phoneButton.onclick=async()=>{const phone=(await askText('手机号',u.phone||''))?.trim();if(phone===undefined||phone===u.phone)return;if(!/^1[3-9]\d{9}$/.test(phone))return toast('请填写有效手机号');try{await api('/users/'+u.id,'PATCH',{phone});await refresh();toast('手机号已保存；原登录状态已撤销');}catch(e){toast(e.message);}};actions.append(phoneButton);const status=el('button','secondary',u.status==='active'?'停用':'启用');status.onclick=async()=>{if(u.status==='active'&&!await askConfirm('停用账号',`停用 ${u.display_name}？该账号会立即退出。`,'确认停用'))return;try{await api('/users/'+u.id,'PATCH',{status:u.status==='active'?'disabled':'active'});await refresh();toast('账号状态已更新');}catch(e){toast(e.message);}};const reset=el('button','secondary','重置密码');reset.onclick=async()=>{if(!await askConfirm('重置密码',`为 ${u.display_name} 重置此手机号所有角色的密码并退出所有设备？`,'确认重置'))return;try{showCredential(await api('/users/'+u.id+'/reset-password','POST',{}));await refresh();}catch(e){toast(e.message);}};actions.append(status,reset);}
  row.append(info,actions);return row;
}
const studentNumberOrder=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
const compareStudentNumbers=window.WswyRosterSearch.compareNumbers;
const studentCardAnimations=new WeakMap();
let studentTransitionBusy=false,pendingStudentToggle=null,studentRenderVersion=0;
const studentMotion={rearrange:270,morph:240};
function labelStudentCard(item){const summary=item.querySelector('summary');summary.setAttribute('aria-label',summary.dataset.studentLabel+(item.open?'；收起维护':'；展开维护'));}
function nearStudentViewport(rect){return rect.bottom>-80&&rect.top<innerHeight+80&&rect.right>-80&&rect.left<innerWidth+80;}
function moveStudentCards(cards,before){
  const running=[];
  const shifts=[];
  for(const item of cards){
    if(!item.isConnected)continue;
    const first=before.get(item),last=item.getBoundingClientRect();
    const dx=first.left-last.left,dy=first.top-last.top;
    if((Math.abs(dx)<.5&&Math.abs(dy)<.5)||(!nearStudentViewport(first)&&!nearStudentViewport(last)))continue;
    shifts.push({item,dx,dy});
  }
  for(const {item,dx,dy} of shifts){
    const animation=item.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'translate(0,0)'}],{duration:studentMotion.rearrange,easing:'cubic-bezier(.2,.7,.2,1)',fill:'both'});
    studentCardAnimations.set(item,animation);
    running.push(animation.finished.catch(()=>{}).then(()=>{animation.cancel();studentCardAnimations.delete(item);}));
  }
  return Promise.all(running);
}
function moveStudentCardsTo(cards,target){
  const running=[];
  const shifts=[];
  for(const item of cards){
    if(!item.isConnected)continue;
    const first=item.getBoundingClientRect(),last=target.get(item);
    const dx=last.left-first.left,dy=last.top-first.top;
    if((Math.abs(dx)<.5&&Math.abs(dy)<.5)||(!nearStudentViewport(first)&&!nearStudentViewport(last)))continue;
    shifts.push({item,dx,dy});
  }
  for(const {item,dx,dy} of shifts){
    const animation=item.animate([{transform:'translate(0,0)'},{transform:`translate(${dx}px,${dy}px)`}],{duration:studentMotion.rearrange,easing:'cubic-bezier(.2,.7,.2,1)',fill:'both'});
    studentCardAnimations.set(item,animation);
    running.push(animation.finished.catch(()=>{}));
  }
  return Promise.all(running);
}
const waitStudentMotion=duration=>new Promise(resolve=>setTimeout(resolve,duration));
async function toggleStudentCard(card,id,container){
  if(studentTransitionBusy){pendingStudentToggle={id,container};return;}
  const cards=[...container.querySelectorAll('details.student-card')];
  if(!cards.includes(card))return;
  const opening=!card.open,version=studentRenderVersion;
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
    for(const item of cards){item.open=opening&&item===card;labelStudentCard(item);}
    openStudentId=opening?id:null;
    return;
  }
  studentTransitionBusy=true;
  const sibling=cards.find(item=>item!==card&&!item.open);
  const firstColumn=parseFloat(getComputedStyle(container).gridTemplateColumns.split(' ')[0]);
  const compactWidth=Math.min(opening?card.getBoundingClientRect().width:(sibling?.getBoundingClientRect().width||firstColumn||container.getBoundingClientRect().width),container.getBoundingClientRect().width);
  try{
    if(opening){
      // Reserve the final row and height. Start the width change halfway
      // through the card movement so both animations briefly overlap.
      card.open=true;
      const expandedHeight=card.getBoundingClientRect().height;
      card.open=false;
      const before=new Map(cards.map(item=>[item,item.getBoundingClientRect()]));
      for(const item of cards)item.open=false;
      card.classList.add('is-staging','is-opening');
      card.style.width=`${compactWidth}px`;
      card.style.minHeight=`${expandedHeight}px`;
      const movement=moveStudentCards(cards,before);
      await waitStudentMotion(studentMotion.rearrange/2);
      if(version!==studentRenderVersion||!card.isConnected)return;
      card.open=true;
      card.getBoundingClientRect();
      card.style.width='100%';
      await Promise.all([movement,waitStudentMotion(studentMotion.morph)]);
      if(version!==studentRenderVersion||!card.isConnected)return;
      openStudentId=id;
    }else{
      // Measure final compact positions before painting the close. Keep the
      // full-row footprint while cards move to those positions visually.
      const expandedHeight=card.getBoundingClientRect().height;
      card.open=false;
      const target=new Map(cards.map(item=>[item,item.getBoundingClientRect()]));
      card.open=true;
      card.classList.add('is-staging');
      card.style.width='100%';
      card.style.minHeight=`${expandedHeight}px`;
      card.open=false;
      card.getBoundingClientRect();
      card.style.width=`${compactWidth}px`;
      await waitStudentMotion(studentMotion.morph/2);
      if(version!==studentRenderVersion||!card.isConnected)return;
      const movement=moveStudentCardsTo(cards,target);
      await Promise.all([movement,waitStudentMotion(studentMotion.morph/2)]);
      if(version!==studentRenderVersion||!card.isConnected)return;
      card.classList.remove('is-staging');
      card.style.removeProperty('width');
      card.style.removeProperty('min-height');
      openStudentId=null;
    }
  }finally{
    for(const item of cards){studentCardAnimations.get(item)?.cancel();studentCardAnimations.delete(item);}
    card.classList.remove('is-staging','is-opening');
    card.style.removeProperty('width');
    card.style.removeProperty('min-height');
    for(const item of cards)if(item.isConnected)labelStudentCard(item);
    studentTransitionBusy=false;
    const pending=pendingStudentToggle;
    pendingStudentToggle=null;
    if(pending&&pending.container.isConnected){const next=[...pending.container.querySelectorAll('details.student-card')].find(item=>item.dataset.studentId===pending.id);if(next)toggleStudentCard(next,pending.id,pending.container);}
  }
}
function renderUsers(){
  studentRenderVersion++;
  for(const item of $('students').querySelectorAll('details.student-card')){studentCardAnimations.get(item)?.cancel();studentCardAnimations.delete(item);}
  const members=$('users'),students=$('students'),menu=$('permission-user'),old=menu.value,classId=$('user-filter-class').value,role=$('account-role-filter').value;
  members.replaceChildren();students.replaceChildren();menu.replaceChildren(option('','请选择成员'));
  for(const u of users){menu.append(option(u.id,`${u.display_name} · ${roleLabels[u.role]}`));if(['teacher','leader'].includes(u.role)&&(!role||u.role===role))members.append(memberRow(u,loadSelected));}
  const roster=users.filter(u=>u.role==='student'&&(!classId||u.class_id===classId)).sort((a,b)=>compareStudentNumbers(a.student_number,b.student_number)||studentNumberOrder.compare(a.grade_name||'',b.grade_name||'')||studentNumberOrder.compare(a.class_name||'',b.class_name||'')||studentNumberOrder.compare(a.display_name||'',b.display_name||''));
  for(const u of roster){const card=el('details','student-card'),summary=el('summary'),number=el('span','student-number',u.student_number||'未填学号'),name=el('strong','',u.display_name),className=el('span','student-class',`${u.grade_name||''} ${u.class_name||''}`.trim());card.dataset.studentId=u.id;summary.append(number,name,className);summary.dataset.studentLabel=`学号 ${u.student_number||'未填'}，${u.display_name}，${className.textContent}`;card.append(summary,memberRow(u,loadSelected));card.open=u.id===openStudentId;summary.setAttribute('aria-label',summary.dataset.studentLabel+(card.open?'；收起维护':'；展开维护'));summary.addEventListener('click',event=>{event.preventDefault();toggleStudentCard(card,u.id,students);});students.append(card);}
  if(!members.children.length)members.append(el('p','muted','当前筛选下暂无教师或校领导。'));
  if(!roster.length)students.append(el('p','muted',classId?'这个班级暂无名册学生。':'当前学校暂无名册学生。'));
  menu.value=users.some(u=>u.id===old)?old:'';
}
function renderRolePermissions(){const box=$('role-permissions');box.replaceChildren();for(const p of catalog){const row=el('tr'),info=el('td');info.append(el('b','',p.title),el('small','',`${p.key} · ${p.description}${p.implemented?'':' · 暂未开放'}`));row.append(info);for(const role of ['school_admin','leader','teacher','student']){const cell=el('td'),input=el('input');input.type='checkbox';input.checked=p.implemented&&canRoleUse(role,p.key)&&!!grants.find(x=>x.role===role&&x.permission_key===p.key)?.allowed;input.disabled=!p.implemented||p.key==='profile.change_password'||!canRoleUse(role,p.key);input.setAttribute('aria-label',`${roleLabels[role]}：${p.title}`);input.onchange=async()=>{try{await api(`/organizations/${selected}/permissions/${role}/${encodeURIComponent(p.key)}`,'PUT',{allowed:input.checked});toast('角色权限已保存');}catch(e){input.checked=!input.checked;toast(e.message);}};cell.append(input);row.append(cell);}box.append(row);}}
async function renderUserPermissions(){const id=$('permission-user').value,box=$('user-permissions');box.replaceChildren();if(!id)return;try{const {user,overrides}=await api('/users/'+id+'/permissions');for(const p of catalog){const line=el('div','permission-item'),text=el('span','',p.title),select=el('select');for(const [value,label] of [['inherit','继承角色'],['allow','允许'],['deny','拒绝']])select.append(option(value,label));const setting=overrides.find(x=>x.permission_key===p.key);select.value=setting?setting.allowed?'allow':'deny':'inherit';select.disabled=!p.implemented||p.key==='profile.change_password'||!canRoleUse(user.role,p.key);select.onchange=async()=>{try{await api(`/users/${id}/permissions/${encodeURIComponent(p.key)}`,'PUT',{allowed:select.value==='inherit'?null:select.value==='allow'});toast('个人权限已保存');}catch(e){toast(e.message);await renderUserPermissions();}};line.append(text,select);box.append(line);}}catch(e){toast(e.message);}}

$('logout').onclick=async()=>{try{await fetch('/grading-api/api/v1/identity/logout',{method:'POST',credentials:'same-origin'});sessionStorage.removeItem('wswy_role_token');location.href='/grading/account.html';}catch(e){toast(e.message);}};
$('organization-form').onsubmit=async e=>{e.preventDefault();try{const org=await api('/organizations','POST',{name:$('org-name').value.trim()});$('organization-form').reset();selected=org.id;await loadOrganizations();await openSchoolAdmins(org.id);toast('学校已注册，可继续设置学校管理员');}catch(error){toast(error.message);}};
$('school-admin-form').onsubmit=async e=>{e.preventDefault();const org=organizations.find(x=>x.id===schoolAdminTarget);if(!org||org.status!=='active')return toast('请先选择一所启用的学校');try{const phone=$('school-admin-phone').value.trim(),name=$('school-admin-name').value.trim(),accountId=await confirmedAccountId(phone,name);const result=await api('/users','POST',{organizationId:org.id,role:'school_admin',phone,displayName:name,confirmedAccountId:accountId});$('school-admin-form').reset();showCredential(result);await loadOrganizations();toast('学校管理员已注册');}catch(error){toast(error.message);}};
$('organization-select').onchange=()=>loadSelected().catch(e=>toast(e.message));
$('agent-refresh').onclick=()=>loadAiPanel().catch(e=>toast(e.message));
$('agent-form').onsubmit=async event=>{
  event.preventDefault();const agentId=$('agent-select').value;
  if(!agentId)return toast('请先选择 Agent');
  const name=$('agent-select').selectedOptions[0]?.textContent||agentId;
  if(!await askConfirm('验证 Agent 切换',`申请切换为 ${name}？服务器先用匿名合成图验证；成功后自动启用。`,'申请验证'))return;
  const button=$('agent-form').querySelector('button');button.disabled=true;
  try{const result=await api('/ai/agents/selection','POST',{agentId});toast(result.alreadyActive?'当前已启用该 Agent':'已提交 Agent 验证任务');await loadAiPanel();}
  catch(error){toast(error.message);button.disabled=false;}
};
$('ai-usage-days').onchange=()=>{aiUserUsagePage=1;loadAiPanel().catch(e=>toast(e.message));};
$('ai-user-usage-form').onsubmit=event=>{event.preventDefault();aiUserUsagePage=1;loadUserFeatureUsage().catch(error=>{$('ai-user-usage-status').textContent=error.message;});};
$('ai-user-usage-prev').onclick=()=>{if(aiUserUsagePage>1){aiUserUsagePage--;loadUserFeatureUsage().catch(error=>{$('ai-user-usage-status').textContent=error.message;});}};
$('ai-user-usage-next').onclick=()=>{if(aiUserUsageHasMore){aiUserUsagePage++;loadUserFeatureUsage().catch(error=>{$('ai-user-usage-status').textContent=error.message;});}};
window.WswyPerformanceView.init({api,toast,askConfirm});
$('account-role-filter').onchange=renderUsers;
for(const button of document.querySelectorAll('[data-admin-nav]'))button.onclick=()=>showView(button.dataset.adminNav);
for(const link of document.querySelectorAll('[data-go-view]'))link.onclick=event=>{event.preventDefault();showView(link.dataset.goView);};
$('nav-toggle').onclick=()=>{const open=$('dashboard').classList.toggle('nav-open');$('nav-toggle').setAttribute('aria-expanded',String(open));};
$('nav-backdrop').onclick=closeNavigation;
$('grade-form').onsubmit=async e=>{e.preventDefault();try{await api(`/organizations/${selected}/grades`,'POST',{name:$('grade-name').value});$('grade-form').reset();await loadSelected();toast('年级已保存');}catch(error){toast(error.message);}};
$('class-form').onsubmit=async e=>{e.preventDefault();try{await api(`/organizations/${selected}/classes`,'POST',{gradeId:$('class-grade').value,name:$('class-name').value});$('class-form').reset();await loadSelected();toast('班级已保存');}catch(error){toast(error.message);}};
$('user-role').onchange=()=>{$('teacher-classes-wrap').hidden=$('user-role').value!=='teacher';};
$('user-form').onsubmit=async e=>{e.preventDefault();const role=$('user-role').value,classIds=[...$('teacher-classes').querySelectorAll('input:checked')].map(x=>x.value),homeroomClassIds=[...$('teacher-homeroom').querySelectorAll('input:checked')].map(x=>x.value),teacherSubjects=[...$('teacher-subjects').querySelectorAll('input:checked')].map(x=>x.value);if(role==='teacher'&&!teacherSubjects.length)return toast('请选择负责科目');if(role==='teacher'&&!classIds.length)return toast('教师必须选择负责班级');if(homeroomClassIds.some(x=>!classIds.includes(x)))return toast('班主任班级必须在负责班级中');try{const phone=$('user-phone').value.trim(),name=$('user-name').value.trim(),accountId=await confirmedAccountId(phone,name);const result=await api('/users','POST',{organizationId:selected,role,phone,displayName:name,classIds,homeroomClassIds,teacherSubjects,confirmedAccountId:accountId});$('user-form').reset();$('user-role').onchange();showCredential(result);await loadSelected();}catch(error){toast(error.message);}};
$('teacher-edit-close').onclick=()=>$('teacher-edit-dialog').close();
$('teacher-edit-dialog').onclose=()=>{editingTeacherId=null;};
$('teacher-edit-form').onsubmit=async e=>{
  e.preventDefault();
  const teacher=users.find(u=>u.id===editingTeacherId&&u.role==='teacher');
  if(!teacher)return toast('教师信息已变化，请刷新后重试');
  const classIds=[...$('teacher-edit-classes').querySelectorAll('input:checked')].map(x=>x.value);
  const homeroomClassIds=[...$('teacher-edit-homeroom').querySelectorAll('input:checked')].map(x=>x.value);
  const teacherSubjects=[...$('teacher-edit-subjects').querySelectorAll('input:checked')].map(x=>x.value);
  const displayName=$('teacher-edit-name').value.trim(),phone=$('teacher-edit-phone').value.trim(),status=$('teacher-edit-status').value;
  const error=$('teacher-edit-error');error.hidden=true;
  if(!classIds.length){error.textContent='请至少选择一个负责班级';error.hidden=false;return;}
  if(!teacherSubjects.length){error.textContent='请选择负责科目';error.hidden=false;return;}
  if(homeroomClassIds.some(id=>!classIds.includes(id))){error.textContent='班主任班级必须在负责班级中';error.hidden=false;return;}
  const phoneChanged=phone!==teacher.phone;
  if(phoneChanged&&!await askConfirm('确认修改登录手机号',`这会将 ${teacher.display_name} 的全部身份改用 ${phone} 登录，并立即退出其所有设备。请确认新号码属于本人。`,'确认修改'))return;
  if(status==='disabled'&&teacher.status==='active'&&!await askConfirm('确认停用教师身份',`停用 ${teacher.display_name} 在当前学校的教师身份？该身份会立即退出，其他身份保留。`,'确认停用'))return;
  const submit=$('teacher-edit-form').querySelector('[type="submit"]');submit.disabled=true;
  try{
    const result=await api(`/users/${teacher.id}/teacher-profile`,'PATCH',{displayName,phone,status,classIds,homeroomClassIds,teacherSubjects,confirmGlobalPhoneChange:phoneChanged});
    $('teacher-edit-dialog').close();
    toast('教师账号已更新');
    try{await loadSelected();}catch(loadError){if(result.phoneChanged)location.href='/grading/account.html';else toast(loadError.message);}
  }catch(e){error.textContent=e.message;error.hidden=false;}
  finally{submit.disabled=false;}
};
$('teacher-edit-reset').onclick=async()=>{
  const teacher=users.find(u=>u.id===editingTeacherId&&u.role==='teacher');
  if(!teacher||!await askConfirm('重置密码',`重置 ${teacher.display_name} 这个手机号全部身份的密码，并退出所有设备？`,'确认重置'))return;
  const button=$('teacher-edit-reset');button.disabled=true;
  try{const result=await api('/users/'+teacher.id+'/reset-password','POST',{});$('teacher-edit-dialog').close();showCredential(result);toast('临时密码已生成');}
  catch(e){$('teacher-edit-error').textContent=e.message;$('teacher-edit-error').hidden=false;}
  finally{button.disabled=false;}
};
$('permission-user').onchange=renderUserPermissions;
$('user-filter-class').onchange=renderUsers;
$('roster-export-class').onchange=()=>{$('roster-export-button').disabled=!$('roster-export-class').value;};
$('roster-preview-button').onclick=async()=>{const files=[...$('roster-files').files];if(!selected)return toast('请先选择学校');if(!files.length)return toast('请选择名册文件');if(files.length>12)return toast('一次最多选择 12 份名册');const button=$('roster-preview-button');button.disabled=true;button.textContent='正在读取文件…';try{const form=new FormData();files.forEach(file=>form.append('files',file));const token=sessionStorage.getItem('wswy_role_token');const response=await fetch(`${base}/organizations/${selected}/rosters/preview`,{method:'POST',credentials:'same-origin',headers:token?{Authorization:'Bearer '+token}:{},body:form});const data=await response.json();if(!response.ok)throw new Error(data.error||'名册预览失败');rosterPreview=data.files;renderRosterPreview();$('roster-result').textContent=`预览完成：${files.length} 份文件，${rosterPreview.reduce((n,f)=>n+f.rows.length,0)} 名学生可导入。请核对识别出的年级班级和跳过的行。`;}catch(error){toast(error.message);}finally{button.disabled=false;button.textContent='预览并识别';}};
$('roster-import-button').onclick=async()=>{if(!rosterPreview.length||rosterPreview.some(f=>!f.target||f.issues.length))return;const button=$('roster-import-button');button.disabled=true;button.textContent='正在导入…';try{const result=await api(`/organizations/${selected}/rosters/import`,'POST',{files:rosterPreview.map(f=>({fileName:f.fileName,rows:f.rows}))});$('roster-result').textContent=`导入完成：新增 ${result.createdGrades} 个年级、${result.createdClasses} 个班级、${result.created} 名学生；重复且一致 ${result.unchanged} 人。空姓名行未导入，学生暂不能登录。`;rosterPreview=[];$('roster-files').value='';renderRosterPreview();await loadSelected();$('user-filter-class').value=result.details[0]?.classId||'';renderUsers();toast('名册已导入');}catch(error){toast(error.message);}finally{button.disabled=false;button.textContent='确认导入名册';}};
$('roster-export-button').onclick=async()=>{const classId=$('roster-export-class').value;if(!classId)return toast('请选择班级');const button=$('roster-export-button');button.disabled=true;try{const token=sessionStorage.getItem('wswy_role_token');const response=await fetch(`${base}/organizations/${selected}/classes/${classId}/roster.xlsx`,{credentials:'same-origin',headers:token?{Authorization:'Bearer '+token}:{}});if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'名册导出失败');}const disposition=response.headers.get('Content-Disposition')||'',match=disposition.match(/filename\*=UTF-8''([^;]+)/),filename=match?decodeURIComponent(match[1]):'班级名册.xlsx',url=URL.createObjectURL(await response.blob()),anchor=el('a');anchor.href=url;anchor.download=filename;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);toast('名册已下载');}catch(error){toast(error.message);}finally{button.disabled=false;}};
$('copy-credential').onclick=async()=>{if(!credential)return;try{await navigator.clipboard.writeText(`手机号：${credential.phone}\n临时密码：${credential.password}\n登录网址：https://school.example.org/grading/account.html`);toast('登录信息已复制');}catch{toast('复制失败，请手动记录');}};
$('close-credential').onclick=()=>{credential=null;$('credential-password').textContent='';$('credential-dialog').close();};
api('/session').then(showDashboard).catch(()=>{});
