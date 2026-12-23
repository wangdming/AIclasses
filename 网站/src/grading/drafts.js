const $=id=>document.getElementById(id),feature=window.WswyTeacherFeature,pendingBatchKey=()=>`draftImportPendingBatchId:${feature.currentClassId}`;
let current=null,detail=null,selectedJob=null,busyCount=0,pollTimer=null,toastTimer=null,editing=false,activeImport=null,importTimer=null,searchPage=1,searchTotal=0;
const selectedBatchIds=new Set();
const json=(method,body)=>({method,body:JSON.stringify(body)});
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3700);}
const confirmAction=(message,danger=false)=>window.WswyUI?.confirm?.({title:danger?'确认删除':'请确认',message,danger,confirmLabel:danger?'删除':'确认'})??Promise.resolve(false);
async function busy(message,fn){if(window.WswyUI?.isPageLoading())return fn();busyCount++;$('busy-label').textContent=message;if(!$('busy').open)$('busy').showModal();try{return await fn();}finally{busyCount--;if(!busyCount&&$('busy').open)$('busy').close();}}
async function api(path,options={}){const {quiet=false,message='正在处理…',...rest}=options;const run=async()=>{const r=await (globalThis.WswyFiles?.request||fetch)((await feature.base())+path,{credentials:'same-origin',...rest,headers:{...(rest.body instanceof FormData?{}:{'Content-Type':'application/json'}),...feature.headers(),...rest.headers}});if(!r.ok){let data={};try{data=await r.json();}catch{}throw new Error(data.error||`请求失败（${r.status}）`);}return r.headers.get('content-type')?.includes('application/json')?r.json():r.blob();};return quiet?run():busy(message,run);}
const el=(tag,cls,text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x;};
const selectedBatchClass=()=>{const option=$('batch-class').selectedOptions[0];return {id:option?.value||'',name:option?.dataset.className||'',grade:option?.dataset.grade||''};};
function saveBlob(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}
function photoLoader(){
  const items=new Map(),pending=new Set();
  let open=true,active=0;
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    for(const entry of entries){
      const item=items.get(entry.target);
      if(!item)continue;
      if(entry.isIntersecting){
        if(!item.url&&!item.failed)pending.add(item);
      }else {
        pending.delete(item);
        item.controller?.abort();
        if(item.url&&$('large-photo').src!==item.url){
          URL.revokeObjectURL(item.url);item.url=null;item.img.removeAttribute('src');
        }
      }
    }
    pump();
  },{rootMargin:'500px 0px'}):null;
  function pump(){
    while(open&&active<2&&pending.size){
      const item=pending.values().next().value;
      pending.delete(item);
      if(item.url)continue;
      if(item.controller){item.again=true;continue;}
      active++;
      const controller=item.controller=new AbortController();
      api('/draft-pages/'+item.id+'/image',{quiet:true,signal:controller.signal}).then(async blob=>{
        if(!open||controller.signal.aborted)return;
        item.url=URL.createObjectURL(blob);
        item.img.src=item.url;await item.img.decode();
        if(open&&!controller.signal.aborted)item.ready(item.url);
      }).catch(()=>{
        if(!open||controller.signal.aborted)return;
        if(item.url)URL.revokeObjectURL(item.url);
        item.url=null;item.failed=true;item.img.removeAttribute('src');
        item.img.alt='原图加载失败，点击重试';
      }).finally(()=>{
        item.controller=null;active--;
        if(item.again){item.again=false;pending.add(item);}
        pump();
      });
    }
  }
  return {
    add(img,id,ready=()=>{}){
      const item={id,img,ready};
      items.set(img,item);
      img.addEventListener('click',()=>{if(!item.url){item.failed=false;pending.add(item);pump();}});
      if(observer)observer.observe(img);else{pending.add(item);pump();}
    },
    close(){
      open=false;observer?.disconnect();pending.clear();
      for(const item of items.values()){item.controller?.abort();if(item.url)URL.revokeObjectURL(item.url);}
      items.clear();
    }
  };
}
let detailLoader,importLoader;
function clearPhotos(){detailLoader?.close();detailLoader=null;}

