import {buildCollectionMatrix,collectionMatrixCsv} from './collection-matrix.js';
const base='/grading-api/api/v1';
const $=id=>document.getElementById(id);
const state={context:null,homeworks:[],homework:null,students:[],student:null,photoUrls:[],targetRoster:[],targetIds:new Set(),matrixHomeworks:[],matrixRows:[],matrixPage:0,matrixTaskPage:1,matrixHasMore:false,matrixRequestId:0,rangeFrom:null,rangeTo:null};
const labels={pending:'待交',missing:'逾期未交',draft:'照片未提交',paper_received:'已收纸本，待拍',submitted:'已提交照片',late:'迟交照片已收',conflict:'重复提交待核对',exempt:'免交'};
const gradeLabels={queued:'排队中',processing:'批改中',ready:'批改建议已生成',failed:'批改失败'};
const node=(tag,text,cls)=>{const el=document.createElement(tag);el.textContent=text??'';if(cls)el.className=cls;return el;};
const status=(message)=>{$('toast').textContent=message;};
const api=async(route,{method='GET',body,form}={})=>{
  const headers={...window.WswyTeacherFeature.headers()};
  if(body!==undefined)headers['Content-Type']='application/json';
  const response=await (globalThis.WswyFiles?.request||fetch)(base+route,{method,credentials:'same-origin',headers,body:form||body!==undefined&&JSON.stringify(body)||undefined});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(data.error||'请求失败');
  return data;
};
const run=fn=>async event=>{try{await fn(event);}catch(e){status(e.message);}};
const dateChina=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
async function loadCollection(from,to){
  if(!from||!to||from>to)throw Error('请选择有效的开始和结束日期');
  const homeworks=[],details=[];
  for(let page=1;page<=1000;page++){
    const params=new URLSearchParams({classId:state.context.classId,from,to,page:String(page)});
    const result=await api(`/parent/manage/collection-matrix?${params}`);
    homeworks.push(...(result.homeworks||[]));details.push(...(result.details||[]));
    if(!result.hasMore)return {homeworks,details};
  }
  throw Error('作业过多，请缩小日期范围后重试');
}
async function loadCollectionPage(from,to,page){
  if(!from||!to||from>to)throw Error('请选择有效的开始和结束日期');
  const params=new URLSearchParams({classId:state.context.classId,from,to,page:String(page)});
  return api(`/parent/manage/collection-matrix?${params}`);
}
function renderTargets(){
  const selected=document.querySelector('[name="targetScope"]:checked')?.value==='selected';
  $('target-picker').hidden=!selected;
  if(!selected)return;
  const q=$('target-search').value.trim();
  const matched=state.targetRoster.filter(s=>!q||s.display_name.includes(q)||String(s.student_number||'').includes(q));
  $('target-count').textContent=`已选 ${state.targetIds.size} 人；符合搜索 ${matched.length} 人${matched.length>100?'，当前显示前 100 人':''}`;
  const box=$('target-students');box.replaceChildren();
  for(const s of matched.slice(0,100)){
    const label=node('label','','assignment-target-option'),check=document.createElement('input');
    check.type='checkbox';check.value=s.id;check.checked=state.targetIds.has(s.id);
    check.addEventListener('change',()=>{if(check.checked)state.targetIds.add(s.id);else state.targetIds.delete(s.id);renderTargets();});
    label.append(check,node('span',`${s.student_number||'—'} 号 · ${s.display_name}`));box.append(label);
  }
}
const renderAssignments=()=>{
  const box=$('assignment-list');box.replaceChildren();
  const day=$('filter-day').value;
  const items=state.homeworks.filter(h=>h.class_id===state.context.classId&&(!day||String(h.assigned_on).slice(0,10)===day));
  if(!items.length){box.append(node('p','该日期暂无作业'));return;}
  for(const h of items){
    const card=node('article','',`assignment-card${state.homework?.id===h.id?' is-active':''}`);
    const info=node('div');info.append(node('strong',h.title),node('small',`${String(h.assigned_on).slice(0,10)} · ${h.grade_name} ${h.class_name} · ${h.status==='closed'?'已结束收件 · ':''}${h.submitted_count}/${h.target_count} 已交 · ${h.paper_received_count} 待拍${h.conflict_count?' · '+h.conflict_count+' 待核对':''}`));
    const button=node('button','查看收取情况','secondary');button.type='button';button.addEventListener('click',run(()=>openHomework(h.id)));
    card.append(info,button);box.append(card);
  }
};
function renderDailyOverview(data){
  const box=$('daily-overview');box.replaceChildren();
  if(!data.homeworks.length){box.append(node('p','该日期暂无作业'));return;}
  const rows=buildCollectionMatrix(state.targetRoster,data.homeworks,data.details).filter(row=>row.cells.size);
  for(const row of rows){
    const item=node('div','','student-collection-row');item.append(node('strong',`${row.number||'—'} 号 · ${row.name}`),node('span',`${row.received}/${row.total} 项已收${row.missing?' · '+row.missing+' 项逾期未交':''}${row.conflict?' · '+row.conflict+' 项重复待核对':''}`,'assignment-badge'));box.append(item);
  }
}
async function refreshRange(page=1){
  const from=$('matrix-from').value,to=$('matrix-to').value;
  const requestId=++state.matrixRequestId;
  $('matrix-count').textContent='正在查询日期范围…';
  try{
    const data=await loadCollectionPage(from,to,page);
    if(requestId!==state.matrixRequestId||from!==$('matrix-from').value||to!==$('matrix-to').value)return;
    state.rangeFrom=from;state.rangeTo=to;state.matrixHomeworks=data.homeworks||[];
    state.matrixRows=buildCollectionMatrix(state.targetRoster,data.homeworks||[],data.details||[]);
    state.matrixTaskPage=page;state.matrixHasMore=!!data.hasMore&&page<1000;
    state.matrixPage=0;renderCollectionMatrix();
  }catch(error){
    if(requestId!==state.matrixRequestId)return;
    renderCollectionMatrix();
    throw error;
  }
}
function renderCollectionMatrix(){
  const box=$('daily-matrix');box.replaceChildren();
  $('matrix-task-prev').disabled=state.matrixTaskPage<=1;
  $('matrix-task-next').disabled=!state.matrixHasMore;
  if(!state.matrixHomeworks.length){$('matrix-count').textContent='该范围暂无作业。';$('matrix-prev').disabled=true;$('matrix-next').disabled=true;$('matrix-export').disabled=true;return;}
  const filter=$('matrix-filter').value;
  const rows=state.matrixRows.filter(row=>filter==='all'||
    filter==='missing'&&row.missing>0||filter==='conflict'&&row.conflict>0||
    filter==='pending'&&[...row.cells.values()].some(cell=>['pending','draft'].includes(cell.status)));
  const pages=Math.max(1,Math.ceil(rows.length/100));state.matrixPage=Math.min(state.matrixPage,pages-1);
  const visible=rows.slice(state.matrixPage*100,(state.matrixPage+1)*100);
  const table=node('table','','assignment-matrix-table'),head=node('thead'),heading=node('tr');
  heading.append(node('th','学生'));
  for(const homework of state.matrixHomeworks)heading.append(node('th',homework.title));
  head.append(heading);table.append(head);
  const body=node('tbody');
  for(const row of visible){
    const tr=node('tr');tr.append(node('th',`${row.number||'—'} 号 · ${row.name}`));
    for(const homework of state.matrixHomeworks){
      const cell=row.cells.get(homework.id);
      tr.append(node('td',cell?`${labels[cell.status]||cell.status}${cell.conflict?' · 冲突':''}${cell.gradingStatus?' · '+(gradeLabels[cell.gradingStatus]||cell.gradingStatus):''}`:'非目标'));
    }body.append(tr);
  }
  table.append(body);box.append(table);
  $('matrix-count').textContent=`当前第 ${state.matrixTaskPage} 页作业（${state.matrixHomeworks.length} 项），符合本页筛选 ${rows.length}/${state.matrixRows.length} 名学生，学生第 ${state.matrixPage+1}/${pages} 页；非目标学生不计入应交。${state.matrixTaskPage===1000?'如仍有后续作业，请缩小日期范围。':''}`;
  $('matrix-prev').disabled=state.matrixPage===0;$('matrix-next').disabled=state.matrixPage>=pages-1;$('matrix-export').disabled=false;
}
const refreshAssignments=async(refreshMatrix=true)=>{
  const day=$('filter-day').value,data=await loadCollection(day,day);
  if(day!==$('filter-day').value)return;
  state.homeworks=data.homeworks;renderAssignments();renderDailyOverview(data);
  if(refreshMatrix)await refreshRange();
};
async function openHomework(id){
  const data=await api(`/parent/manage/homeworks/${id}/submissions`);
  state.homework=data.homework;state.students=data.students||[];
  $('assignment-detail').hidden=false;$('detail-title').textContent=data.homework.title;
  $('close-homework').hidden=data.homework.status==='closed';
  $('detail-summary').textContent=`目标 ${data.summary.target} 人 · 已提交照片 ${data.summary.submitted} 人（迟交 ${data.summary.late}） · 已收纸本待拍 ${data.summary.paper_received} 人 · 逾期未交 ${data.summary.missing} 人 · 重复待核对 ${data.summary.conflict} 人`;
  const box=$('student-list');box.replaceChildren();
  for(const s of state.students){
    const row=node('article','','student-collection-row');
    const info=node('div');info.append(node('strong',`${s.student_number||'—'} 号 · ${s.display_name}`),node('small',`${labels[s.status]||s.status}${s.conflict?' · 重复提交待核对':''}${s.grading_status?' · '+(gradeLabels[s.grading_status]||s.grading_status):''}`));
    const button=node('button','查看与处理','secondary');button.type='button';button.addEventListener('click',run(()=>openStudent(s.student_id)));
    row.append(info,button);box.append(row);
  }
  renderAssignments();
  if(state.student){const selected=state.students.find(s=>s.student_id===state.student.student_id);if(selected)await openStudent(selected.student_id);else{$('student-detail').hidden=true;state.student=null;}}
};
async function photoBlob(url){
  let r=await (globalThis.WswyFiles?.request||fetch)(base+url,{credentials:'same-origin',headers:window.WswyTeacherFeature.headers()});
  if(r.status===404&&/\/parent\/manage\/(photos|teacher-photos)\/[0-9a-f-]+$/.test(url)){
    r=await (globalThis.WswyFiles?.request||fetch)(base+url.replace(/\/parent\/manage\/(photos|teacher-photos)\//,'/parent/manage/archived-photos/'),
      {credentials:'same-origin',headers:window.WswyTeacherFeature.headers()});
  }
  if(!r.ok)throw Error('照片读取失败');return URL.createObjectURL(await r.blob());
}
function clearPhotos(){for(const url of state.photoUrls)URL.revokeObjectURL(url);state.photoUrls=[];}
async function renderPhotos(photos){
  clearPhotos();const box=$('student-photos');box.replaceChildren();
  for(const photo of photos||[]){
    const wrap=node('div');const img=document.createElement('img');img.alt='已提交作业照片';
    const route=photo.source==='teacher'?`/parent/manage/teacher-photos/${photo.id}`:`/parent/manage/photos/${photo.id}`;
    try{img.src=await photoBlob(route);state.photoUrls.push(img.src);}catch{img.alt='照片读取失败';}
    wrap.append(img);box.append(wrap);
  }
}
async function renderTeacherDraft(photos){
  $('draft-photos-title').hidden=!photos?.length;
  const box=$('draft-photos');box.replaceChildren();
  for(const photo of photos||[]){
    const wrap=node('div');const img=document.createElement('img');img.alt='教师待提交的新照片';
    try{img.src=await photoBlob(`/parent/manage/teacher-photos/${photo.id}`);state.photoUrls.push(img.src);}catch{img.alt='照片读取失败';}
    wrap.append(img);
    {
      const del=node('button','删除这张照片','secondary');del.type='button';del.addEventListener('click',run(async()=>{
        if(!confirm('确认删除这张待提交的照片？'))return;
        await api(`/parent/manage/teacher-photos/${photo.id}`,{method:'DELETE'});await openHomework(state.homework.id);
      }));wrap.append(del);
    }box.append(wrap);
  }
}
async function renderParentCandidates(){
  const box=$('parent-candidates');box.replaceChildren();
  const candidates=state.student?.parent_candidates||[];
  if(candidates.length<2)return;
  box.append(node('h3','家长提交版本（请核对照片后选择）'));
  for(const candidate of candidates){
    const item=node('article','','student-collection-row');const info=node('div');
    info.append(node('strong',`${new Date(candidate.submittedAt).toLocaleString('zh-CN')} · ${candidate.id===state.student.parent_submission_id?'当前采用':'未采用'}`));
    const previews=node('div','','assignment-photos');
    for(const photo of candidate.photos||[]){const img=document.createElement('img');img.alt='家长提交照片';
      try{img.src=await photoBlob(`/parent/manage/photos/${photo.id}`);state.photoUrls.push(img.src);}catch{img.alt='照片暂时无法读取';}previews.append(img);
    }info.append(previews);const choose=node('button','采用此版本','secondary');choose.type='button';
    choose.addEventListener('click',run(async()=>{await api(`/parent/manage/homeworks/${state.homework.id}/students/${state.student.student_id}/resolve`,{method:'POST',body:{source:'parent',sourceSubmissionId:candidate.id}});await reload();}));
    item.append(info,choose);box.append(item);
  }
}
async function renderGrade(){
  const box=$('grading-detail');box.replaceChildren();
  if(!state.student?.effective_source)return;
  const data=await api(`/parent/manage/homeworks/${state.homework.id}/students/${state.student.student_id}/grading`);
  if(!data.run){box.append(node('p','尚无批改任务'));return;}
  box.append(node('h3',`批改状态：${gradeLabels[data.run.status]||data.run.status}`));
  if(data.run.error_message)box.append(node('p',data.run.error_message));
  if(data.run.status==='failed'){
    const retry=node('button','重试批改','secondary');retry.type='button';retry.addEventListener('click',run(async()=>{
      await api(`/parent/manage/homeworks/${state.homework.id}/students/${state.student.student_id}/grading/retry`,{method:'POST',body:{}});await reload();
    }));box.append(retry);
  }
  for(const page of data.pages||[]){
    const article=node('article');article.append(node('strong',`第 ${box.querySelectorAll('article').length+1} 页 · ${page.status==='graded'?'建议已生成':page.status}`));
    if(page.status==='graded'){
      const image=document.createElement('img');image.className='grade-photo';image.alt='带旁批的作业照片';
      try{image.src=await photoBlob(page.annotatedUrl);state.photoUrls.push(image.src);article.append(image);}catch{article.append(node('p','旁批图暂时无法读取，请刷新重试'));}
    }
    if(page.overall_comment)article.append(node('p',page.overall_comment));
    for(const a of page.annotations||[]){const note=node('div','','note');note.append(node('strong',`旁批 ${a.index} · ${a.status}`),node('p',a.note||''));if(a.quote)note.append(node('p',`原文：${a.quote}`));article.append(note);}
    box.append(article);
  }
}
async function openStudent(id){
  const s=state.students.find(item=>item.student_id===id);if(!s)return;
  state.student=s;$('student-detail').hidden=false;$('student-title').textContent=`${s.student_number||'—'} 号 · ${s.display_name}`;
  $('student-status').textContent=`收取状态：${labels[s.status]||s.status}${s.conflict?'；两份照片需教师确认采用来源':''}`;
  $('conflict-actions').hidden=!s.conflict;
  $('teacher-photo').disabled=!!s.exempt_at||state.homework.status==='closed';
  $('teacher-submit').disabled=!!s.exempt_at||state.homework.status==='closed';
  $('exempt-student').textContent=s.exempt_at?'取消免交':'免交';
  await renderPhotos(s.photos);await renderTeacherDraft(s.teacher_draft_photos);await renderParentCandidates();await renderGrade();
}
async function reload(){await refreshAssignments();if(state.homework)await openHomework(state.homework.id);}
window.addEventListener('beforeunload',clearPhotos);
(async()=>{try{
  state.context=await window.WswyTeacherFeature.ready;
  $('assignment-content').hidden=false;$('assigned-on').value=dateChina();$('filter-day').value=dateChina();
  $('matrix-from').value=dateChina();$('matrix-to').value=dateChina();
  state.targetRoster=(await api(`/parent/manage/classes/${state.context.classId}/students`)).students||[];
  document.querySelectorAll('[name="targetScope"]').forEach(input=>input.addEventListener('change',renderTargets));
  $('target-search').addEventListener('input',renderTargets);renderTargets();
  $('filter-day').addEventListener('change',run(()=>refreshAssignments(false)));
  for(const id of ['matrix-from','matrix-to'])$(id).addEventListener('change',()=>{
    state.matrixRequestId++;state.matrixHomeworks=[];state.matrixRows=[];
    state.matrixTaskPage=1;state.matrixHasMore=false;renderCollectionMatrix();
    $('matrix-count').textContent='日期已更改，请重新查询范围。';
  });
  $('matrix-filter').addEventListener('change',()=>{state.matrixPage=0;renderCollectionMatrix();});
  $('matrix-prev').addEventListener('click',()=>{state.matrixPage--;renderCollectionMatrix();});
  $('matrix-next').addEventListener('click',()=>{state.matrixPage++;renderCollectionMatrix();});
  $('matrix-task-prev').addEventListener('click',run(()=>refreshRange(state.matrixTaskPage-1)));
  $('matrix-task-next').addEventListener('click',run(()=>refreshRange(state.matrixTaskPage+1)));
  $('matrix-load').addEventListener('click',run(()=>refreshRange()));
  $('matrix-export').addEventListener('click',run(async()=>{
    if(!state.matrixHomeworks.length)return;
    const from=state.rangeFrom,to=state.rangeTo;
    $('matrix-export').disabled=true;$('matrix-count').textContent='正在准备完整范围 CSV…';
    try{
    const data=await loadCollection(from,to);
    const rows=buildCollectionMatrix(state.targetRoster,data.homeworks,data.details);
    const format=cell=>`${labels[cell.status]||cell.status}${cell.conflict?' · 冲突':''}${cell.gradingStatus?' · '+(gradeLabels[cell.gradingStatus]||cell.gradingStatus):''}`;
    const csv='\ufeff'+collectionMatrixCsv(data.homeworks,rows,format);
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=`收件矩阵-${from}-${to}.csv`;
    link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }finally{renderCollectionMatrix();}
  }));
  $('publish-form').addEventListener('submit',run(async e=>{
    e.preventDefault();const form=new FormData(e.currentTarget);
    const due=form.get('dueAt');const body={classId:state.context.classId,subject:'chinese',title:form.get('title'),assignedOn:form.get('assignedOn'),taskType:form.get('taskType'),gradingContentType:form.get('gradingContentType'),estimatedMinutes:Number(form.get('estimatedMinutes')||0),instructions:form.get('instructions'),rubric:form.get('rubric'),parentUploadEnabled:form.has('parentUploadEnabled'),autoGradeEnabled:form.has('autoGradeEnabled'),dueAt:due?new Date(due).toISOString():null};
    if(form.get('targetScope')==='selected'){
      if(!state.targetIds.size)throw Error('请至少选择一名目标学生');
      body.targetStudentIds=[...state.targetIds];
    }
    const result=await api('/parent/manage/homeworks',{method:'POST',body});$('publish-status').textContent='已发布';e.currentTarget.reset();state.targetIds.clear();$('target-search').value='';renderTargets();$('assigned-on').value=dateChina();await reload();await openHomework(result.homework.id);
  }));
  $('refresh-detail').addEventListener('click',run(()=>openHomework(state.homework.id)));
  $('close-homework').addEventListener('click',run(async()=>{
    if(!confirm('结束收件后不能再上传照片；已有收件和批改记录会保留。确认结束？'))return;
    await api(`/parent/manage/homeworks/${state.homework.id}/close`,{method:'POST',body:{}});
    await reload();
  }));
  $('close-student').addEventListener('click',()=>{$('student-detail').hidden=true;state.student=null;clearPhotos();});
  $('paper-receive').addEventListener('click',run(async()=>{await api(`/parent/manage/homeworks/${state.homework.id}/students/${state.student.student_id}/paper`,{method:'POST',body:{received:true}});await reload();}));
  $('paper-reverse').addEventListener('click',run(async()=>{await api(`/parent/manage/homeworks/${state.homework.id}/students/${state.student.student_id}/paper`,{method:'POST',body:{received:false}});await reload();}));
  $('exempt-student').addEventListener('click',run(async()=>{const exempt=!state.student.exempt_at;const reason=exempt?prompt('请输入免交原因'):'';if(exempt&&reason===null)return;await api(`/parent/manage/homeworks/${state.homework.id}/students/${state.student.student_id}/exempt`,{method:'POST',body:{exempt,reason}});await reload();}));
  $('teacher-photo').addEventListener('change',run(async e=>{const files=[...e.currentTarget.files];for(let i=0;i<files.length;i++){
    status(`正在上传 ${i+1}/${files.length} 张`);const form=new FormData();form.append('photo',files[i]);await api(`/parent/manage/homeworks/${state.homework.id}/students/${state.student.student_id}/photos`,{method:'POST',form});
  }e.currentTarget.value='';status('照片已保存，请确认全部拍齐后提交');await reload();}));
  $('teacher-submit').addEventListener('click',run(async()=>{await api(`/parent/manage/homeworks/${state.homework.id}/students/${state.student.student_id}/submit`,{method:'POST',body:{}});status('照片已提交，批改任务已处理');await reload();}));
  for(const [id,source] of [['choose-parent','parent'],['choose-teacher','teacher']])$(id).addEventListener('click',run(async()=>{await api(`/parent/manage/homeworks/${state.homework.id}/students/${state.student.student_id}/resolve`,{method:'POST',body:{source}});await reload();}));
  await refreshAssignments();
}catch(e){window.WswyTeacherFeature.showError(e);}})();
