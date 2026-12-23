const $=id=>document.getElementById(id),base='/grading-api/api/v1/admin';
let busy=0,allCases=[],selectedCase=null,toastTimer;
const actions={photo_uploaded:'照片上传',photo_rotated_cw:'照片右转',photo_rotated_ccw:'照片左转',ai_requested:'AI 任务提交',ai_suggested:'AI 建议',ai_superseded:'重批覆盖',teacher_added:'教师新增',teacher_edited:'教师改写',teacher_confirmed:'教师确认',teacher_deleted:'教师删除',teacher_relocated:'移动位置',mark_added:'新增标记',mark_edited:'修改标记',mark_deleted:'删除标记',overall_comment_edited:'修改总评',page_confirmed:'整页审核'};
const reasons={ocr_error:'文字识别',judgment_error:'判断错误',location_error:'位置错误',wording:'措辞调整',duplicate:'重复建议',ai_missed:'教师报漏检',teacher_supplement:'教师补充',other:'其他',unspecified:'未填写'};
const statuses={ai_draft:'待确认',edited:'已改写',deleted:'已删除',confirmed:'已确认'};
const verdicts={correct:'正确',partial:'部分正确',incorrect:'错误',uncertain:'无法判断'};
const types={suggestion:'AI 建议',legacy_suggestion:'旧版 AI 建议',teacher_addition:'教师报漏检',empty_job:'AI 零建议任务'};
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3500);}
async function withBusy(message,fn){if(window.WswyUI?.isPageLoading())return fn();busy++;$('busy-label').textContent=message;if(!$('busy').open)$('busy').showModal();try{return await fn();}finally{busy=Math.max(0,busy-1);if(!busy&&$('busy').open)$('busy').close();}}
async function api(path,options={}){const {silent=false,message='正在处理…',...fetchOptions}=options;const run=async()=>{const response=await fetch(base+path,{credentials:'same-origin',...fetchOptions,headers:{'Content-Type':'application/json',...fetchOptions.headers}});
  let data;try{data=await response.json();}catch{data={};}if(!response.ok)throw new Error(data.error||'请求失败（'+response.status+'）');return data;};return silent?run():withBusy(message,run);}
const json=(method,data)=>({method,body:JSON.stringify(data)});
const localDay=date=>new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
const dateQuery=()=>'?from='+encodeURIComponent($('from').value)+'&to='+encodeURIComponent($('to').value);
function el(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=String(text);return node;}
function count(actionsList,name){return actionsList.find(row=>row.action===name)?.count||0;}
function metric(label,value,detail){const box=el('div','metric');box.append(el('span','',label),el('strong','',value),el('small','',detail));return box;}
function renderMetrics(data){const proposals=count(data.actions,'ai_suggested'),edits=count(data.actions,'teacher_edited'),deletions=count(data.actions,'teacher_deleted'),misses=data.reasons.filter(row=>row.reason_code==='ai_missed').reduce((sum,row)=>sum+row.count,0),reviewed=data.reviews.reduce((sum,row)=>sum+row.count,0);
  $('metrics').replaceChildren(metric('AI 建议事件',proposals,'只含启用审计后的建议'),metric('教师改写事件',edits,'重复修改会分别计数'),metric('教师删除事件',deletions,'需结合原因复核'),metric('人工裁决案例',reviewed,'累计样本，非总体准确率'),metric('教师报告漏检',misses,'不是完整漏检总数'),metric('完成整页审核',count(data.actions,'page_confirmed'),'不等于建议均正确'),metric('AI 任务提交',count(data.actions,'ai_requested'),'含等待处理的任务'),metric('教师新增旁批',count(data.actions,'teacher_added'),'可为主动补充'));
}
function renderBars(target,rows,label){const box=$(target);box.replaceChildren();if(!rows.length){box.append(el('p','empty-text','所选日期暂无记录'));return;}const max=Math.max(...rows.map(row=>row.count),1);
  for(const row of rows.slice(0,10)){const line=el('div','bar-row'),caption=el('span','',label(row)),track=el('div','bar'),bar=el('i');bar.style.width=(100*row.count/max)+'%';track.append(bar);line.append(caption,track,el('b','',row.count));box.append(line);}}
function renderContexts(rows){const tbody=$('contexts');tbody.replaceChildren();if(!rows.length){const tr=el('tr'),td=el('td','empty-text','所选日期暂无记录');td.colSpan=7;tr.append(td);tbody.append(tr);return;}
  for(const row of rows){const tr=el('tr');for(const value of [row.subject,row.grade_level,row.task_type,row.ai_suggestions,row.ai_edits,row.ai_deletions,row.reported_misses])tr.append(el('td','',value));tbody.append(tr);}}