async function showApp(){ $('login').hidden=true;$('app').hidden=false;$('logout').hidden=false;await loadDraftSearch();const pending=localStorage.getItem(pendingBatchKey());if(pending)await openImport(pending,{quiet:true}).catch(()=>localStorage.removeItem(pendingBatchKey()));}
async function openDraft(id,{quiet=false}={}){
  if(editing&&id!==current&&!(await confirmAction('当前文字尚未保存，确定切换草稿吗？')))return;
  current=id;editing=false;clearTimeout(pollTimer);
  const fetched=await api('/drafts/'+id,{quiet,message:'正在打开草稿…'});if(id!==current)return;
  detail=fetched;
  if(!$('detail-dialog').open)$('detail-dialog').showModal();
  const d=detail.draft,meta=d.grouping_meta||{};
  $('draft-title').textContent=d.title;
  $('draft-meta').textContent=`${d.grade_level}${d.assignment_prompt?' · '+d.assignment_prompt:''}`;
  renderImportSummary(d,meta,detail.jobs[0]);
  $('polish').disabled=meta.identityStatus==='needs_identity'||!!(meta.batchId&&meta.completion&&meta.completion!=='complete');
  $('polish').textContent=detail.jobs[0]?.status==='failed'?'重新识别并生成修改示例':'识别并生成修改示例';
  await renderPages(detail.pages);renderHistory(detail.jobs);
  const latest=detail.jobs[0];if(latest){selectJob(selectedJob&&detail.jobs.some(x=>x.id===selectedJob.id)?detail.jobs.find(x=>x.id===selectedJob.id):latest);if(latest.status==='queued'||latest.status==='claimed')schedulePoll(id);}else{$('result').hidden=true;selectedJob=null;}
}
function renderImportSummary(d,meta,latest){
  const summary=$('draft-import-summary');summary.replaceChildren();summary.hidden=!meta.batchId;
  if(meta.batchId){
    const state=latest?.status==='done'?'润色完成':latest?.status==='failed'?'润色失败':latest?.status==='claimed'?'正在润色':latest?.status==='queued'?'等待润色':meta.processingStatus==='needs_identity'?'请核对学生信息':meta.processingStatus==='failed'?'处理失败':'未自动润色';
    summary.append(el('h3','',`批量处理结果 · ${state}`),el('p','',`题目：${d.title}${meta.detectedTitle&&meta.titleSource==='teacher'?`（照片原题：${meta.detectedTitle}）`:''}`),el('p','',`学生：${meta.studentName||'待核对'}${meta.studentNumber?' · 学号 '+meta.studentNumber:''} · 原照片 ${meta.sourcePhotoNumbers?.join('、')||'—'}`));
    if(meta.failureReason||latest?.errorMessage)summary.append(el('p','batch-failure',`原因：${latest?.errorMessage||meta.failureReason}`));
    if(meta.identityStatus==='needs_identity'){
      const button=el('button','secondary','核对学生信息');button.onclick=()=>openImport(meta.batchId).then(()=>$('batch-result').scrollIntoView({behavior:'smooth'})).catch(error=>toast(error.message));summary.append(button);
    }
  }
}
async function renderPages(pages){clearPhotos();const box=$('page-list');box.replaceChildren();detailLoader=photoLoader();for(let i=0;i<pages.length;i++){const p=pages[i],card=el('div','page'),img=el('img');img.alt=`草稿第 ${i+1} 页`;img.title='点击查看原图';img.tabIndex=0;const enlarge=()=>{if(!img.src)return;$('large-photo').src=img.src;$('large-photo').alt=img.alt;$('photo-dialog').showModal();};img.onclick=enlarge;img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();enlarge();}};card.append(img);const caption=el('div','caption');caption.append(el('b','',`第 ${i+1} 页`));const actions=el('span');for(const [label,shift] of [['↑',-1],['↓',1]]){const b=el('button','',label);b.title=shift<0?'上移':'下移';b.disabled=i+shift<0||i+shift>=pages.length;b.onclick=()=>movePage(i,shift);actions.append(b);}const del=el('button','delete','删除');del.onclick=()=>deletePage(p);actions.append(del);caption.append(actions);card.append(caption);box.append(card);detailLoader.add(img,p.id);}}
function renderHistory(jobs){const box=$('job-list');box.replaceChildren();$('history').hidden=!jobs.length;for(const j of jobs){const row=el('div','job-item'),button=el('button','',`${new Date(j.createdAt).toLocaleString('zh-CN')} · ${j.mode==='photos'?'照片识别':'校正原文'} · ${j.status==='done'?'已完成':j.status==='failed'?'失败':'处理中'}`);button.onclick=()=>selectJob(j);row.append(button,el('span','',j.reviewedAt?(j.reviewSource==='teacher'?'已审定（教师）':j.reviewSource==='system'?'已审定（系统）':''):''));box.append(row);}}
function selectJob(job){selectedJob=job;editing=false;$('result').hidden=false;const done=job.status==='done',approved=['teacher','system'].includes(job.reviewSource)&&!!job.reviewedAt;$('job-state').textContent=job.status==='failed'?'处理失败：'+(job.errorMessage||'请重试；已上传的照片和分篇结果仍保留'):done?`${job.mode==='photos'?'照片识别':'校正原文'} · ${new Date(job.completedAt).toLocaleString('zh-CN')}`:'服务器 AI 正在识别与润色，请稍候；完成后页面会自动更新。';$('review-tag').textContent=job.status==='failed'?'处理失败':approved?(job.reviewSource==='teacher'?'已审定（教师）':'已审定（系统）'):done?'待核对':'处理中';$('review-tag').classList.toggle('approved',approved);$('review-tag').classList.toggle('failed',job.status==='failed');$('original').value=job.teacherOriginalText??job.originalText??'';$('polished').value=job.teacherPolishedText??job.polishedText??'';$('original').disabled=!done;$('polished').disabled=!done;$('original').placeholder=job.status==='failed'?'处理失败，可重新识别':'等待识别';$('polished').placeholder=job.status==='failed'?'处理失败，可重新生成':'等待生成';for(const [key,values,empty] of [['changes',job.changeNotes,'暂无修改说明'],['uncertainties',job.uncertainties,'未标出待核对处；仍需检查原图']]){const list=$(key);list.replaceChildren(...((values?.length?values:[empty]).map(v=>el('li','',v))));}setButtons();}
function setButtons(){const done=selectedJob?.status==='done';$('save').disabled=!done;$('regenerate').disabled=!done;$('approve').disabled=!done;$('copy').disabled=!done;$('download').disabled=!done;}
function schedulePoll(id){clearTimeout(pollTimer);pollTimer=setTimeout(async()=>{if(current!==id)return;try{const fresh=await api('/drafts/'+id,{quiet:true});if(current!==id)return;const latest=fresh.jobs[0];if(latest?.status==='queued'||latest?.status==='claimed'){schedulePoll(id);return;}detail=fresh;renderImportSummary(fresh.draft,fresh.draft.grouping_meta||{},latest);renderHistory(fresh.jobs);if(!editing&&selectedJob?.id===latest?.id)selectJob(latest);if(latest?.status==='failed')toast('草稿处理失败，可重新提交');await loadDraftSearch().catch(()=>{});}catch{schedulePoll(id);}},5000);}
async function movePage(i,shift){try{const ids=detail.pages.map(p=>p.id);[ids[i],ids[i+shift]]=[ids[i+shift],ids[i]];await api(`/drafts/${current}/reorder`,{...json('POST',{pageIds:ids}),message:'正在调整页序…'});await openDraft(current);}catch(e){toast(e.message);}}
async function deletePage(page){if(!(await confirmAction('确定删除这页草稿照片吗？',true)))return;try{await api('/draft-pages/'+page.id,{method:'DELETE',message:'正在删除照片…'});await openDraft(current);await loadDraftSearch();}catch(e){toast(e.message);}}
function openDialog(){$('dialog-title').textContent='编辑草稿信息';$('title').value=detail.draft.title;$('prompt').value=detail.draft.assignment_prompt||'';$('draft-dialog').showModal();}
$('logout').onclick=()=>feature.logout();
$('edit-draft').onclick=openDialog;$('cancel-dialog').onclick=()=>$('draft-dialog').close();
$('draft-form').onsubmit=async e=>{e.preventDefault();try{const body={title:$('title').value,gradeLevel:detail.draft.grade_level,assignmentPrompt:$('prompt').value};await api(`/drafts/${current}`,{...json('PATCH',body),message:'正在保存草稿信息…'});$('draft-dialog').close();selectedJob=null;await openDraft(current);await loadDraftSearch();toast('信息已更新');}catch(error){toast(error.message);}};
async function refreshAfterDelete(){await Promise.all([loadDraftSearch(),activeImport?openImport(activeImport,{quiet:true,refreshSearch:false}).catch(()=>{}):Promise.resolve()]);}
async function deleteDraft(id){if(!(await confirmAction('删除这篇草稿、照片及所有生成记录？此操作无法恢复。',true)))return;try{await busy('正在删除并更新草稿列表…',async()=>{await api('/drafts/'+id,{method:'DELETE',quiet:true});if(current===id){$('detail-dialog').close();current=null;selectedJob=null;clearPhotos();}await refreshAfterDelete();});toast('草稿已删除');}catch(e){toast(e.message);}}
function updateSelectedBatches(){const count=selectedBatchIds.size;for(const [id,label] of [['delete-selected','删除所选'],['download-selected','下载所选']]){const button=$(id);button.classList.toggle('is-inactive',!count);button.disabled=!count;button.textContent=`${label}（${count}）`;}}
async function deleteBatches(ids){if(!ids.length)return;if(!(await confirmAction(`删除选中的 ${ids.length} 个批次及其中全部作文、照片和生成记录？此操作无法恢复。`,true)))return;try{await busy(`正在删除 ${ids.length} 个批次…`,async()=>{await api('/draft-imports/bulk-delete',{...json('POST',{ids}),quiet:true});ids.forEach(id=>selectedBatchIds.delete(id));if(ids.includes(activeImport)){$('batch-result').hidden=true;activeImport=null;clearTimeout(importTimer);localStorage.removeItem(pendingBatchKey());}if($('detail-dialog').open)$('detail-dialog').close();await loadDraftSearch();});toast(`已删除 ${ids.length} 个批次`);}catch(error){toast(error.message);}}
async function downloadBatches(ids){if(!ids.length)return;try{const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});const blob=ids.length===1?await api(`/draft-imports/${ids[0]}/archive`,{message:'正在打包润色结果…'}):await api('/draft-imports/archive',{...json('POST',{ids}),message:'正在打包多个批次的润色结果…'});saveBlob(blob,`作文润色结果-${day}-${ids.length}批.zip`);}catch(error){toast(error.message);}}
$('delete-selected').onclick=()=>deleteBatches([...selectedBatchIds]);
$('download-selected').onclick=()=>downloadBatches([...selectedBatchIds]);
$('delete-draft').onclick=()=>deleteDraft(current);
$('close-detail').onclick=()=>$('detail-dialog').close();$('close-photo').onclick=()=>$('photo-dialog').close();$('detail-dialog').addEventListener('close',()=>{clearTimeout(pollTimer);current=null;clearPhotos();});
$('photos').onchange=async e=>{const files=[...e.target.files];e.target.value='';if(!files.length)return;if(!current)return toast('请先新建草稿');if(detail.pages.length+files.length>8)return toast('每篇最多 8 页');try{await busy(`正在上传 1/${files.length} 页…`,async()=>{for(let i=0;i<files.length;i++){const fd=new FormData();fd.append('file',files[i]);$('busy-label').textContent=`正在上传 ${i+1}/${files.length} 页…`;await api(`/drafts/${current}/pages`,{method:'POST',body:fd,quiet:true});}});await openDraft(current);await loadDraftSearch();toast('照片已上传，请确认页序');}catch(error){toast(error.message);await openDraft(current);}};
$('polish').onclick=async()=>{if(!current)return;try{const job=await api(`/drafts/${current}/polish`,{...json('POST',{}),message:'正在提交润色任务…'});selectedJob=job;await openDraft(current);toast('已提交，等待服务器 Agent 处理');}catch(e){toast(e.message);}};
for(const id of ['original','polished'])$(id).addEventListener('input',()=>{editing=true;setButtons();});
$('save').onclick=async()=>{try{const job=await api(`/draft-jobs/${selectedJob.id}/review`,{...json('PATCH',{editVersion:selectedJob.editVersion,originalText:$('original').value,polishedText:$('polished').value,approve:false}),message:'正在保存教师修改…'});selectedJob=job;editing=false;await openDraft(current);toast('已保存；现在可以复制或下载');}catch(e){toast(e.message);}};
$('approve').onclick=async()=>{if(!(await confirmAction('请确认已对照原图核对内容，并审定示例稿。')))return;try{const job=await api(`/draft-jobs/${selectedJob.id}/review`,{...json('PATCH',{editVersion:selectedJob.editVersion,originalText:$('original').value,polishedText:$('polished').value,approve:true}),message:'正在保存审定稿…'});selectedJob=job;editing=false;await openDraft(current);toast('示例稿已审定');}catch(e){toast(e.message);}};
$('regenerate').onclick=async()=>{if(!$('original').value.trim())return toast('请先校正原文');if(!(await confirmAction('将使用左侧校正原文重新润色，历史版本会保留。继续吗？')))return;try{const job=await api(`/drafts/${current}/polish`,{...json('POST',{sourceText:$('original').value}),message:'正在提交重新润色任务…'});selectedJob=job;editing=false;await openDraft(current);toast('已提交重新润色任务');}catch(e){toast(e.message);}};
async function saveBeforeExport(){if(!editing)return;const job=await api(`/draft-jobs/${selectedJob.id}/review`,{...json('PATCH',{editVersion:selectedJob.editVersion,originalText:$('original').value,polishedText:$('polished').value,approve:false}),message:'正在保存本次修改…'});selectedJob=job;editing=false;setButtons();$('review-tag').textContent='待教师审核';$('review-tag').classList.remove('approved');}
$('copy').onclick=async()=>{try{await saveBeforeExport();await navigator.clipboard.writeText($('polished').value);toast(selectedJob?.reviewedAt?'审定稿已复制':'未审定示例稿已复制');}catch(e){toast(e.message||'复制失败，请手动选择文字');}};
$('download').onclick=async()=>{try{await saveBeforeExport();const blob=await api(`/draft-jobs/${selectedJob.id}/document`,{...json('POST',{polishedText:$('polished').value}),message:'正在生成 Word…'});saveBlob(blob,(detail.draft.title||'作文')+'-润色示例稿.docx');}catch(e){toast(e.message);}};
const importStatus=s=>({uploading:'待提交',queued:'等待分篇',claimed:'正在分篇',done:'分篇完成',failed:'识别失败'})[s]||s;
async function loadDraftSearch(){
  const query=new URLSearchParams({page:String(searchPage)});
  for(const [key,id] of [['date','search-date'],['title','search-title'],['studentName','search-student'],['studentNumber','search-number']])if($(id).value.trim())query.set(key,$(id).value.trim());
  const data=await api('/draft-imports/search?'+query,{quiet:true});searchTotal=data.total;
  if(searchPage>1&&searchPage>Math.max(1,Math.ceil(data.total/data.pageSize))){searchPage=Math.max(1,Math.ceil(data.total/data.pageSize));return loadDraftSearch();}
  const box=$('draft-search-results');box.replaceChildren();
  if(!data.items.length)box.append(el('p','batch-empty','没有符合条件的批次'));
  for(const row of data.items){
    const card=el('div','draft-search-item'),info=el('div','draft-search-item-info'),actions=el('div','draft-search-item-actions'),check=el('input','draft-search-check');
    check.type='checkbox';check.checked=selectedBatchIds.has(row.id);check.setAttribute('aria-label',`选择批次：${row.title}`);check.onchange=()=>{if(check.checked)selectedBatchIds.add(row.id);else selectedBatchIds.delete(row.id);card.classList.toggle('is-selected',check.checked);updateSelectedBatches();};card.classList.toggle('is-selected',check.checked);
    const status=row.status==='done'&&row.essay_count>0&&row.done_polish_count===row.essay_count?'润色完成':
      row.active_polish_count?`润色中（${row.active_polish_count} 篇）`:
      row.failed_polish_count?'部分润色失败':row.status==='done'?'分篇完成':importStatus(row.status);
    info.append(el('strong','',`${row.class_name||'未记录班级'} · ${row.title}`),el('p','',`${new Date(row.created_at).toLocaleDateString('zh-CN')} · ${row.page_count} 张照片 · ${row.essay_count} 篇作文 · ${status}${row.legacy?' · 旧批次不可打包':''}`));
    const open=el('button','secondary','查看批次');open.onclick=()=>openImport(row.id,{showGroups:true}).then(()=>
      $('batch-result').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'})).catch(error=>toast(error.message));
    const download=el('button','secondary','下载 ZIP');download.disabled=row.status!=='done'||!!row.active_polish_count||row.legacy||!row.class_name;download.onclick=()=>downloadBatches([row.id]);
    const remove=el('button','danger','删除');remove.onclick=()=>deleteBatches([row.id]);actions.append(open,download,remove);
    card.append(check,info,actions);box.append(card);
  }
  $('search-page-label').textContent=`第 ${data.page} / ${Math.max(1,Math.ceil(data.total/data.pageSize))} 页 · 共 ${data.total} 个批次`;
  $('search-prev').disabled=searchPage<=1;$('search-next').disabled=searchPage*data.pageSize>=data.total;
  updateSelectedBatches();
}
$('draft-search-form').onsubmit=e=>{e.preventDefault();searchPage=1;selectedBatchIds.clear();loadDraftSearch().catch(err=>toast(err.message));};
$('search-prev').onclick=()=>{if(searchPage>1){searchPage--;loadDraftSearch().catch(err=>toast(err.message));}};
$('search-next').onclick=()=>{if(searchPage*10<searchTotal){searchPage++;loadDraftSearch().catch(err=>toast(err.message));}};
async function openImport(id,{quiet=false,refreshSearch=true,showGroups=false}={}){
  clearTimeout(importTimer);
  activeImport=id;
  const data=await api('/draft-imports/'+id,{quiet,message:'正在读取分篇结果…'});
  if(activeImport!==id)return;
  $('batch-title').value=data.batch.title==='批量照片导入'?'':data.batch.title;
  if(data.batch.assignment_prompt)$('batch-prompt').value=data.batch.assignment_prompt;
  if(['uploading','queued','claimed','failed'].includes(data.status)&&data.slots?.length)localStorage.setItem(pendingBatchKey(),id);
  else if(data.status==='done'&&localStorage.getItem(pendingBatchKey())===id)localStorage.removeItem(pendingBatchKey());
  $('batch-start').textContent='上传并自动分篇、润色';
  importLoader?.close();importLoader=photoLoader();
  const box=$('batch-result');box.hidden=false;box.replaceChildren();
  const groups=data.job?.result?.groups||[];
  const count=data.slots?.length||data.pages.length||groups.reduce((n,g)=>n+(g.pageIds?.length||0),0)||0;
  const batchState=data.status==='done'&&groups.some(g=>g.isEssay)&&groups.filter(g=>g.isEssay).every(g=>g.processingStatus==='done')?'润色完成':importStatus(data.status);
  const head=el('div','batch-result-head');
  const close=el('button','secondary','返回查询列表');close.type='button';close.onclick=()=>{box.hidden=true;activeImport=null;clearTimeout(importTimer);$('draft-search-results').scrollIntoView({behavior:'smooth',block:'start'});};
  head.append(el('h3','',`本批次 · ${count} 张照片`),el('span','batch-state',batchState),close);
  box.append(head);
  if(data.status==='failed'){
    box.append(el('p','batch-warning',data.job?.errorMessage||'分篇失败'));
    const retry=el('button','secondary','重新识别');
    retry.onclick=async()=>{try{await api(`/draft-imports/${id}/analyze`,{...json('POST',{}),message:'正在重新提交…'});await openImport(id);}catch(e){toast(e.message);}};
    box.append(retry);
  }else if(data.status==='uploading'){
    const slots=data.slots||[];
    if(slots.length){
      const saved=slots.filter(s=>s.status==='uploaded').length,first=slots.find(s=>s.status!=='uploaded');
      setBatchProgress(saved,slots.length,0,first?.slotNo);
      box.append(el('p','',`已保存 ${saved}/${slots.length} 张。${first?`请从第 ${first.slotNo} 张继续；已保存照片会自动跳过。`:'照片已全部保存，可提交分篇。'}`));
      const resume=el('button','primary',first?'继续上传未保存照片':'提交分篇并逐篇润色');
      resume.onclick=()=>resumeBatch(id).catch(e=>toast(e.message));box.append(resume);
      $('batch-start').textContent=first?'继续未完成批次':'上传并自动分篇、润色';
    }else{
      box.append(el('p','','照片已暂存，尚未提交识别。'));
      if(data.pages.length){const submit=el('button','primary','开始识别并逐篇润色');submit.onclick=async()=>{try{await api(`/draft-imports/${id}/analyze`,{...json('POST',{}),message:'正在提交识别任务…'});await openImport(id);}catch(e){toast(e.message);}};box.append(submit);}
    }
  }else if(data.status==='queued'||data.status==='claimed'){
    const progress=data.job?.result?.version===1?data.job.result:null;
    const progressText=progress?`已完成 ${progress.completedChunks}/${progress.totalChunks} 个识别分段。`:'正在等待分段识别。';
    box.append(el('p','',`${progressText} 任务已在服务器排队或运行，可以离开本页，稍后回来查看；分篇完成后各篇会自动开始润色。`));
    importTimer=setTimeout(()=>openImport(id,{quiet:true,showGroups}).catch(()=>{importTimer=setTimeout(()=>openImport(id,{quiet:true,showGroups}),7000);}),5000);
  }else if(data.status==='done'){
    const failed=groups.filter(g=>['failed','needs_identity'].includes(g.processingStatus)),needIdentity=groups.filter(g=>g.isEssay&&g.processingStatus==='needs_identity'),ongoing=groups.filter(g=>['queued','processing'].includes(g.processingStatus));
    const legacy=groups.some(g=>g.isEssay&&!g.completion);
    box.append(el('p','batch-hint',`识别出 ${groups.filter(g=>g.isEssay).length} 篇作文；${ongoing.length} 篇正在等待或进行润色，${failed.length} 篇需处理。请逐篇核对照片归属、页序、姓名、题目和原文。`));
    if(needIdentity.length){
      const warning=el('section','batch-identity'),form=el('form','batch-identity-form'),fields=[];warning.append(el('h4','',`${needIdentity.length} 篇作文需先核对学生身份`),el('p','',`请一次填完；每篇至少填写姓名或学号，同名学生请填写学号。`));
      for(const group of needIdentity){
        const row=el('div','batch-identity-row'),name=el('input'),number=el('input');row.dataset.draftId=group.draftId;
        name.placeholder=group.detectedStudentName?`照片识别：${group.detectedStudentName}`:'学生姓名';number.placeholder=group.detectedStudentNumber?`照片识别：${group.detectedStudentNumber}`:'学号';
        name.maxLength=40;number.maxLength=40;
        const nameLabel=el('label','','姓名'),numberLabel=el('label','','学号');nameLabel.append(name);numberLabel.append(number);
        row.append(el('p','batch-failure',`原照片 ${group.sourcePhotoNumbers.join('、')}：${group.failureReason}`));
        const gallery=el('div','batch-identity-photos');
        for(const [index,pageId] of group.pageIds.entries()){
          const view=el('button','batch-identity-photo'),img=el('img');view.type='button';view.disabled=true;view.title='正在加载原图';view.setAttribute('aria-label',`查看${group.title}的原照片 ${group.sourcePhotoNumbers[index]||index+1}`);img.alt=`原照片 ${group.sourcePhotoNumbers[index]||index+1}`;img.loading='lazy';
          view.disabled=false;
          view.onclick=()=>{if(img.src){$('large-photo').src=img.src;$('large-photo').alt=img.alt;if(!$('photo-dialog').open)$('photo-dialog').showModal();}};
          importLoader.add(img,pageId,()=>{view.title='点击查看原图';});
          view.append(img,el('span','',`原照片 ${group.sourcePhotoNumbers[index]||index+1}`));gallery.append(view);
        }
        row.append(gallery,numberLabel,el('span','batch-identity-or','或'),nameLabel);form.append(row);fields.push({group,name,number});
      }
      const submit=el('button','primary','纠正学生信息');submit.type='submit';form.append(submit);
      form.onsubmit=async event=>{event.preventDefault();const missing=fields.find(({name,number})=>!name.value.trim()&&!number.value.trim());if(missing){missing.name.focus();toast('每篇草稿的姓名或学号至少填写一项');return;}submit.disabled=true;try{await api(`/draft-imports/${id}/identities`,{...json('POST',{items:fields.map(({group,name,number})=>({draftId:group.draftId,title:group.title,studentName:name.value.trim(),studentNumber:number.value.trim()}))}),message:'正在一次核对全部学生信息…'});await openImport(id,{quiet:true});await loadDraftSearch();toast('全部学生信息已按名册记录');}catch(error){toast(error.message);submit.disabled=false;}};
      warning.append(form);
      box.append(warning);
    }
    if(legacy)box.append(el('p','batch-failure','这是旧批次，尚未执行姓名与缺页检查；请重新导入原照片后再打包。'));
    const exportRow=el('div','batch-export');
    const download=el('button','primary','下载本批次作文润色结果 ZIP');
    download.disabled=legacy||!data.batch.class_name||ongoing.length>0;
    download.onclick=async()=>{try{const blob=await api(`/draft-imports/${id}/archive`,{message:'正在打包润色结果…'});saveBlob(blob,`${data.batch.class_name}-作文润色结果-${new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'})}.zip`);}catch(e){toast(e.message);}};
    const word=el('button','secondary','下载合辑 Word');word.disabled=download.disabled;
    word.onclick=async()=>{try{const blob=await api(`/draft-imports/${id}/document`,{message:'正在生成合辑 Word…'});saveBlob(blob,`${data.batch.class_name}-作文润色结果-${new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'})}.docx`);}catch(e){toast(e.message);}};
    exportRow.append(word,download,el('span','batch-hint',legacy?'旧批次需重新导入后再打包':ongoing.length?'作文仍在润色，完成后可打包下载。':'所有可用润色稿合并为一份 Word；失败原因也写入文档。无需先审定。'));
    box.append(exportRow);
    if(groups.length){
      const toggle=el('button','batch-list-toggle',`${showGroups?'收起':'查看'}作文列表（${groups.length} 组）`),list=el('div','batch-groups');list.hidden=!showGroups;
      toggle.setAttribute('aria-expanded',String(showGroups));toggle.onclick=()=>{list.hidden=!list.hidden;toggle.setAttribute('aria-expanded',String(!list.hidden));toggle.textContent=`${list.hidden?'查看':'收起'}作文列表（${groups.length} 组）`;};
      for(const group of groups){
        const card=el('div','batch-group');
        card.append(el('h4','',group.title||'未识别题目'),el('p','',`${group.studentName||'姓名待核对'}${group.studentNumber?' · 学号 '+group.studentNumber:''} · 原照片 ${(group.sourcePhotoNumbers||[]).join('、')||'—'} · ${group.isEssay?(group.processingStatus==='done'?'润色完成':group.processingStatus==='needs_identity'?'请核对学生信息':group.processingStatus==='failed'?'处理失败':'处理中'):'非作文材料'}`));
        if(group.failureReason||group.processingError)card.append(el('p','batch-failure',group.processingError||group.failureReason));
        if(group.draftId){const view=el('button','secondary','查看草稿详情');view.onclick=()=>openDraft(group.draftId).catch(error=>toast(error.message));card.append(view);}
        list.append(card);
      }
      box.append(toggle,list);
    }
    if(refreshSearch)await loadDraftSearch().catch(()=>{});
    if(ongoing.length)importTimer=setTimeout(()=>openImport(id,{quiet:true,showGroups}).catch(()=>{}),5000);
  }
}
async function fingerprintFile(file){const hash=await crypto.subtle.digest('SHA-1',await file.arrayBuffer());return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function prepareBatchFiles(files){const result=[],seen=new Set();for(let i=0;i<files.length;i++){$('busy-label').textContent=`正在核对照片 ${i+1}/${files.length}…`;const fingerprint=await fingerprintFile(files[i]);if(!seen.has(fingerprint)){seen.add(fingerprint);result.push({file:files[i],fingerprint});}}if(result.length<files.length)toast(`跳过 ${files.length-result.length} 张重复选择的照片`);return result;}
let uploadPaused=false;
const activeUploadXhrs=new Set();
function setBatchProgress(saved,total,currentPercent=0,slotNo){
  if(!total)return;
  const percent=Math.min(100,Math.round((saved+currentPercent/100)/total*100));
  const label=`已保存 ${saved}/${total} 张${slotNo?` · 第 ${slotNo} 张 ${currentPercent}%`:''}`;
  $('batch-upload-status').hidden=false;
  $('batch-upload-label').textContent=label;
  $('batch-upload-progress').value=percent;
  $('batch-progress').value=percent;
  if(saved>=total)$('pause-upload').disabled=true;
}
$('pause-upload').onclick=()=>{if($('pause-upload').disabled)return;uploadPaused=true;$('pause-upload').disabled=true;for(const xhr of activeUploadXhrs)xhr.abort();$('busy-label').textContent='正在暂停；已保存的照片会保留…';};
async function batchBusy(message,fn){
  $('pause-upload').hidden=false;
  $('pause-upload').disabled=true;
  try{return await busy(message,fn);}
  finally{$('pause-upload').disabled=true;$('pause-upload').hidden=true;$('batch-progress').hidden=true;}
}
async function uploadBatchPage(batchId,file,slotNo,fingerprint,currentSaved,total){const base=await feature.base();return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest(),form=new FormData();activeUploadXhrs.add(xhr);
  form.append('file',file);form.append('slotNo',String(slotNo));form.append('fingerprint',fingerprint);
  xhr.open('POST',`${base}/draft-imports/${batchId}/pages`);xhr.withCredentials=true;xhr.timeout=600000;
  const token=sessionStorage.getItem('wswy_role_token');if(token)xhr.setRequestHeader('Authorization','Bearer '+token);
  xhr.upload.onprogress=e=>{if(!e.lengthComputable)return;const pct=Math.min(100,Math.round(e.loaded/e.total*100));setBatchProgress(currentSaved(),total,pct,slotNo);$('busy-label').textContent=`正在上传第 ${slotNo} 张 · 本张 ${pct}% · 已保存 ${currentSaved()}/${total}`;};
  xhr.onload=()=>{activeUploadXhrs.delete(xhr);let data={};try{data=JSON.parse(xhr.responseText);}catch{}if(xhr.status>=200&&xhr.status<300)resolve(data);else{const error=new Error(data.error||`第 ${slotNo} 张上传失败（${xhr.status}）`);error.status=xhr.status;error.retryAfter=Number(xhr.getResponseHeader('Retry-After'))||0;reject(error);}};
  xhr.onerror=()=>{activeUploadXhrs.delete(xhr);reject(new Error(`第 ${slotNo} 张网络上传失败`));};
  xhr.ontimeout=()=>{activeUploadXhrs.delete(xhr);reject(new Error(`第 ${slotNo} 张上传超过 10 分钟`));};
  xhr.onabort=()=>{activeUploadXhrs.delete(xhr);reject(new Error('上传已暂停'));};
  if(globalThis.WswyFiles)globalThis.WswyFiles.send(xhr,`${base}/draft-imports/${batchId}/pages`,form,feature.headers());else xhr.send(form);
});}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function uploadBatchPageWithRetry(batchId,file,slot,currentSaved,total){
  for(let attempt=1;attempt<=3;attempt++){
    if(uploadPaused)throw new Error('上传已暂停，已保存的照片会保留');
    try{await uploadBatchPage(batchId,file,slot.slotNo,slot.fingerprint,currentSaved,total);return;}
    catch(error){
      const state=await api(`/draft-imports/${batchId}`,{quiet:true}).catch(()=>null);
      if(state?.slots?.find(x=>x.slotNo===slot.slotNo)?.status==='uploaded')return;
      if(uploadPaused||[413,422,409].includes(error.status)||attempt===3)throw error;
      $('busy-label').textContent=`第 ${slot.slotNo} 张暂时失败，${2**attempt} 秒后重试（${attempt}/3）…`;
      await delay(Math.max(2**attempt*1000,error.retryAfter*1000||0));
    }
  }
}
async function uploadPending(batchId,prepared){
  let state=await api(`/draft-imports/${batchId}`,{quiet:true}),slots=state.slots||[];
  if(!slots.length)throw new Error('该批次没有可恢复的照片清单');
  const byHash=new Map(prepared.map(x=>[x.fingerprint,x]));
  let saved=slots.filter(s=>s.status==='uploaded').length;
  setBatchProgress(saved,slots.length,0,slots.find(s=>s.status!=='uploaded')?.slotNo);
  $('batch-progress').hidden=false;
  uploadPaused=false;
  $('pause-upload').disabled=saved>=slots.length;
  const pending=slots.filter(slot=>slot.status!=='uploaded'&&byHash.has(slot.fingerprint));
  let next=0,firstError=null;
  try{
    await Promise.all(Array.from({length:Math.min(2,pending.length)},async()=>{
      while(!firstError&&!uploadPaused&&next<pending.length){
        const slot=pending[next++],source=byHash.get(slot.fingerprint);
        try{
          if(source.file.size>25*1024*1024)throw new Error(`第 ${slot.slotNo} 张原图超过 25 MB`);
          $('pause-upload').disabled=false;
          await uploadBatchPageWithRetry(batchId,source.file,slot,()=>saved,slots.length);
          saved++;setBatchProgress(saved,slots.length);
        }catch(error){firstError??=error;}
      }
    }));
    if(firstError)throw firstError;
    if(uploadPaused)throw new Error('上传已暂停，已保存的照片会保留');
  }finally{$('pause-upload').disabled=true;activeUploadXhrs.clear();}
  $('busy-label').textContent='照片已保存，正在核对并提交分篇任务…';
  state=await api(`/draft-imports/${batchId}`,{quiet:true});slots=state.slots||[];
  const first=slots.find(s=>s.status!=='uploaded');
  setBatchProgress(slots.length-slots.filter(s=>s.status!=='uploaded').length,slots.length,0,first?.slotNo);
  if(first)throw new Error(`已保存 ${slots.length-slots.filter(s=>s.status!=='uploaded').length}/${slots.length} 张；请重新选择第 ${first.slotNo} 张及其他缺失照片后继续`);
  if(state.status==='uploading')await api(`/draft-imports/${batchId}/analyze`,{...json('POST',{}),quiet:true});
  $('batch-files').value='';$('busy-label').textContent='正在读取分篇任务状态…';await openImport(batchId,{quiet:true});toast('照片已全部保存，分段识别后将逐篇润色');
}
async function resumeBatch(batchId,knownState=null,{insideBusy=false}={}){
  const run=async()=>{
    try{
      const files=[...$('batch-files').files],state=knownState||await api(`/draft-imports/${batchId}`,{quiet:true});
      if(!files.length&&state.slots?.some(s=>s.status!=='uploaded'))return toast('请重新选择未保存照片；也可选择原来的全部照片，已保存的会自动跳过');
      const prepared=files.length?await prepareBatchFiles(files):[];
      await uploadPending(batchId,prepared);
    }
    catch(e){await openImport(batchId,{quiet:true}).catch(()=>{});toast(e.message);}
  };
  return insideBusy?run():batchBusy('正在核对已保存照片…',run);
}
$('batch-start').onclick=async()=>{
  const files=[...$('batch-files').files],resumeId=localStorage.getItem(pendingBatchKey())||activeImport;
  if(!resumeId&&!files.length)return toast('请先选择作文照片');
  if(files.length>100)return toast('每批最多 100 张照片');
  if(!resumeId){const selected=selectedBatchClass();if(!selected.id||!selected.name||!selected.grade)return toast('请先选择负责班级');}
  await batchBusy('正在核对照片…',async()=>{
    let batch;
    try{
      if(resumeId){
        const existing=await api(`/draft-imports/${resumeId}`,{quiet:true});
        if(existing?.status==='uploading'&&existing.slots?.length)return resumeBatch(resumeId,existing,{insideBusy:true});
      }
      if(!files.length)return toast('请先选择作文照片');
      const classInfo=selectedBatchClass();
      if(!classInfo.id||!classInfo.name||!classInfo.grade)return toast('请先选择负责班级');
      const prepared=await prepareBatchFiles(files);
      if(!prepared.length)return toast('没有可上传的照片');
      $('busy-label').textContent='正在建立导入批次…';
      batch=await api('/draft-imports',{...json('POST',{className:classInfo.name,gradeLevel:classInfo.grade,compositionTitle:$('batch-title').value,assignmentPrompt:$('batch-prompt').value,photos:prepared.map(p=>({fingerprint:p.fingerprint}))}),quiet:true});
      activeImport=batch.id;
      localStorage.setItem(pendingBatchKey(),batch.id);
      await uploadPending(batch.id,prepared);
    }catch(e){
      toast(e.message);
      if(batch)await openImport(batch.id,{quiet:true}).catch(()=>{});
    }
  });
};
feature.ready.then(showApp).catch(error=>feature.showError(error));
