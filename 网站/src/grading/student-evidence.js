const base='/grading-api/api/v1';
const $=id=>document.getElementById(id);
const state={roster:[],photoUrls:[],student:null,classId:null,profile:null,selected:new Set(),
  jobId:null,practiceJobId:null,practice:null,resources:[],nextCursor:null};
const node=(tag,value,cls)=>{const element=document.createElement(tag);element.textContent=value??'';if(cls)element.className=cls;return element;};
const headers=()=>window.WswyTeacherFeature.headers();
async function api(route,method='GET',body){
  const response=await fetch(base+route,{method,credentials:'same-origin',
    headers:{...headers(),...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(data.error||'记录读取失败');
  return data;
}
function clearPhotos(){for(const url of state.photoUrls)URL.revokeObjectURL(url);state.photoUrls=[];}
function roster(){
  const query=$('evidence-search').value.trim();
  const matched=state.roster.filter(student=>!query||student.display_name.includes(query)||String(student.student_number||'').includes(query));
  $('evidence-roster-count').textContent=`符合搜索 ${matched.length} 人${matched.length>100?'，显示前 100 人':''}`;
  const list=$('evidence-roster');list.replaceChildren();
  for(const student of matched.slice(0,100)){
    const button=node('button',`${student.student_number||'—'} 号 · ${student.display_name}`,'secondary');
    button.type='button';button.addEventListener('click',()=>openStudent(student));list.append(button);
  }
}
const kinds={parent:'收作业',composition:'作文',timed:'限时作业',talk:'教师谈话'};
const review={teacher:'教师审定',system:'系统完整性审定',auto:'系统建议 · 待教师核对',teacher_authored:'教师记录'};
const categoryNames={stable:'多次稳定表现',repeated:'反复问题',change:'近期变化',insufficient:'证据不足'};
const key=item=>`${item.kind}:${item.sourceClassId}:${item.recordId}`;
const sourceRef=item=>({kind:item.kind,sourceClassId:item.sourceClassId,recordId:item.recordId});
async function showSource(ref){
  const id='source-'+key(ref);
  let card=document.getElementById(id);
  if(!card){
    const day=String(ref.occurredAt||'').slice(0,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return $('profile-status').textContent='该来源日期不可用，请调整历史记录日期范围。';
    $('evidence-from').value=day;$('evidence-to').value=day;
    await openStudent(state.student);card=document.getElementById(id);
    for(let page=0;!card&&state.nextCursor&&page<100;page++){
      const before=state.nextCursor;
      await openStudent(state.student,true);card=document.getElementById(id);
      if(state.nextCursor===before)break;
    }
  }
  if(card){card.scrollIntoView({block:'center'});card.focus();}
  else $('profile-status').textContent='当前日期未找到该来源；请核对原记录是否已撤回。';
}
async function loadProfiles(student){
  const panel=$('profile-panel');panel.hidden=false;
  try{
    const profile=await api('/student-profiles/'+student.id);
    if(state.student?.id!==student.id)return;
    state.profile=profile;
    $('profile-generate').disabled=!profile.enabled;
    $('profile-status').textContent=profile.enabled?
      '班级已开放。请选择 2 至 30 条作业或考试证据。':'本班尚未开放新增学情草案；已有版本仍可回看。';
    renderVersions();
    await loadPractice(student);
  }catch(error){state.profile=null;$('profile-generate').disabled=true;
    $('profile-status').textContent=error.message;$('profile-versions').replaceChildren();}
}
function option(value,label){const item=node('option',label);item.value=value;return item;}
async function showFollowup(version,itemIndex,container){
  container.replaceChildren(node('p','正在读取新作答与原学情…'));
  const route=`/student-practice/${state.student.id}/versions/${version.id}/followup/${itemIndex}`;
  try{
    const data=await api(route);
    const review=data.review?.status==='reviewed'&&!data.review.stale?data.review:null;
    const label=node('h4',`第 ${itemIndex+1} 题的新题复核`);
    const condition=data.hasNewWork?'已有纸本或照片收件':'尚无新作答或纸本收件';
    container.replaceChildren(label,node('p',`原学情：${data.oldClaim.text}`),
      node('p',`收件：${condition}；批改：${data.response.gradingStatus||'暂无'}。教师须查看原作答后判断是否可比。`),
      node('p','此处记录的是教师复核，不自动证明练习产生了效果。'));
    const old=node('div','','evidence-photos');
    for(const ref of data.oldEvidence){
      const button=node('button',`旧证据 · ${ref.title||ref.kind}`,'secondary');
      button.type='button';button.onclick=()=>showSource(ref);old.append(button);
    }
    const assignment=node('a','到收作业页查看新作答');assignment.href='/grading/assignments.html';
    container.append(old,assignment);
    for(const [index,photo] of data.newPhotos.entries()){
      const button=node('button',`查看新作答第 ${index+1} 张原图`,'secondary');button.type='button';
      button.onclick=async()=>{
        button.disabled=true;
        try{
          const response=await fetch(photo.url,{credentials:'same-origin',headers:headers()});
          if(!response.ok)throw Error('新作答原图读取失败');
          const url=URL.createObjectURL(await response.blob());state.photoUrls.push(url);
          const image=node('img');image.src=url;image.alt=`新作答第 ${index+1} 张原图`;
          button.replaceWith(image);
        }catch(error){button.disabled=false;$('practice-status').textContent=error.message;}
      };container.append(button);
    }
    if(data.review?.stale)container.append(node('p','原证据或新作答已变化，原复核结论失效，请重新核对。'));
    if(data.review?.status==='retracted')container.append(node('p','上次复核结论已撤回。'));
    const form=node('form','','followup-form');
    const comparable=node('input');comparable.type='checkbox';comparable.checked=review?.comparable||false;
    const comparableLabel=node('label','题目与原薄弱点可比');comparableLabel.prepend(comparable);
    const fields={},previous={comparisonReason:review?.comparison_reason,
      newObservation:review?.new_observation,uncertainty:review?.uncertainty,
      nextStep:review?.next_step};
    for(const [key,title] of [['comparisonReason','可比条件或不可比原因'],
      ['newObservation','新作答的逐题观察'],['uncertainty','仍不确定的地方'],['nextStep','教师决定的下一步']]){
      const input=node('textarea',previous[key]||'');input.maxLength=800;input.required=true;
      const wrapper=node('label',title);wrapper.append(input);form.append(wrapper);fields[key]=input;
    }
    const judgement=node('select');
    for(const [value,title] of [['insufficient','证据不足'],['improved','有改善迹象'],
      ['unchanged','暂未见变化'],['worse','本次表现更弱']])judgement.append(option(value,title));
    judgement.value=review?.judgement||'insufficient';
    const judgementLabel=node('label','教师判断');judgementLabel.append(judgement);
    const hint=node('p',data.nextHints[judgement.value]);
    judgement.onchange=()=>hint.textContent=data.nextHints[judgement.value];
    const checked=node('input');checked.type='checkbox';
    const checkedLabel=node('label','已核对新作答、原题与评分依据');checkedLabel.prepend(checked);
    const save=node('button','保存教师复核','primary');save.type='submit';
    form.prepend(comparableLabel,judgementLabel,hint);form.append(checkedLabel,save);
    save.disabled=!state.practice?.enabled||!data.profileFresh||!data.hasNewWork;
    form.onsubmit=async event=>{
      event.preventDefault();
      try{await api(route,'POST',{teacherCheckedNewWork:checked.checked,comparable:comparable.checked,
        judgement:judgement.value,...Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.value.trim()]))});
        await showFollowup(version,itemIndex,container);
        $('practice-status').textContent='教师复核已保存；旧证据或新作答变化时会标记失效。';
      }catch(error){$('practice-status').textContent=error.message;}
    };
    container.append(form);
    if(data.review?.status==='reviewed'){
      const retract=node('button','撤回复核结论','secondary');retract.type='button';
      retract.onclick=async()=>{
        if(!confirm('撤回这次复核结论？审计记录会保留。'))return;
        try{await api(route+'/retract','POST',{});await showFollowup(version,itemIndex,container);}
        catch(error){$('practice-status').textContent=error.message;}
      };container.append(retract);
    }
  }catch(error){container.replaceChildren(node('p',error.message));}
}
async function loadPractice(student){
  const panel=$('practice-panel');panel.hidden=false;
  try{
    const [resources,practice]=await Promise.all([
      api('/student-practice/classes/'+state.classId+'/resources'),
      api('/student-practice/'+student.id)
    ]);
    if(state.student?.id!==student.id)return;
    state.resources=resources.resources||[];state.practice=practice;
    $('practice-status').textContent=practice.enabled?
      '本班已开放。先登记本人原创来源，再为已发布学情生成逐人练习。':
      '本班尚未开放新增逐人练习；已有版本仍可回看。';
    $('practice-generate').disabled=!practice.enabled;
    $('practice-resource-form').querySelector('button[type=submit]').disabled=!practice.enabled;
    const profiles=$('practice-profile-select');profiles.replaceChildren(option('','选择教师已发布学情'));
    for(const version of state.profile?.versions||[])if(version.status==='published'&&!version.stale)
      profiles.append(option(version.id,`学情版本 · ${new Date(version.createdAt).toLocaleDateString('zh-CN')}`));
    const sources=$('practice-resource-select');sources.replaceChildren(option('','选择本人原创来源'));
    for(const resource of state.resources)sources.append(option(resource.id,resource.title));
    renderPracticeVersions();
    await loadApproved();
  }catch(error){state.practice=null;state.resources=[];
    $('practice-generate').disabled=true;$('practice-status').textContent=error.message;
    $('practice-versions').replaceChildren();}
}
async function loadApproved(){
  const list=$('practice-batch-list');list.replaceChildren();
  try{
    const data=await api('/student-practice/classes/'+state.classId+'/approved');
    $('practice-batch-publish').disabled=!data.enabled;
    for(const version of data.versions){
      const label=node('label',`${version.student_number||'—'} 号 · ${version.display_name} · ${version.difficulty} · ${version.question_count} 题`,'practice-confirm');
      const checkbox=node('input');checkbox.type='checkbox';checkbox.value=version.id;
      checkbox.dataset.student=version.student_id;checkbox.disabled=!data.enabled;
      label.prepend(checkbox);list.append(label);
    }
    if(!data.versions.length)list.append(node('p','本班暂无已批准、待发放的练习。'));
  }catch(error){list.append(node('p',error.message));$('practice-batch-publish').disabled=true;}
}
async function publishBatch(){
  const checked=[...$('practice-batch-list').querySelectorAll('input:checked')];
  if(!checked.length||checked.length>20)return $('practice-status').textContent='请选择 1 至 20 份已批准练习。';
  if(new Set(checked.map(item=>item.dataset.student)).size!==checked.length)
    return $('practice-status').textContent='同一学生本次只能选择一份练习。';
  if(!confirm(`确认分别向 ${checked.length} 名学生发放已审核练习？`))return;
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',
    month:'2-digit',day:'2-digit'}).format(new Date());
  try{
    const result=await api(`/student-practice/classes/${state.classId}/publish-batch`,'POST',
      {assignedOn:day,versions:checked.map(item=>item.value)});
    await loadPractice(state.student);
    $('practice-status').textContent=`已向 ${result.released.length} 名学生分别发放练习。`;
  }catch(error){$('practice-status').textContent=error.message;}
}
function renderPracticeVersions(){
  const list=$('practice-versions');list.replaceChildren();
  for(const version of state.practice?.versions||[]){
    const card=node('article','','evidence-item');
    const label={draft:'待教师审核',approved:'教师已核对',published:'已发放',rejected:'已拒绝',superseded:'历史版本'}[version.status]||version.status;
    card.append(node('h3',`逐人练习 · ${label}`),
      node('p',`学情版本 ${version.profileVersionId.slice(0,8)} · 来源 ${state.resources.find(item=>item.id===version.resourceId)?.title||'原资源'}`,'evidence-meta'));
    const original=state.resources.find(item=>item.id===version.resourceId);
    if(original)card.append(node('p',`原素材：${original.source_text}\n原参考答案：${original.answer_key}`,'evidence-meta'));
    const difficulty=node('select');for(const item of ['基础','适中','进阶'])difficulty.append(option(item,item));
    difficulty.value=version.difficulty;difficulty.disabled=version.status!=='draft'||!state.practice.enabled;
    const rationale=node('textarea',version.rationale);rationale.maxLength=600;
    rationale.disabled=version.status!=='draft'||!state.practice.enabled;
    card.append(node('label','难度'),difficulty,node('label','与学情的关联依据'),rationale);
    const edits=[];
    for(const [index,item] of version.items.entries()){
      const row=node('div','','practice-item');row.append(node('strong',`第 ${index+1} 题 · 对应学情第 ${item.focusClaimIndex+1} 条`));
      const fields={};
      for(const [name,title,max] of [['question','题目',600],['answer','参考答案',600],
        ['rubric','评分依据',800],['sourceExcerpt','原资源摘录',300]]){
        const input=node('textarea',item[name]);input.maxLength=max;
        input.disabled=version.status!=='draft'||!state.practice.enabled;
        input.setAttribute('aria-label',`第 ${index+1} 题${title}`);
        row.append(node('label',title),input);fields[name]=input;
      }
      card.append(row);edits.push({item,fields});
    }
    const actions=node('div','','evidence-photos');
    if(version.status==='draft'){
      const save=node('button','保存修改版','secondary');
      save.disabled=!state.practice.enabled;
      save.onclick=async()=>{
        try{await api(`/student-practice/${state.student.id}/versions/${version.id}/revisions`,'POST',{
          difficulty:difficulty.value,rationale:rationale.value.trim(),
          items:edits.map(({item,fields})=>({focusClaimIndex:item.focusClaimIndex,
            question:fields.question.value.trim(),answer:fields.answer.value.trim(),
            rubric:fields.rubric.value.trim(),sourceExcerpt:fields.sourceExcerpt.value.trim()}))});
          await loadPractice(state.student);$('practice-status').textContent='修改版已保存，请核对新版本。';
        }catch(error){$('practice-status').textContent=error.message;}
      };
      const reject=node('button','拒绝草案','secondary');reject.onclick=async()=>{
        if(!confirm('拒绝这份练习草案？记录会保留供审计。'))return;
        try{await api(`/student-practice/${state.student.id}/versions/${version.id}/reject`,'POST',{});
          await loadPractice(state.student);}catch(error){$('practice-status').textContent=error.message;}
      };
      const approve=node('button','逐题核对后批准','primary');approve.onclick=async()=>{
        if(!confirm('请确认已核对每道题的来源、答案、评分依据和难度。'))return;
        try{await api(`/student-practice/${state.student.id}/versions/${version.id}/approve`,'POST',{teacherChecked:true});
          await loadPractice(state.student);$('practice-status').textContent='教师已批准，待决定是否发放。';
        }catch(error){$('practice-status').textContent=error.message;}
      };
      approve.disabled=!state.practice.enabled;
      actions.append(save,reject,approve);
    }
    if(version.status==='approved'&&state.practice.enabled){
      const publish=node('button','发放给这名学生','primary');
      publish.onclick=async()=>{
        if(!confirm('将这份练习只发给当前学生？参考答案保留在教师练习版本中。'))return;
        const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',
          month:'2-digit',day:'2-digit'}).format(new Date());
        try{await api(`/student-practice/${state.student.id}/versions/${version.id}/publish`,'POST',
          {assignedOn:day,title:'逐人练习'});
          await loadPractice(state.student);$('practice-status').textContent='已只发给当前学生，可到收作业页查看。';
        }catch(error){$('practice-status').textContent=error.message;}
      };actions.append(publish);
    }
    if(version.status==='published'){
      const link=node('a','前往收作业查看');link.href='/grading/assignments.html';
      actions.append(link);
      version.items.forEach((_,index)=>{
        const open=node('button',`复核第 ${index+1} 题`,'secondary');open.type='button';
        const detail=node('div','','practice-followup');
        open.onclick=()=>showFollowup(version,index,detail);
        actions.append(open,detail);
      });
    }
    card.append(actions);list.append(card);
  }
  if(!list.children.length)list.append(node('p','还没有逐人练习版本。'));
}
async function generatePractice(){
  if(!state.practice?.enabled||!state.student)return;
  const profileVersionId=$('practice-profile-select').value,resourceId=$('practice-resource-select').value;
  if(!profileVersionId||!resourceId)return $('practice-status').textContent='请选择已发布学情和本人原创来源。';
  const studentId=state.student.id;$('practice-generate').disabled=true;
  try{
    const job=await api('/student-practice/'+studentId+'/generate','POST',{profileVersionId,resourceId});
    state.practiceJobId=job.jobId;$('practice-status').textContent='逐人练习草案已进入队列。';
    for(let attempt=0;attempt<120;attempt++){
      await new Promise(resolve=>setTimeout(resolve,3000));
      if(state.student?.id!==studentId||state.practiceJobId!==job.jobId)return;
      const result=await api(`/student-practice/${studentId}/jobs/${job.jobId}`);
      if(result.status==='done'){await loadPractice(state.student);
        $('practice-status').textContent='草案已生成，请核对题目、答案与来源。';return;}
      if(result.status==='failed')throw Error(`练习生成失败（${result.errorCode||'other'}）。`);
    }
    $('practice-status').textContent='任务仍在处理中，稍后重新打开该学生查看。';
  }catch(error){$('practice-status').textContent=error.message;}
  finally{state.practiceJobId=null;$('practice-generate').disabled=!state.practice?.enabled;}
}
function renderVersions(){
  const list=$('profile-versions');list.replaceChildren();
  if(state.profile?.excludedCount)list.append(node('p','部分历史版本引用了其他科目或已失效的作业，请重新选择语文证据。'));
  for(const version of state.profile?.versions||[]){
    const card=node('article','','evidence-item');
    const status={draft:'待教师审核',published:'教师已发布',rejected:'已拒绝',superseded:'历史版本',stale:'证据已变更'}[version.status]||version.status;
    card.append(node('h3',`学情版本 · ${status}`),
      node('p',`${new Date(version.createdAt).toLocaleString('zh-CN')} · ${version.modelId?'AI 草案':'教师填写'} · 引用 ${version.evidence.length} 条记录`,'evidence-meta'));
    if(version.stale)card.append(node('p','原始证据已更正或撤回，此版本不再适合用于新的作业建议。'));
    const edits=[];
    for(const claim of version.claims){
      const row=node('div','','profile-claim');
      row.append(node('strong',categoryNames[claim.category]||claim.category));
      const input=node('textarea',claim.text);input.rows=3;input.maxLength=300;input.disabled=version.status!=='draft'||!state.profile.enabled;
      input.setAttribute('aria-label',`${categoryNames[claim.category]||claim.category}的判断`);
      const refs=node('div','','evidence-photos');
      for(const citation of claim.evidenceKeys){
        const ref=version.evidence.find(item=>key(item)===citation);
        if(!ref)continue;
        const link=node('button',`查看来源 · ${ref.title} · ${String(ref.occurredAt||'').slice(0,10)}`,'secondary');
        link.type='button';link.onclick=()=>showSource(ref);refs.append(link);
      }
      row.append(input,refs);card.append(row);edits.push({claim,input});
    }
    const caveats=node('textarea',(version.caveats||[]).join('\n'));caveats.rows=3;
    caveats.disabled=version.status!=='draft'||!state.profile.enabled;
    caveats.setAttribute('aria-label','证据不足与待核说明，每行一条');
    card.append(node('label','证据不足与待核说明'),caveats);
    if(version.status==='draft'){
      const actions=node('div','','evidence-photos');
      const save=node('button','保存修改版','secondary');
      save.disabled=!state.profile.enabled;
      save.onclick=async()=>{
        try{
          const claims=edits.filter(({input})=>input.value.trim()).map(({claim,input})=>({...claim,text:input.value.trim()}));
          const next=await api('/student-profiles/'+state.student.id+'/drafts','POST',{
            evidence:version.evidence.map(sourceRef),claims,
            caveats:caveats.value.split('\n').map(value=>value.trim()).filter(Boolean),
            parentVersionId:version.id});
          $('profile-status').textContent='修改版已保存，请核对新版本后决定是否发布。';
          await loadProfiles(state.student);
          list.querySelector('article')?.scrollIntoView({block:'nearest'});
          return next;
        }catch(error){$('profile-status').textContent=error.message;}
      };
      const reject=node('button','拒绝草案','secondary');
      reject.onclick=async()=>{
        if(!confirm('拒绝这份草案？记录会保留供审计。'))return;
        try{await api(`/student-profiles/${state.student.id}/versions/${version.id}/reject`,'POST',{});
          await loadProfiles(state.student);}catch(error){$('profile-status').textContent=error.message;}
      };
      const publish=node('button','核对后发布','primary');
      publish.disabled=!state.profile.enabled;
      publish.onclick=async()=>{
        if(!confirm('请确认已逐条核对原始作业、考试、分数和证据引用。发布后会成为当前教师学情版本。'))return;
        try{await api(`/student-profiles/${state.student.id}/versions/${version.id}/publish`,'POST',{teacherChecked:true});
          await loadProfiles(state.student);$('profile-status').textContent='教师学情已发布。';}
        catch(error){$('profile-status').textContent=error.message;}
      };
      actions.append(save,reject,publish);card.append(actions);
    }
    list.append(card);
  }
  if(!list.children.length)list.append(node('p','还没有长期学情版本。'));
}
async function generateProfile(){
  if(!state.profile?.enabled||!state.student)return;
  const selected=(state.items||[]).filter(item=>state.selected.has(key(item)));
  if(selected.length<2||selected.length>30){$('profile-status').textContent='请选择 2 至 30 条已处理的作业或考试证据。';return;}
  const studentId=state.student.id;
  $('profile-generate').disabled=true;
  try{
    const job=await api('/student-profiles/'+studentId+'/generate','POST',{evidence:selected.map(sourceRef)});
    state.jobId=job.jobId;$('profile-status').textContent='草案已进入队列，正在等待 Agent 处理。';
    for(let attempt=0;attempt<120;attempt++){
      await new Promise(resolve=>setTimeout(resolve,3000));
      if(state.student?.id!==studentId||state.jobId!==job.jobId)return;
      const result=await api(`/student-profiles/${studentId}/jobs/${job.jobId}`);
      if(result.status==='done'){$('profile-status').textContent='草案已生成，请逐条核对。';
        await loadProfiles(state.student);return;}
      if(result.status==='failed')throw Error(`草案生成失败（${result.errorCode||'other'}），原记录与已发布版本未变。`);
    }
    $('profile-status').textContent='任务仍在处理中，稍后重新打开该学生查看。';
  }catch(error){$('profile-status').textContent=error.message;}
  finally{state.jobId=null;$('profile-generate').disabled=!state.profile?.enabled;}
}
async function openStudent(student,append=false){
  if(append&&!state.nextCursor)return;
  state.student=student;
  if(!append){
    state.selected.clear();state.items=[];state.profile=null;state.jobId=null;
    state.practice=null;state.practiceJobId=null;state.resources=[];state.nextCursor=null;
    $('profile-panel').hidden=true;$('practice-panel').hidden=true;
    clearPhotos();$('evidence-title').textContent=`${student.student_number||'—'} 号 · ${student.display_name}的历史记录`;
    $('evidence-list').replaceChildren();$('evidence-more').hidden=true;
  }
  $('evidence-status').textContent='正在读取…';
  $('evidence-more').disabled=true;
  try{
    const from=$('evidence-from').value,to=$('evidence-to').value;
    if(!from||!to||from>to)throw Error('请选择有效的开始和结束日期');
    const search=new URLSearchParams({from,to});
    if(append)search.set('cursor',state.nextCursor);
    const data=await api(`/student-evidence/${student.id}?${search}`);
    if(state.student?.id!==student.id)return;
    state.items=append?state.items.concat(data.items):data.items;
    state.nextCursor=data.nextCursor;
    $('evidence-more').hidden=!data.nextCursor;
    const list=$('evidence-list');
    $('evidence-status').textContent=data.limited?`已读取 ${state.items.length} 条，仍有下一页。`:
      state.items.length?`共 ${state.items.length} 条记录。系统审定只表示完整性检查，不等于教师认可语义。`:'暂无可关联的历史记录。';
    for(const item of data.items){
      const article=node('article','','evidence-item');
      article.id='source-'+key(item);article.tabIndex=-1;
      article.append(node('h3',`${kinds[item.kind]||item.kind} · ${item.title}`),
        node('p',`${String(item.occurredAt).slice(0,10)} · ${review[item.reviewSource]||(item.kind==='parent'?'收件事实':'待教师核对')} · ${item.sourceClassName||'原班级'}`,'evidence-meta'));
      if(item.eligibleForProfile){
        const label=node('label','','profile-select'),input=document.createElement('input');
        input.type='checkbox';input.checked=state.selected.has(key(item));
        input.addEventListener('change',()=>input.checked?state.selected.add(key(item)):state.selected.delete(key(item)));
        label.append(input,document.createTextNode('用于长期学情草案'));article.append(label);
      }
      if(item.summary)article.append(node('p',item.summary));
      if(item.score!==undefined&&item.score!==null)article.append(node('p',`记录分数：${typeof item.score==='object'?item.score.total??'已记录':item.score}`));
      if(item.originalPhotos?.length){
        const photos=node('div','','evidence-photos');
        item.originalPhotos.forEach((photo,index)=>{
          const button=node('button',`查看第 ${index+1} 张原图`,'secondary');button.type='button';
          button.addEventListener('click',async()=>{
            button.disabled=true;
            try{
              const response=await fetch(photo.url,{credentials:'same-origin',headers:headers()});
              if(!response.ok)throw Error('原图读取失败');
              const url=URL.createObjectURL(await response.blob());state.photoUrls.push(url);
              const image=document.createElement('img');image.src=url;image.alt=`${item.title}第 ${index+1} 张原图`;
              button.replaceWith(image);
            }catch(error){button.disabled=false;$('toast').textContent=error.message;}
          });photos.append(button);
        });article.append(photos);
      }
      list.append(article);
    }
    if(!append)await loadProfiles(student);
  }catch(error){$('evidence-status').textContent=error.message;}
  finally{$('evidence-more').disabled=false;}
}
window.addEventListener('beforeunload',clearPhotos);
(async()=>{try{
  const context=await window.WswyTeacherFeature.ready;
  state.classId=context.classId;
  const result=await api(`/identity/classes/${context.classId}/students`);
  state.roster=result.students||[];
  $('evidence-content').hidden=false;
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const from=new Date(day+'T00:00:00Z');from.setUTCDate(from.getUTCDate()-365);
  $('evidence-from').value=from.toISOString().slice(0,10);$('evidence-to').value=day;
  $('evidence-load').addEventListener('click',()=>state.student&&openStudent(state.student));
  $('evidence-more').addEventListener('click',()=>state.student&&openStudent(state.student,true));
  $('profile-generate').addEventListener('click',generateProfile);
  $('practice-generate').addEventListener('click',generatePractice);
  $('practice-batch-refresh').addEventListener('click',loadApproved);
  $('practice-batch-publish').addEventListener('click',publishBatch);
  $('practice-resource-form').addEventListener('submit',async event=>{
    event.preventDefault();
    if(!state.practice?.enabled)return;
    try{
      await api('/student-practice/classes/'+state.classId+'/resources','POST',{
        title:$('practice-resource-title').value.trim(),
        sourceText:$('practice-resource-text').value.trim(),
        answerKey:$('practice-resource-answer').value.trim(),
        teacherOriginalConfirmed:$('practice-resource-confirm').checked});
      $('practice-resource-form').reset();
      await loadPractice(state.student);$('practice-status').textContent='本人原创来源已保存。';
    }catch(error){$('practice-status').textContent=error.message;}
  });
  $('evidence-search').addEventListener('input',roster);roster();
}catch(error){window.WswyTeacherFeature.showError(error);}})();