function renderSummary(data){renderMetrics(data);renderBars('reasons',data.reasons,row=>(actions[row.action]||row.action)+' · '+(reasons[row.reason_code]||row.reason_code));renderBars('outcomes',data.aiSuggestionCurrentStatus,row=>statuses[row.status]||row.status);renderBars('verdicts',data.reviews,row=>verdicts[row.verdict]||row.verdict);renderContexts(data.contexts);$('summary-note').textContent=data.note;}
function caseKind(row){return types[row.case_type]||row.case_type;}
function caseFiltered(){const filter=$('case-filter').value;return allCases.filter(row=>filter==='all'||(filter==='reviewed')===Boolean(row.verdict));}
function renderCases(limited=false){const rows=caseFiltered();$('case-count').textContent=rows.length+' 条'+(limited?' · 列表有上限，请缩小日期范围':'');const list=$('case-list');list.replaceChildren();
  if(!rows.length){list.append(el('p','empty-text','暂无符合条件的案例'));return;}
  for(const row of rows){const button=el('button','case-item'+(selectedCase?.case_type===row.case_type&&selectedCase?.case_id===row.case_id?' active':''));button.type='button';
    button.append(el('strong','',caseKind(row)+' · '+row.title),el('span','',row.subject+(row.grade_level?' · '+row.grade_level:'')+' · '+(row.current_status?statuses[row.current_status]||row.current_status:'')),el('small','',row.snippet||'照片需要人工查看'));
    if(row.verdict)button.append(el('em','',`已复核：${verdicts[row.verdict]||row.verdict}`));button.onclick=()=>openCase(row);list.append(button);}}
function fact(title,value){const article=el('article');article.append(el('b','',title),el('p','',value||'暂无'));return article;}
function option(value,label){const node=el('option','',label);node.value=value;return node;}
async function openCase(row){try{selectedCase=row;renderCases();const data=await api('/cases/'+row.case_type+'/'+row.case_id,{message:'正在加载案例…'});const box=$('case-detail');box.replaceChildren();
  const head=el('div','detail-head');head.append(el('h3','',caseKind(row)+' · '+data.page.title),el('p','',`${data.page.subject} · ${data.page.grade_level||'年级未填'} · ${data.page.task_type||'任务类型未填'} · ${new Date(row.created_at).toLocaleString('zh-CN')}`));box.append(head);
  const layout=el('div','detail-layout'),photoWrap=el('div','detail-photo'),image=el('img');image.src=data.page.imageUrl;image.alt='需人工复核的作业照片';photoWrap.append(image);
  const facts=el('div','detail-facts');facts.append(fact('题目或要求',data.page.assignment_prompt),fact('批改量规',data.page.rubric),fact(row.case_type==='teacher_addition'?'教师补充批注':'AI 原始建议',data.candidate.original?.note||data.candidate.overall_comment||'本次没有建议'),fact('原句',data.candidate.original?.quote),fact('修改建议',data.candidate.original?.suggestion));
  if(data.current)facts.append(fact('当前状态与内容',(statuses[data.current.status]||data.current.status)+' · '+data.current.note));
  if(data.candidate.legacy)facts.append(fact('旧记录限制','此条生成于操作审计启用前，没有独立保存原始快照；此处显示现存记录。'));
  const teacherEvents=data.events.filter(event=>event.action.startsWith('teacher_'));if(teacherEvents.length)facts.append(fact('教师操作',teacherEvents.map(event=>`${actions[event.action]||event.action}${event.reason_code?' · '+(reasons[event.reason_code]||event.reason_code):''}${event.reason_note?'：'+event.reason_note:''}`).join('\n')));
  layout.append(photoWrap,facts);box.append(layout);
  const form=el('form','review-form');form.append(selectField('人工结论','review-verdict',[['','请选择'],['correct','正确'],['partial','部分正确'],['incorrect','错误'],['uncertain','无法判断']]),selectField('问题类型','review-issue',[['none','无明显问题'],['ocr','文字识别'],['judgment','判断错误'],['location','位置错误'],['wording','措辞不当'],['duplicate','重复'],['missed','漏检'],['other','其他']]),selectField('样本用途','review-split',[['development','开发样本'],['holdout','留出样本']]));
  const noteLabel=el('label','wide','判断依据');const textarea=el('textarea');textarea.id='review-note';textarea.maxLength=500;textarea.rows=3;textarea.placeholder='指出照片中的依据；无法判断时说明缺少什么';noteLabel.append(textarea);form.append(noteLabel);const save=el('button','primary','保存人工判断');save.type='submit';form.append(save);box.append(form);
  $('review-verdict').required=true;$('review-verdict').value=data.review?.verdict||'';$('review-issue').value=data.review?.issue_type||'none';$('review-split').value=data.review?.dataset_split||'development';textarea.value=data.review?.note||'';
  form.onsubmit=async event=>{event.preventDefault();try{await api('/reviews/'+row.case_type+'/'+row.case_id,{...json('PUT',{verdict:$('review-verdict').value,issueType:$('review-issue').value,datasetSplit:$('review-split').value,note:textarea.value}),message:'正在保存人工判断…'});toast('人工判断已保存');await refresh();}catch(error){toast(error.message);}};
}catch(error){toast(error.message);}}
function selectField(label,id,options){const wrapper=el('label','',label),select=el('select');select.id=id;select.append(...options.map(([value,text])=>option(value,text)));wrapper.append(select);return wrapper;}
function renderImprovements(rows){const box=$('improvements');box.replaceChildren();if(!rows.length){box.append(el('p','empty-text','尚无改进记录'));return;}
  const names={idea:'待验证',testing:'验证中',accepted:'已采纳',rejected:'未采纳'};
  for(const row of rows){const item=el('article','improve-item');item.append(el('h3','',row.title+' · '+names[row.status]),el('p','','假设：'+row.hypothesis),el('p','','拟改动：'+row.change_plan),el('p','','验证：'+row.evaluation_plan));if(row.outcome_note)item.append(el('p','','结果：'+row.outcome_note));
    const form=el('form');const status=el('select');for(const [key,label] of Object.entries(names))status.append(option(key,label));status.value=row.status;const outcome=el('input');outcome.maxLength=1000;outcome.placeholder='验证结果与发布／回退理由';outcome.value=row.outcome_note||'';const button=el('button','secondary','更新状态');button.type='submit';form.append(status,outcome,button);item.append(form);
    form.onsubmit=async event=>{event.preventDefault();try{await api('/improvements/'+row.id,{...json('PATCH',{status:status.value,outcomeNote:outcome.value}),message:'正在更新改进记录…'});toast('改进记录已更新');await refresh();}catch(error){toast(error.message);}};box.append(item);}}
async function refresh(){try{const [summary,cases,improvements]=await withBusy('正在汇总质量数据…',()=>Promise.all([api('/summary'+dateQuery(),{silent:true}),api('/cases'+dateQuery(),{silent:true}),api('/improvements',{silent:true})]));
  renderSummary(summary);allCases=cases.cases;renderCases(cases.limited);renderImprovements(improvements);
  if(selectedCase){const fresh=allCases.find(row=>row.case_type===selectedCase.case_type&&row.case_id===selectedCase.case_id);if(fresh){selectedCase=fresh;await openCase(fresh);}else selectedCase=null;}
}catch(error){toast(error.message);}}
async function showDashboard(){ $('login').hidden=true;$('dashboard').hidden=false;$('logout').hidden=false;const now=new Date();$('to').value=localDay(now);$('from').value=localDay(new Date(now.getTime()-29*86400000));await refresh();}
$('login-form').onsubmit=async event=>{event.preventDefault();try{await api('/login',{...json('POST',{password:$('password').value}),message:'正在核验管理员口令…'});$('password').value='';showDashboard();}catch(error){toast(error.message);}};
$('logout').onclick=async()=>{try{await api('/logout',{...json('POST',{}),message:'正在退出…'});location.reload();}catch(error){toast(error.message);}};
$('refresh').onclick=refresh;$('case-filter').onchange=()=>renderCases();
$('export').onclick=async()=>{try{const data=await api('/events'+dateQuery(),{message:'正在导出私有明细…'}),blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=el('a');link.href=url;link.download='旁批管理明细-'+data.from+'-'+data.to+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);toast('明细含作业原句，请在受控设备保存');}catch(error){toast(error.message);}};
$('improve-form').onsubmit=async event=>{event.preventDefault();try{await api('/improvements',{...json('POST',{title:$('improve-title').value,hypothesis:$('improve-hypothesis').value,changePlan:$('improve-change').value,evaluationPlan:$('improve-evaluation').value}),message:'正在记录改进假设…'});$('improve-form').reset();toast('改进假设已记录');await refresh();}catch(error){toast(error.message);}};
$('busy').addEventListener('cancel',event=>event.preventDefault());
api('/session',{silent:true}).then(showDashboard).catch(()=>{});
