(()=>{
  const $=id=>document.getElementById(id),root='/grading-api/api/v1';
  const english=document.body.dataset.homeworkSubject==='english';
  const subject=english?'english':'chinese';
  const workLabel=english?'英语作业':'限时作业';
  const state={classId:null,files:[],sourceFiles:[],uploading:false,traceId:null,
    referenceFiles:[],blankPaperFile:null,batch:null,detailGroupId:null,
    roster:[],openGroups:new Set(),photoPages:new Map(),poll:null,modalUrl:null,modalImage:null,
    modalPhotoWidth:0,modalPhotoHeight:0,modalSourceUrl:null,
    modalRotation:0,modalRequest:0,modalZoom:null,modalGallery:[],markTarget:null,searchPage:1,searchPageSize:10,
    searchTotal:0,selectedBatches:new Set(),templateJob:null,templatePoll:null,templateDownloaded:false};
  const token=()=>sessionStorage.getItem('wswy_role_token');
  const requestHeaders=()=>({...token()?{Authorization:'Bearer '+token()}: {},'X-Homework-Subject':subject});
  const node=(tag,text='',className='')=>{const e=document.createElement(tag);e.textContent=text;e.className=className;return e;};
  const notice=text=>{const e=$('timed-toast');e.textContent=text;e.classList.add('show');setTimeout(()=>e.classList.remove('show'),3500);};
  const busy=(title,detail='')=>{$('timed-overlay-title').textContent=title;$('timed-overlay-text').textContent=detail;$('timed-overlay').hidden=false;};
  const idle=()=>$('timed-overlay').hidden=true;
  const reportError=e=>notice(e.message||String(e));
  async function api(path,method='GET',body){
    const headers=requestHeaders();
    if(body!==undefined)headers['Content-Type']='application/json';
    const r=await fetch(root+path,{method,credentials:'same-origin',headers,body:body===undefined?undefined:JSON.stringify(body)});
    const data=await r.json().catch(()=>({}));
    if(!r.ok)throw Object.assign(new Error(data.error||'请求失败'),{status:r.status,unstructured:r.status===400&&!data.error});
    return data;
  }
  const base=()=>'/classes/'+state.classId+'/timed-homework';
  async function performanceEvent(stage,phase,details={}){
    if(!state.traceId||!state.classId)return;
    try{const response=await fetch(root+base()+'/performance-events',{
      method:'POST',credentials:'same-origin',keepalive:true,
      headers:{...requestHeaders(),'Content-Type':'application/json'},
      body:JSON.stringify({id:crypto.randomUUID(),traceId:state.traceId,stage,phase,...details})});
      if(!response.ok)throw new Error('HTTP '+response.status);}
    catch(error){console.warn('限时作业性能事件未保存',stage,error.message);}
  }
  async function performanceSpan(stage,details,run){
    const clientAt=new Date().toISOString(),started=performance.now();
    const opening=performanceEvent(stage,'start',{
      ...(typeof details==='function'?{}:details),clientAt});
    try{const result=await run();await opening;await performanceEvent(stage,'end',{
      ...(typeof details==='function'?details(result):details),status:'ok',clientAt,
      clientFinishedAt:new Date().toISOString(),
      durationMs:Math.round(performance.now()-started)});return result;}
    catch(error){await opening;await performanceEvent(stage,'end',{
      ...(typeof details==='function'?{}:details),status:'failed',errorCode:'other',clientAt,
      clientFinishedAt:new Date().toISOString(),durationMs:Math.round(performance.now()-started)});
      throw error;}
  }
  const templateStorage=classId=>'wswy_timed_blank_template_'+classId;
  async function downloadTemplate(){
    const job=state.templateJob;
    if(!job)return;
    const response=await fetch(root+'/classes/'+job.classId+'/timed-homework/blank-template/'+job.id+'/file',{
      credentials:'same-origin',headers:requestHeaders()});
    if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'下载失败');}
    const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=job.fileName.replace(/\.(pdf|docx?)$/i,'')+'-已添加姓名学号.pdf';
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  async function pollTemplate(){
    const job=state.templateJob;
    if(!job)return;
    try{
      const data=await api('/classes/'+job.classId+'/timed-homework/blank-template/'+job.id);
      if(state.templateJob?.id!==job.id||state.classId!==job.classId)return;
      if(data.status==='queued'||data.status==='processing'){
        $('timed-template-status').textContent=data.status==='queued'?'正在等待 Agent 检查…':'Agent 正在检查第一页…';
        state.templatePoll=setTimeout(pollTemplate,2500);return;
      }
      $('timed-template-submit').disabled=false;
      if(data.status==='done'&&data.decision==='add'){
        $('timed-template-status').textContent='已添加姓名学号填写区域，请下载使用';
        $('timed-template-download').hidden=false;
        if(!state.templateDownloaded){state.templateDownloaded=true;await downloadTemplate();}
      }else if(data.status==='done'&&data.decision==='existing'){
        $('timed-template-status').textContent='已检测到学号填涂区或姓名学号填写区，无需处理。';
        $('timed-template-download').hidden=true;
      }else{
        $('timed-template-status').textContent=data.status==='needs_review'
          ?'无法确认安全的填写位置，请人工检查。'+(data.reason||'')
          :'处理失败：'+(data.error||'请稍后重试');
        $('timed-template-download').hidden=true;
      }
    }catch(error){
      if(state.templateJob?.id!==job.id)return;
      $('timed-template-status').textContent='暂时无法读取处理结果：'+error.message;
      state.templatePoll=setTimeout(pollTemplate,5000);
    }
  }
  async function submitTemplate(){
    const file=$('timed-template-file').files?.[0];
    if(!file||!/^.+\.(pdf|docx?)$/i.test(file.name)){notice('请选择 PDF 或 Word 文件');return;}
    if(!file.size||file.size>30*1024*1024){notice('文件须在 30 MiB 以内');return;}
    const classId=state.classId,form=new FormData();form.append('file',file,file.name);
    $('timed-template-submit').disabled=true;$('timed-template-download').hidden=true;
    $('timed-template-status').textContent='正在上传试卷…';
    try{
      const response=await (globalThis.WswyFiles?.request||fetch)(root+base()+'/blank-template',{method:'POST',credentials:'same-origin',
        headers:requestHeaders(),body:form});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||'上传失败');
      if(state.templatePoll)clearTimeout(state.templatePoll);
      state.templateJob={id:data.id,classId,fileName:file.name};state.templateDownloaded=false;
      sessionStorage.setItem(templateStorage(classId),JSON.stringify(state.templateJob));
      await pollTemplate();
    }catch(error){$('timed-template-submit').disabled=false;$('timed-template-status').textContent='处理失败：'+error.message;}
  }
  function restoreTemplate(){
    if(state.templatePoll)clearTimeout(state.templatePoll);
    state.templatePoll=null;state.templateJob=null;state.templateDownloaded=false;
    $('timed-template-submit').disabled=false;$('timed-template-download').hidden=true;
    $('timed-template-status').textContent='';
    const saved=sessionStorage.getItem(templateStorage(state.classId));
    if(saved){try{state.templateJob=JSON.parse(saved);$('template-panel').open=true;state.templateDownloaded=true;$('timed-template-submit').disabled=true;pollTemplate();}catch{sessionStorage.removeItem(templateStorage(state.classId));}}
  }
  const formatDate=value=>new Date(value).toLocaleString('zh-CN');
  const status=(value,source)=>english&&value==='ready'?'待核对':value==='reviewed'?(source==='system'?'已审定（系统）':'已审定（教师）'):
    ({uploading:'上传中',queued:'等待识别',processing:'识别中',ready:'批改结果已生成，待教师核对',failed:'处理失败'})[value]||value;
  const correctness=item=>!item||item.awardedScore==null||item.maxScore==null?'未评分':
    /^(无法辨认|未填写)[。.!！]?$/.test(String(item.studentAnswer||'').trim())&&item.awardedScore===0?'错误':
    item.maxScore===0?'不计分':item.isComposition?'作文评分':item.awardedScore===item.maxScore?'正确':item.awardedScore===0?'错误':'部分正确';
  const storage=()=> 'wswy_timed_batch_'+subject+'_'+state.classId;
  const sameManifest=(left,right)=>Array.isArray(left)&&Array.isArray(right)&&left.length===right.length&&
    left.every((file,index)=>['fileName','size','sha256','groupNo','sequenceNo'].every(key=>file[key]===right[index]?.[key]));
  const sha=async file=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join('');
  const pdfStorage=sourceHash=>'wswy_timed_whole_v1_'+subject+'_'+state.classId+'_'+sourceHash;
  const MiB=1024*1024;
  const pdfRetryable=e=>e.status===0||[408,429,500,502,503,504].includes(e.status)||
    (e.status===400&&e.unstructured)||e instanceof TypeError&&e.status==null;
  const pdfWait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function pdfRetry(run,notify){
    for(let attempt=0;;attempt++){
      try{return await run(attempt);}
      catch(e){
        if(!pdfRetryable(e))throw e;
        if(attempt>=6)throw new Error('上传连接未恢复，已保留成功分块。请用同一浏览器重选原件续传。');
        const delay=Math.max(Math.min(30,2**attempt),e.retryAfter||0);
        notify('连接异常（'+(e.status?'HTTP '+e.status:'网络中断')+'），'+delay+' 秒后重试 '+(attempt+1)+'/6');
        await pdfWait(delay*1000);
      }
    }
  }
  function sendPdfChunk(path,form,progress){
    return new Promise((resolve,reject)=>{
      const xhr=new XMLHttpRequest();
      xhr.open('POST',root+path);
      for(const [name,value] of Object.entries(requestHeaders()))xhr.setRequestHeader(name,value);
      xhr.timeout=600000;
      xhr.upload.onprogress=e=>{if(e.lengthComputable&&e.total>0)progress(e.loaded/e.total);};
      xhr.onerror=()=>reject(Object.assign(new Error('上传连接中断'),{status:0}));
      xhr.ontimeout=()=>reject(Object.assign(new Error('上传超时'),{status:408}));
      xhr.onabort=()=>reject(new Error('上传已取消'));
      xhr.onload=()=>{
        let data;
        try{data=JSON.parse(xhr.responseText);}catch{}
        if(xhr.status===200&&Number.isInteger(data?.index))return resolve(data.index);
        reject(Object.assign(new Error(data?.error||'未收到有效分块回执'),{
          status:xhr.status,unstructured:data==null,retryAfter:Number(xhr.getResponseHeader('Retry-After'))||0}));
      };
      if(globalThis.WswyFiles)globalThis.WswyFiles.send(xhr,root+path,form,requestHeaders());else xhr.send(form);
    });
  }
  function pdfMeter(total,show){
    // Measure recent wire progress separately from bytes acknowledged by the server.
    let transmitted=0,last=0;
    const samples=[[performance.now(),0]];
    return (saved,loaded=0,note='')=>{
      const now=performance.now();
      transmitted+=Math.max(0,loaded-last);last=loaded;
      samples.push([now,transmitted]);
      while(samples.length>2&&samples[1][0]<=now-8000)samples.shift();
      const elapsed=now-samples[0][0],remaining=Math.max(0,total-saved-loaded);
      const rate=elapsed>=300?(transmitted-samples[0][1])*1000/elapsed:0;
      const speed=rate>=MiB?(rate/MiB).toFixed(2)+' MiB/s':rate?(rate/1024).toFixed(1)+' KiB/s':'估算中';
      const seconds=rate?Math.ceil(remaining/rate):0;
      const eta=!remaining?(saved===total?'0 秒':'等待确认'):!rate?'估算中':
        (seconds>=60?Math.floor(seconds/60)+' 分 ':'')+seconds%60+' 秒';
      const percent=saved===total?100:Math.min(99.9,Math.floor(1000*(saved+loaded)/total)/10);
      show(percent+'% · 速度 '+speed+' · 预计剩余 '+eta+(note?' · '+note:''));
    };
  }
  async function prepareTimedPdf(file,sourceHash,onProgress,onFailure=()=>{}){
    const key=pdfStorage(sourceHash),route=base()+'/derived-pdf-conversions';
    let id=localStorage.getItem(key),job=null;
    const status=note=>onProgress(0,0,0,'upload',note);
    const lookup=async()=>{
      const info=await api(route+'/'+id);
      if(info.id!==id||info.sourceSha256!==sourceHash)throw new Error('PDF 上传会话与原件不一致');
      return info;
    };
    if(id){
      try{job=await pdfRetry(lookup,status);}
      catch(e){
        if(e.status!==404)throw e;
        localStorage.removeItem(key);id=null;
      }
    }
    if(!id){
      status('0% · 正在准备上传');
      const created=await api(route,'POST',{fileName:file.name,size:file.size,sha256:sourceHash,
        chunkBytes:MiB});
      id=created.id;localStorage.setItem(key,id);
      job=await pdfRetry(lookup,status);
    }
    if(job.status==='uploading'){
      const chunkBytes=job.chunkBytes??8*MiB,count=Math.ceil(file.size/chunkBytes);
      const done=new Set(),size=i=>Math.min(chunkBytes,file.size-i*chunkBytes);
      let saved=0;
      const accept=i=>{
        if(!Number.isInteger(i)||i<0||i>=count)throw new Error('无效的 PDF 分块回执');
        if(!done.has(i)){done.add(i);saved+=size(i);}
      };
      const sync=info=>{
        if(![MiB,8*MiB].includes(chunkBytes)||(info.chunkBytes??8*MiB)!==chunkBytes||
          info.chunkCount!==count)throw new Error('PDF 分块数量与源文件不一致');
        for(const i of info.receivedChunks||[])accept(i);
      };
      sync(job);
      let index=0;
      const meter=pdfMeter(file.size,detail=>onProgress(Math.min(index+1,count),count,done.size,'upload',detail));
      for(;index<count;index++){
        if(done.has(index))continue;
        meter(saved);
        const piece=file.slice(index*chunkBytes,index*chunkBytes+size(index));
        const form=new FormData();form.append('sha256',await sha(piece));
        form.append('file',piece,'chunk.bin');
        await pdfRetry(async attempt=>{
          if(attempt){
            sync(await lookup());
            if(done.has(index))return;
          }
          let receipt,loaded=0;
          const refresh=()=>meter(saved,loaded);
          const tick=setInterval(refresh,1000);
          try{
            receipt=await sendPdfChunk(route+'/'+id+'/chunks/'+index,form,ratio=>{
              loaded=Math.min(piece.size,Math.floor(piece.size*ratio));refresh();
            });
          }catch(e){
            const code=e.status===0?'network':e.status===408?'timeout':e.status===429?'rate_limit':
              [401,403].includes(e.status)?'auth':e.status===422?'input_changed':'other';
            onFailure({taskKey:'pdf_chunk_'+(e.status??'aborted'),attemptNo:attempt+1,
              itemCount:index+1,byteCount:loaded,errorCode:code});
            throw e;
          }finally{clearInterval(tick);}
          if(receipt!==index)throw new Error('服务器返回的 PDF 分块编号不一致');
          accept(index);
        },note=>meter(saved,0,note));
        meter(saved);
      }
      meter(saved,0,'正在校验原件');
      await pdfRetry(async attempt=>{
        if(attempt&&(await lookup()).status!=='uploading')return;
        await api(route+'/'+id+'/complete','POST',{});
      },status);
    }
    for(;;){
      job=await pdfRetry(lookup,status);
      if(job.status==='done')return {...job,jobId:id,files:job.pages,
        splitPages:new Set(job.pages.filter(page=>page.regionIndex>1).map(page=>page.sourcePage)).size};
      if(job.status==='failed'){
        localStorage.removeItem(key);
        throw new Error(job.error||'PDF 服务端转换失败');
      }
      onProgress(job.progress||0,job.sourcePages||0,job.outputPages||0,'server');
      await pdfWait(2500);
    }
  }
  async function privateImage(url,preview){
    if(!url.startsWith(root+base()+'/photos/'))throw new Error('原图地址无效，请刷新页面后重试');
    const response=await (globalThis.WswyFiles?.request||fetch)(preview?url+'?preview='+preview:url,{credentials:'same-origin',headers:requestHeaders()});
    if(!response.ok){
      const detail=await response.json().catch(()=>({}));
      throw new Error(detail.error||({401:'请重新登录后读取原图',403:'没有读取该班原图的权限',404:'原图不存在或已删除'}[response.status]||'原图读取失败（HTTP '+response.status+'）'));
    }
    if(!response.headers.get('content-type')?.startsWith('image/'))throw new Error('原图接口返回了非图片内容，请联系管理员');
    const bounds=JSON.parse(response.headers.get('X-Timed-Sheet-Rect')||'null');
    return {url:URL.createObjectURL(await response.blob()),bounds,
      photoWidth:Number(response.headers.get('X-Timed-Photo-Width')),
      photoHeight:Number(response.headers.get('X-Timed-Photo-Height'))};
  }
  function clearPrivateImages(){
    if($('timed-image-dialog').open)$('timed-image-dialog').close();
  }
  const loadInk=()=>import('./answer-ink.js');
  const displayBasis=value=>state.ink?.visibleBasis?state.ink.visibleBasis(value):value;
  function inkGallery(group,report){
    const scores=group.questionScores.map(item=>{
      const saved=report.questionScores?.find(r=>r.sequenceNo===item.sequenceNo&&r.questionIndex===item.questionIndex);
      if(saved?.essayOmitted===true&&saved.awardedScore===0)return null;
      return {page:item.sequenceNo,sourcePage:item.sequenceNo,question_index:item.questionIndex,question_number:item.questionNumber,score_basis:displayBasis(item.basis),
        student_answer:item.studentAnswer,slot_rule:saved?.slotRule,reference_answer:item.referenceAnswer,awarded_score:item.awardedScore,max_score:item.maxScore,
        manualPlacement:saved?.manualPlacement,answer_anchor:item.answerAnchor,answer_region:saved?.answerRegion,open_response:saved?.openResponse,
        is_composition:item.isComposition,needs_review:item.needsReview};
    }).filter(Boolean);
    return group.photos.map(item=>({url:item.imageUrl,label:'第 '+item.sequenceNo+' 张错题旁批',
      page:item.sequenceNo,group,photoId:item.id,scores,findings:report.teacherFindings,
      zones:report.templateAlignment?.pages?.[item.sequenceNo-1]?.answerZones,
      regions:item.viewRegions||null,orientation:report.templateAlignment?.pages?.[item.sequenceNo-1]?.orientationDegrees}));
  }
  function questionLocations(group,gallery){
    const byKey=new Map();
    const placed=gallery[0]?.scores.map(r=>state.ink.placeRow(r,group.analysis.viewerPlacements))||[];
    for(const sheet of gallery){
      const rects=state.ink.answerRects(state.ink.viewRects(sheet.regions),sheet.zones);
      const rows=state.ink.sourceRows(placed.filter(r=>r.page===sheet.page),rects,sheet.zones);
      for(const row of rows){
        const anchor=state.ink.answerAnchors(row)[0];
        const col=rects.length===1?0:state.ink.ownerColumn(rects,anchor);
        byKey.set(row.sourcePage+'-'+row.question_index,{page:sheet.page,col});
      }
    }
    for(const row of (group.editedResult||group.analysis)?.questionScores||[]){
      if(!row.essayOmitted)continue;
      const sheet=gallery.find(item=>item.page===row.sequenceNo);
      if(sheet)byKey.set(row.sequenceNo+'-'+row.questionIndex,{page:sheet.page,col:sheetPages(sheet)-1});
    }
    return byKey;
  }
  const sameQuestion=(a,b)=>a?.groupId===b.groupId&&a.sequenceNo===b.sequenceNo&&a.questionIndex===b.questionIndex&&!!a.locationOnly===!!b.locationOnly;
  function orderTasks(session,items){
    const key=t=>state.ink?.timedQuestionKey?.(t.questionNumber)||t.questionNumber;
    const ranks=session.ranks??=new Map();
    const grouped=session.order==='question';
    for(const t of items)if(!ranks.has(key(t)))ranks.set(key(t),ranks.size);
    return [...items].sort((a,b)=>(grouped?ranks.get(key(a))-ranks.get(key(b)):0)||
      a.groupNo-b.groupNo||a.sequenceNo-b.sequenceNo||a.questionIndex-b.questionIndex||
      Number(!!a.locationOnly)-Number(!!b.locationOnly));
  }
  function setupMultiReview(){
    const picker=$('timed-manual-order'),panel=$('timed-multi-dialog'),list=$('timed-multi-list');
    const submit=$('timed-multi-submit'),cancel=$('timed-multi-cancel'),status=$('timed-multi-status');
    picker.onchange=()=>{
      const s=state.manual;
      if(!s||s.loading||s.saving){picker.value=s?.order||'student';return;}
      s.order=picker.value;s.pending=orderTasks(s,s.pending);
    };
    cancel.onclick=()=>panel.close();
    panel.oncancel=e=>{if(state.manual?.saving)e.preventDefault();};
    panel.onclose=()=>{list.replaceChildren();submit.onclick=null;};
    function open(bulk){
      const s=state.manual;
      if(!s||s.loading||s.saving)return;
      const tasks=bulk?s.pending.filter(t=>t.canConfirmOmission&&!t.individualOnly).slice(0,500):s.nearby;
      if(!tasks.length)return;
      $('timed-multi-title').textContent=bulk?'确认未交作文（'+tasks.length+' 份可核对）':'第 '+s.group.groupNo+' 份 · 第 '+s.pageNo+' 页';
      $('timed-multi-note').textContent=bulk?'仅勾选已核实未交作文且整卷无正文区的作业。提交后作文计 0 分，免旁批和定位。':
        english?'只提交勾选的题目，其余继续待核。':'勾选已核对的题目，确认或修改建议分。未选题目继续待核。';
      list.replaceChildren();status.textContent='';
      const entries=[];
      function update(){
        const count=entries.filter(e=>e.box.checked).length;
        submit.disabled=!count;submit.textContent='提交所选（'+count+'）';
      }
      for(const t of tasks){
        const item=node('section'),label=node('label'),box=node('input');
        box.type='checkbox';box.onchange=update;
        label.append(box,english?t.questionNumber:'第 '+t.groupNo+' 份「'+t.questionNumber+'」');
        item.append(label);list.append(item);
        if(bulk){entries.push({box,t});continue;}
        const r=s.group.questionScores.find(r=>r.sequenceNo===t.sequenceNo&&r.questionIndex===t.questionIndex);
        const full=(s.group.editedResult||s.group.analysis).questionScores.find(x=>x.sequenceNo===t.sequenceNo&&x.questionIndex===t.questionIndex);
        if(english){
          const lines=[full?.prompt,'作答　'+(r?.studentAnswer||'未识别'),
            r?.referenceAnswer&&'参考　'+r.referenceAnswer,displayBasis(r?.basis),t.reason];
          for(const line of new Set(lines.filter(Boolean)))item.append(node('p',line));
        }else item.append(node('p',full?.prompt||''),node('p','作答　'+(r?.studentAnswer||'未识别')),
          node('p','参考　'+(r?.referenceAnswer||'暂无')),node('p',displayBasis(r?.basis||t.reason)),node('p',t.reason));
        const score=node('input'),note=node('input'),points=node('label','审定得分　');
        score.type='number';score.min='0';score.max=t.maxScore;score.step='.01';score.value=r?.awardedScore??'';
        note.placeholder='审定说明（选填）';note.maxLength=1900;note.setAttribute('aria-label',t.questionNumber+'审定说明');
        points.append(score,' / '+t.maxScore+' 分');item.append(points,note);
        entries.push({box,t,score,note});
      }
      const all=$('timed-multi-all');
      all.hidden=!bulk;
      if(bulk)all.textContent='全选或取消全选（'+tasks.length+' 份）';
      all.onclick=()=>{const checked=entries.some(e=>!e.box.checked);for(const e of entries)e.box.checked=checked;update();};
      update();panel.showModal();panel.scrollTop=0;
      submit.onclick=async()=>{
        if(s.saving||state.manual!==s)return;
        const items=[];
        for(const {t,box,score,note} of entries){
          if(!box.checked)continue;
          if(!bulk&&(!score.value.trim()||!score.checkValidity())){
            status.textContent='请核对「'+t.questionNumber+'」的得分';score.focus();return;
          }
          const {groupId,sequenceNo,questionIndex,questionNumber,version}=t;
          items.push({groupId,sequenceNo,questionIndex,questionNumber,version,...(bulk?
            {score:0,essayOmitted:true,text:'0分，确认未提交作文，整卷无正文区域。'}:
            {score:score.valueAsNumber,text:note.value.trim()||score.value+'分，教师同页审定。'})});
        }
        if(!items.length)return;
        const controls=panel.querySelectorAll('button,input');
        s.saving=true;controls.forEach(el=>el.disabled=true);status.textContent='正在保存…';
        try{
          const fresh=await api(s.path+'/manual-review','POST',{action:bulk?'omissions':'sheet',items});
          if(s!==state.manual)return;
          if(fresh.problem){status.textContent=fresh.problem;return;}
          panel.close();s.group=null;
          if(state.batch?.id===s.batch.id)hideDetail();
          if(fresh.pending.length){
            try{
              const retained=fresh.pending.find(t=>sameQuestion(t,s.current));
              if(retained){
                s.pending=orderTasks(s,fresh.pending);s.total=fresh.total;
                await manualTarget(s,retained);
              }else await advanceManual(s,fresh);
            }
            catch{$('timed-image-dialog').close();notice('已保存，请重新打开人工审核继续');}
          }else{
            $('timed-image-dialog').close();notice('已处理本批审定结果，请核对总分与旁批');
            await refresh().catch(reportError);
          }
        }catch(e){status.textContent=e.message||'保存失败，请重试';}
        finally{s.saving=false;controls.forEach(el=>el.disabled=false);}
      };
    }
    $('timed-manual-sheet').onclick=()=>open(false);
    $('timed-manual-bulk').onclick=()=>open(true);
  }
  async function manualTarget(session,target){
    const request=session.request=(session.request||0)+1;
    let group=session.group;
    if(group?.id!==target.groupId){
      const detail=await api(session.path+'?groupId='+encodeURIComponent(target.groupId));
      if(session!==state.manual||request!==session.request)return;
      group=detail.groups.find(g=>g.id===target.groupId);
      if(!group)throw new Error('作业已变化，请重新打开人工审核');
      session.group=group;
    }
    const match=r=>r.sequenceNo===target.sequenceNo&&r.questionIndex===target.questionIndex;
    const original=(group.editedResult||group.analysis).questionScores.find(match);
    const gallery=inkGallery(group,group.editedResult||group.analysis);
    const locations=questionLocations(group,gallery);
    const loc=locations.get(target.sequenceNo+'-'+target.questionIndex);
    const sheet=gallery.find(item=>item.page===(loc?.page??target.sequenceNo));
    if(!sheet||!original)throw new Error('这道题缺少对应原图或识别记录，请在详情中核对');
    const offset=pageOffset(gallery,gallery.indexOf(sheet));
    const fallback=target.page-offset-1;
    const col=loc?.col>=0?loc.col:fallback>=0&&fallback<sheetPages(sheet)?fallback:-1;
    const pageNo=col>=0?offset+col+1:null;
    const whole=!!sheet.regions&&(col<0||/截断|边缘不全|边界不全/.test(original.basis||''));
    const label='第 '+group.groupNo+' 份 · '+(pageNo?'第 '+pageNo+' 页':'第 '+sheet.page+' 张')+'「'+target.questionNumber+'」';
    session.pageNo=pageNo;session.draftPoint=null;
    session.nearby=session.pending.filter(t=>{
      if(!pageNo||t.groupId!==target.groupId||t.sequenceNo!==target.sequenceNo||t.locationOnly||t.requiresPlacement||
        t.canConfirmOmission||!(t.maxScore>0))return false;
      const pos=locations.get(t.sequenceNo+'-'+t.questionIndex);
      return pos?.col>=0?pos.page===sheet.page&&pos.col===col:t.page===pageNo;
    });
    $('timed-manual-sheet').hidden=session.nearby.length<2;
    const omissions=session.pending.filter(t=>t.canConfirmOmission&&!t.individualOnly).length;
    $('timed-manual-bulk').hidden=!omissions;
    $('timed-manual-bulk').textContent='批量确认未交作文（'+omissions+'）';
    session.current=target;session.original=original;session.label=label;
    $('timed-manual-current').textContent=label+' · 余 '+session.pending.length+' / '+session.total+' 题'+(whole?' · 请核对整张':'');
    $('timed-manual-open').hidden=!!target.locationOnly;
    if(target.canConfirmOmission)$('timed-manual-current').textContent+=' · 审定时可确认未交作文，免定位';
    if(target.requiresPlacement)$('timed-manual-current').textContent+=' · 点击作答处，再审定并一起保存';
    if(target.locationOnly)$('timed-manual-current').textContent+=' · 点击作答区域保存定位，不改分';
    $('timed-manual-bar').hidden=false;
    $('timed-manual-next').disabled=session.pending.length<=1;
    return openImage(sheet.url,null,gallery,{column:Math.max(0,col),whole});
  }
  async function startManual(batchId){
    const path=base()+'/batches/'+batchId;
    busy('正在打开人工审核');
    try{
      const batch=await api(path+'?manualReview=queue');
      if(path!==base()+'/batches/'+batchId)return;
      if(!batch.ready)
        throw new Error('请等待批次全部处理完成');
      const progress=batch.manualReview;
      if(!progress)throw new Error('请刷新页面后重试');
      if(!progress.pending.length){
        if(progress.remainingGroups){
          busy('逐题审定已保存，正在继续汇总');
          const result=await api(path+'/manual-review','POST',{action:'process'});
          if(result.problem)throw new Error(result.problem);
          if(result.pending?.length)return startManual(batchId);
        }
        await refresh();
        notice(progress.total?'本批逐题审定已全部处理，请在详情中核对整份结果':'本批暂无待审定题目');
        return;
      }
      state.ink=await loadInk();
      if(path!==base()+'/batches/'+batchId)return;
      const session={...progress,batch,path,order:'student'};
      $('timed-manual-order').value=session.order;
      session.pending=orderTasks(session,session.pending);
      state.manual=session;
      await manualTarget(session,session.pending[0]);
    }finally{idle();}
  }
  function advanceManual(session,fresh=session){
    const old=session.pending;fresh.pending=orderTasks(session,fresh.pending);
    const i=old.findIndex(item=>sameQuestion(item,session.current));
    const ordered=old.slice(i+1).concat(old.slice(0,i));
    const next=ordered.map(item=>fresh.pending.find(t=>sameQuestion(t,item))).find(Boolean);
    session.pending=fresh.pending;session.total=fresh.total;
    return manualTarget(session,next||fresh.pending[0]);
  }
  function setupManual(){
    const dialog=$('timed-manual-dialog'),form=$('timed-manual-form'),text=$('timed-manual-text');
    const score=$('timed-manual-score'),status=$('timed-manual-status'),submit=$('timed-manual-submit');
    const cancel=$('timed-manual-cancel'),omission=$('timed-manual-omission');
    const use=$('timed-manual-use');
    if(use)use.onclick=()=>{
      const session=state.manual;
      if(!session||session.saving||use.hidden)return;
      const awarded=session.original.awardedScore;
      if(!Number.isFinite(awarded)||awarded<0||awarded>session.current.maxScore)return;
      if(!text.value.trim()||/^\d+(?:\.\d+)?分，核对后采用建议分。$/.test(text.value))
        text.value=awarded+'分，核对后采用建议分。';
      score.value=String(awarded);
      score.focus();
    };
    const absenceText='0分，确认未提交作文，整卷无正文区域。';
    if(omission)omission.onchange=()=>{
      if(omission.checked){
        if(!text.value.trim())text.value=absenceText;
        score.value='0';
      }else if(text.value===absenceText)text.value='';
    };
    $('timed-manual-next').onclick=async()=>{
      const session=state.manual;
      if(!session||session.saving||session.loading)return;
      session.loading=true;
      $('timed-manual-open').disabled=$('timed-manual-next').disabled=true;
      try{await advanceManual(session);}
      catch(error){reportError(error);}
      finally{
        session.loading=false;
        $('timed-manual-open').disabled=false;
        if(state.manual===session)$('timed-manual-next').disabled=session.pending.length<=1;
      }
    };
    $('timed-manual-open').onclick=()=>{
      const {current,original:r,label,pending}=state.manual;
      if(current.requiresPlacement&&!state.manual.draftPoint){notice('请先点击图片中的作答处，再审定得分');return;}
      form.reset();
      if(omission)omission.parentElement.hidden=!current.canConfirmOmission;
      if(use)use.hidden=!!current.canConfirmOmission||!Number.isFinite(r.awardedScore)||
        r.awardedScore<0||!(current.maxScore>0)||r.awardedScore>current.maxScore;
      $('timed-manual-title').textContent='审定 · '+label;
      const result=$('timed-manual-result');
      result.replaceChildren();
      for(const note of state.manual.batch.scaleNotices||[]){
        if(note.entries.some(entry=>state.ink.sameTimedQuestion(entry.number,current.questionNumber)))
          result.append(node('p',note.message,'timed-warning'));
      }
      for(const [name,value] of [['待核原因',current.reason],['题目',r.prompt],[english?'识别作答':'Agent 识别的作答',r.studentAnswer||'未识别'],
        [english?'建议分':'Agent 建议分',(r.awardedScore??'未评分')+' / '+(current.maxScore??'未定')+' 分'],
        ['参考答案',r.referenceAnswer],['评分依据',displayBasis(r.basis)]]){
        if(value&&!(english&&name==='评分依据'&&value===current.reason)){const p=node('p');p.append(node('strong',name+'　'),String(value));result.append(p);}
      }
      const check=(state.manual.group?.editedResult||state.manual.group?.analysis)?.columnReview?.checks?.find(c=>
        c.sequenceNo===current.sequenceNo&&c.questionIndex===current.questionIndex&&c.number===current.questionNumber);
      if(check?.observation&&check.originalAnswer!==check.observation.text){
        const first=String(check.originalAnswer||''),second=String(check.observation.text||'');
        let start=0,end=0;
        while(start<Math.min(first.length,second.length)&&first[start]===second[start])start++;
        while(end<Math.min(first.length,second.length)-start&&first.at(-1-end)===second.at(-1-end))end++;
        for(const [label,value] of [['初读',first],['跨栏补读',second]]){
          const line=node('p');line.append(node('strong',label+'　'),value.slice(0,start),
            node('mark',value.slice(start,value.length-end)||'〔空〕'),value.slice(value.length-end));
          result.append(line);
        }
      }
      result.scrollTop=0;
      score.max=String(current.maxScore||0);
      $('timed-manual-max').textContent='（满分 '+(current.maxScore??'未定')+' 分）';
      status.textContent=pending.length===1?(english?'最后一题，提交后自动汇总。':'这是最后一题，提交后自动汇总本批审核结果。'):'';
      if(current.requiresPlacement)status.textContent='作答位置已选，提交后与得分一起保存。';
      submit.disabled=!(current.maxScore>0);
      if(submit.disabled)status.textContent='本题缺少有效满分，请先在详情核对评分标准。';
      dialog.showModal();text.focus();
    };
    const leadingScore=()=>/^\s*(?:得分|得)?\s*(\d+(?:\.\d{1,2})?)\s*(?:分|$)/.exec(text.value)?.[1];
    text.oninput=()=>{const value=leadingScore();if(value!=null)score.value=value;};
    cancel.onclick=()=>dialog.close();
    dialog.oncancel=event=>{if(state.manual?.saving)event.preventDefault();};
    form.onsubmit=async event=>{
      event.preventDefault();
      const session=state.manual;
      if(!session||session.saving)return;
      if(!text.value.trim()){status.textContent='请填写审定结果';return;}
      if(leadingScore()!=null&&Number(leadingScore())!==Number(score.value)){
        status.textContent='开头的分数与审定得分不一致，请核对';return;
      }
      const {groupId,sequenceNo,questionIndex,questionNumber,version}=session.current;
      const body={groupId,sequenceNo,questionIndex,questionNumber,version,text:text.value.trim(),score:Number(score.value)};
      if(session.current.requiresPlacement)body.placement=session.draftPoint;
      if(session.current.canConfirmOmission&&omission?.checked){
        if(body.score!==0){status.textContent='确认未交作文时得分须为 0 分';return;}
        body.essayOmitted=true;
      }
      if(omission)omission.disabled=true;
      if(use)use.disabled=true;
      session.saving=submit.disabled=cancel.disabled=text.disabled=score.disabled=true;
      status.textContent=session.pending.length===1?'正在保存并汇总本批结果，请稍候…':'正在保存审定结果…';
      try{
        const fresh=await api(session.path+'/manual-review','POST',body);
        if(state.manual!==session)return;
        if(fresh.problem){
          status.textContent=fresh.problem+'。可再次提交以继续处理。';
          await refresh().catch(reportError);return;
        }
        dialog.close();session.group=null;
        if(state.batch?.id===session.batch.id)hideDetail();
        if(fresh.pending.length){
          try{await advanceManual(session,fresh);}
          catch{state.manual=null;$('timed-image-dialog').close();notice('审定已保存，下一题未加载，请重新打开人工审核');}
          return;
        }
        $('timed-image-dialog').close();
        if(state.batch?.id===session.batch.id)hideDetail();
        notice('已处理 '+fresh.total+' 道审定结果，请在详情中核对总分与旁批');
        await refresh().catch(reportError);
      }catch(error){status.textContent=error.message||'提交失败，请重试';}
      finally{
        if(omission)omission.disabled=false;
        if(use)use.disabled=false;
        session.saving=submit.disabled=cancel.disabled=text.disabled=score.disabled=false;
      }
    };
  }
  function paintFeedback(ctx,width,height,degrees){
    const {layoutInk,inkRed}=state.ink;
    const page=state.feedback;
    for(const {glyph,label} of layoutInk(state.ink.uprightRows(state.visibleScores,degrees),width,height,{deductionOnly:!!page.regions})){
      if(glyph){
        ctx.save();
        ctx.translate(glyph.x,glyph.y);ctx.scale(glyph.scale,glyph.scale);
        ctx.strokeStyle=inkRed;ctx.lineWidth=glyph.stroke;ctx.lineCap='round';ctx.lineJoin='round';
        ctx.stroke(new Path2D(glyph.path));ctx.restore();
      }
      if(label){
        ctx.font=label.font+'px sans-serif';ctx.fillStyle=inkRed;ctx.strokeStyle='white';ctx.lineWidth=1.5;
        ctx.strokeText(label.text,label.x,label.y);ctx.fillText(label.text,label.x,label.y);
      }
    }
    const total=page.page===1&&(state.whole||!page.regions||state.column===0)&&
      state.ink.coverTotal(Object.hasOwn(page.group,'workingScore')?page.group.workingScore:page.group.finalScore,width,height);
    if(total){
      ctx.save();ctx.font='bold '+total.font+'px sans-serif';ctx.textAlign='right';
      ctx.lineWidth=2;ctx.strokeStyle='white';ctx.fillStyle=inkRed;
      ctx.strokeText(total.text,total.x,total.y);ctx.fillText(total.text,total.x,total.y);ctx.restore();
    }
  }
  function clearInkControls(){
    state.notes?.remove();state.notes=null;state.crop=null;state.visibleScores=null;
    state.inkControls?.remove();state.inkControls=null;state.feedback=null;state.inkTarget=null;
    $('timed-image-large').classList.toggle('is-marking',false);
  }
  function showInkControls(page){
    const {scoreStatus,answerAnchors}=state.ink;
    clearInkControls();state.feedback=page;
    const bar=node('div','','timed-ink-bar'),picker=node('select'),details=node('details');
    state.inkControls=bar;picker.setAttribute('aria-label','选择要在本页定位的题目');
    const placements=page.group.analysis?.viewerPlacements;
    const all=page.scores.map(row=>state.ink.placeRow(row,placements));
    const here=all.filter(row=>row.page===page.page);
    const rects=page.regions&&state.ink.answerRects(state.ink.viewRects(page.regions),page.zones);
    const rows=rects?state.ink.sourceRows(here,rects,page.zones):here;
    state.visibleScores=rows;
    if(page.regions){
      state.column=Math.min(state.column,rects.length-1);
      state.crop=rects[state.column];
      const toggle=node('button',state.whole?'显示旁批':'隐藏旁批','secondary');
      toggle.type='button';toggle.id='timed-toggle-notes';
      toggle.onclick=()=>{
        state.whole=!state.whole;
        refreshView();$('timed-toggle-notes').focus({preventScroll:true});
      };
      bar.append(toggle);
      if(!state.whole&&rects.length>1)state.visibleScores=state.ink.columnRows(rows,rects,state.column);
    }
    if(!rects||state.whole||rects.length===1){
      const sheet=state.ink.sheetRows(rows,page.bounds,page.orientation??rects?.[0]?.rotation??0);
      state.crop=sheet.crop;state.visibleScores=sheet.rows;
    }
    const eligible=row=>row.page>0&&!!scoreStatus(row)&&!row.open_response;
    const divided=rects?.length>1&&!state.whole;
    const unit=divided?'本页':'本张';
    const missing=rows.filter(row=>eligible(row)&&!answerAnchors(row).length);
    // A missing anchor alone does not tell us which printed page owns a question.
    const panelHint=row=>page.zones?.[state.ink.timedQuestionKey(row.question_number)]?.[0]?.panel;
    const unassigned=divided?missing.filter(r=>panelHint(r)==null):[];
    const pending=divided?missing.filter(r=>panelHint(r)===state.column):missing;
    const first=pageOffset(state.modalGallery,state.modalGallery.indexOf(page))+1;
    const placeholder=pending.length?unit+' '+pending.length+' 题待定位 · ':'';
    picker.append(new Option(placeholder+'选择题目调整位置',''));
    const options=[];
    for(const [index,row] of all.entries()){
      if(!eligible(row))continue;
      const view=row.page===page.page?rows[here.indexOf(row)]:row;
      const a=answerAnchors(view)[0];
      const owner=rects&&a?state.ink.ownerColumn(rects,a):-1;
      const panel=owner>=0?owner:panelHint(view);
      const prefix=row.page!==page.page?'第 '+row.page+' 张':!divided?'本张':
        panel==null?'本张未分页':panel===state.column?'本页':'第 '+(first+panel)+' 页';
      const suffix=view.labelOnly?'（题签）':view.printedLocation?'（底稿答题区）':
        view.manualPlacement?'（手动）':!a&&row.page===page.page?'（待定位）':'';
      const rank=prefix===unit?0:row.page===page.page?1:2;
      options.push({rank,item:new Option(prefix+' · '+row.question_number+suffix,String(index))});
    }
    for(const option of options.sort((a,b)=>a.rank-b.rank))picker.append(option.item);
    const hint=node('span','','timed-tip'),reset=node('button','恢复自动定位','secondary');
    hint.setAttribute('role','status');reset.type='button';reset.hidden=true;
    state.inkHint=hint;
    picker.onchange=()=>{
      const target=state.inkTarget=page.scores[picker.value]||null;
      $('timed-image-large').classList.toggle('is-marking',!!target);
      hint.textContent=target?'点击作答处自动保存':'';
      reset.hidden=!target||!placements?.[state.ink.placementKey(target.page,target.question_index)];
    };
    const task=state.manual?.current;
    if((task?.locationOnly||task?.requiresPlacement)&&page.group.id===task.groupId){
      const index=page.scores.findIndex(r=>r.page===task.sequenceNo&&r.question_index===task.questionIndex);
      if(index>=0){
        picker.value=String(index);picker.onchange();
        if(task.requiresPlacement)hint.textContent=state.manual.draftPoint?'位置已选，审定后一起保存':'请点选作答位置';
      }
    }
    reset.onclick=()=>savePlacement(null);
    details.append(node('summary','本张完整旁批（'+rows.length+' 题）'));
    const findings=page.findings;
    if(findings?.compositionSequenceNo===page.page&&findings.compositionGradeLabel)
      details.append(node('p','作文等第：'+findings.compositionGradeLabel));
    for(const row of rows){
      const unplaced=eligible(row)&&!answerAnchors(row).length;
      details.append(node('p',row.question_number+' · '+(row.awarded_score??'—')+' / '+(row.max_score??'—')+' 分'+
        (row.needs_review?' · 待核对':'')+(unplaced?' · 待定位':'')+
        (row.reference_answer&&!row.open_response?'　参考答案：'+row.reference_answer:'')+
        (row.score_basis?'　评分依据：'+row.score_basis:'')));
    }
    bar.append(picker,reset,hint);
    const viewport=$('timed-image-viewport');
    if(!page.regions)bar.append(details);
    else if(!state.whole){
      const notes=node('aside','','timed-column-notes');
      notes.setAttribute('aria-label','本页旁批');notes.tabIndex=0;
      const visible=state.visibleScores.filter(r=>!r.secondary);
      const selected=r=>state.manual&&sameQuestion(state.manual.current,{groupId:page.group.id,sequenceNo:r.sourcePage,questionIndex:r.question_index});
      const corrections=visible.filter(r=>scoreStatus(r)!=='correct'||r.needs_review||selected(r));
      if(state.manual)corrections.sort((a,b)=>Number(selected(b))-Number(selected(a)));
      notes.append(node('h3','本页旁批'));
      if(visible.some(r=>r.is_composition)&&page.findings?.compositionSequenceNo===page.page&&page.findings?.compositionGradeLabel)
        notes.append(node('p','作文等第：'+page.findings.compositionGradeLabel));
      const appendNote=(row,parent=notes)=>{
        const article=node('article');
        if(selected(row))
          article.className='timed-current-note';
        article.append(node('strong',row.question_number+' · '+(row.awarded_score??'—')+' / '+
          (row.max_score??'—')+' 分'+(row.needs_review?' · 待核对':'')));
        if(row.reference_answer&&!row.open_response)article.append(node('p','参考答案：'+row.reference_answer));
        if(row.score_basis)article.append(node('p','评分依据：'+row.score_basis));
        parent.append(article);
      };
      for(const row of corrections)appendNote(row);
      if(!corrections.length)notes.append(node('p','本页暂无错题旁批','timed-tip'));
      for(const [listRows,title] of [[pending,unit+'待定位'],[unassigned,'本张尚未确定页码']]){
        if(!listRows.length)continue;
        const list=node('details');
        list.append(node('summary',title+'（'+listRows.length+' 题）'));
        for(const row of listRows)appendNote(row,list);
        notes.append(list);
      }
      if(!page.group.analysis?.englishVersion&&page.page===1&&state.column===0){
        const pane=node('div'),analysis=node('div','','timed-note-analysis');
        const data=page.group.paperAnalysis;
        analysis.textContent=(data?.partial?'不含待核题\n':'')+(data?.text||'暂无试卷分析');
        notes.querySelector('h3').remove();
        pane.append(...notes.childNodes);
        const tabs=node('div','','timed-note-tabs'),first=node('button','本页旁批','secondary'),second=node('button','试卷分析','secondary');
        const select=show=>{
          first.setAttribute('aria-pressed',String(!show));second.setAttribute('aria-pressed',String(show));
          pane.hidden=show;analysis.hidden=!show;notes.scrollTop=0;
        };
        first.type=second.type='button';first.onclick=()=>select(false);second.onclick=()=>select(true);
        tabs.append(first,second);notes.append(tabs,pane,analysis);select(false);
      }
      state.notes=notes;viewport.parentElement.after(notes);
    }
    $('timed-placement-tools').append(bar);
  }
  async function savePlacement(point){
    const page=state.feedback,target=state.inkTarget;
    if(!page||!target||state.savingPlacement)return;
    const group=page.group,key=state.ink.placementKey(target.page,target.question_index);
    const placements=group.analysis.viewerPlacements??={};
    const revision=placements[key]?.revision??null;
    const bar=state.inkControls;
    const session=state.manual;
    if(point&&session?.current?.requiresPlacement&&session.current.groupId===group.id&&
      session.current.sequenceNo===target.page&&session.current.questionIndex===target.question_index){
      session.draftPoint={photoId:page.photoId,revision,...point,panel:page.regions&&!state.whole?state.column:null};
      state.inkHint.textContent='位置已选，再次点击可调整。点击审定一起保存';
      $('timed-manual-open').focus();
      return;
    }
    state.savingPlacement=true;
    state.inkHint.textContent='正在保存定位…';
    bar.querySelectorAll('button,select').forEach(el=>el.disabled=true);
    try{
      const data=await api(base()+'/groups/'+group.id+'/placement','PATCH',{
        sequenceNo:target.page,questionIndex:target.question_index,questionNumber:target.question_number,
        photoId:page.photoId,revision,reset:!point,...point,
        panel:page.regions&&!state.whole?state.column:null});
      if(!data.ok)throw new Error('未收到保存确认');
      if(data.editVersion===group.editVersion+1)group.editVersion=data.editVersion;
      if(data.placement)placements[key]=data.placement;else delete placements[key];
      if(point&&state.manual?.current?.locationOnly&&state.manual.current.groupId===group.id&&
        state.manual.current.sequenceNo===target.page&&state.manual.current.questionIndex===target.question_index){
        const session=state.manual;
        const fresh=await api(session.path+'?manualReview=queue');
        if(state.manual!==session)return;
        session.batch=fresh;session.group=null;
        if(fresh.manualReview.pending.length)await advanceManual(session,fresh.manualReview);
        else{
          $('timed-image-dialog').close();
          if(fresh.manualReview.remainingGroups)await startManual(fresh.id);
          else{notice('作答位置已保存');await refresh();}
        }
        return;
      }
      if(state.arrangeQuestions?.group===group)state.arrangeQuestions.run();
      if(state.feedback?.group===group&&state.modalImage){
        showInkControls(state.feedback);drawModalImage();
        state.inkHint.textContent=target.question_number+(point?' 定位已保存':' 已恢复自动定位');
      }
    }catch(error){
      if(state.feedback?.group===group)state.inkHint.textContent='定位未保存，'+error.message;
      else reportError(error);
    }finally{
      state.savingPlacement=false;
      bar.querySelectorAll('button,select').forEach(el=>el.disabled=false);
    }
  }
  function refreshView(){
    state.modalZoom=null;state.modalRotation=0;
    showInkControls(state.feedback);
    $('timed-image-viewport').scrollTo(0,0);
    updateModalNavigation();drawModalImage();
  }
  function sizeModalImage(){
    const canvas=$('timed-image-large'),viewport=$('timed-image-viewport');
    const ready=!!state.modalImage,auto=state.modalZoom===null;
    $('timed-image-fit').disabled=!ready||auto;
    $('timed-image-zoom-in').disabled=!ready;
    $('timed-image-zoom-out').disabled=!ready;
    if(!ready||!viewport.clientWidth||!viewport.clientHeight){
      $('timed-image-zoom-label').textContent='—';
      canvas.style.width=canvas.style.height='1px';
      return;
    }
    // Zoom is relative to viewport width. Auto mode also respects available height
    // after rotation, the toolbar and the notes panel have been laid out.
    const width=viewport.clientWidth,height=viewport.clientHeight;
    const fit=Math.min(width/canvas.width,height/canvas.height);
    const scale=auto?fit:state.modalZoom*width/canvas.width;
    const zoom=scale*canvas.width/width;
    canvas.style.width=Math.max(1,Math.floor(canvas.width*scale))+'px';
    canvas.style.height=Math.max(1,Math.floor(canvas.height*scale))+'px';
    $('timed-image-zoom-label').textContent=Math.round(zoom*100)+'%';
    $('timed-image-zoom-in').disabled=zoom>=4;
    $('timed-image-zoom-out').disabled=zoom<=Math.min(.25,fit*canvas.width/width/2);
    if(auto)viewport.scrollTo(0,0);
  }
  function zoomModalImage(factor){
    if(!state.modalImage)return;
    const canvas=$('timed-image-large'),viewport=$('timed-image-viewport');
    if(!viewport.clientWidth||!viewport.clientHeight)return;
    const fit=Math.min(1,viewport.clientHeight*canvas.width/(viewport.clientWidth*canvas.height));
    state.modalZoom=Math.max(Math.min(.25,fit/2),Math.min(4,(state.modalZoom??fit)*factor));
    sizeModalImage();
  }
  const sheetPages=sheet=>sheet?.regions?.length||sheet?.pageCount||1;
  const pageOffset=(gallery,index)=>gallery.slice(0,index).reduce((n,p)=>n+sheetPages(p),0);
  function updateModalNavigation(){
    const gallery=state.modalGallery,index=gallery.findIndex(item=>item.url===state.modalSourceUrl);
    const split=!!gallery[index]?.regions&&!state.whole;
    const before=pageOffset(gallery,index),count=sheetPages(gallery[index]);
    const current=split?before+state.column+1:index+1;
    const total=split?pageOffset(gallery,gallery.length):gallery.length;
    const unit=$('timed-jump-unit');
    const single=english&&total<=1;
    $('timed-image-jumper').hidden=index<0||single;
    unit.disabled=!split&&!(state.manual&&gallery[index]?.regions);
    unit.value=split?'page':'sheet';
    $('timed-jump-number').setCustomValidity?.('');
    $('timed-jump-number').max=String(total);
    $('timed-jump-number').value=String(current);
    for(const side of ['prev','next']){
      const toolbar=$('timed-image-'+side),edge=$('timed-edge-'+side),back=side==='prev';
      const label=(back?'上一':'下一')+(split?'页':'张');
      if(english){
        toolbar.textContent=back?'‹':'›';
        toolbar.ariaLabel=toolbar.title=label;
        toolbar.parentElement.hidden=index<0||single;
      }else toolbar.textContent=label;
      edge.ariaLabel=label;
      edge.title=label+(back?'（← 或 ↑）':'（→ 或 ↓）');
      edge.hidden=index<0||single;
      toolbar.disabled=edge.disabled=index<0||(back?current<=1:current>=total);
    }
    $('timed-image-page').textContent=index<0||single?'':english?
      current+' / '+total+(split?' 页':' 张')+(split&&count>1?' · 第 '+(index+1)+' 张':''):split?
      '第 '+current+'／'+total+' 页 · 第 '+(index+1)+' 张':
      '第 '+current+'／'+total+' 张 · 含 '+count+' 页（第 '+(before+1)+(count>1?'–'+(before+count):'')+' 页）';
  }
  function jumpModalImage(){
    if(state.markTarget||!state.modalImage)return;
    const gallery=state.modalGallery,input=$('timed-jump-number'),byPage=$('timed-jump-unit').value==='page';
    const n=Number(input.value),total=byPage?pageOffset(gallery,gallery.length):gallery.length;
    if(!Number.isInteger(n)||n<1||n>total){
      input.setCustomValidity('请输入 1 至 '+total+' 的'+(byPage?'页码':'张号'));
      input.reportValidity();return;
    }
    input.setCustomValidity('');
    let index=n-1,column=0;
    if(byPage){
      index=0;column=n-1;
      while(column>=sheetPages(gallery[index])){column-=sheetPages(gallery[index]);index++;}
    }
    const target=gallery[index];
    if(byPage&&state.manual&&target.regions)state.whole=false;
    if(target.url===state.modalSourceUrl){
      if(state.feedback?.regions&&!state.whole){state.column=column;refreshView();}
      else updateModalNavigation();
      return;
    }
    return openImage(target.url,null,gallery,{whole:state.whole,column});
  }
  function moveModalPage(step){
    if(state.markTarget)return;
    const index=state.modalGallery.findIndex(item=>item.url===state.modalSourceUrl),next=index+step;
    const target=state.modalGallery[next];
    const sheet=state.modalGallery[index];
    if(!sheet)return;
    if(sheet.regions&&!state.whole){
      const column=state.column+step;
      if(column>=0&&column<sheetPages(sheet)){
        state.column=column;
        // A second key press can arrive while the next sheet is still decoding.
        if(state.modalImage&&state.feedback)refreshView();
        else updateModalNavigation();
        return;
      }
    }
    if(target)openImage(target.url,null,state.modalGallery,{
      whole:state.whole,column:target.regions&&!state.whole&&step<0?sheetPages(target)-1:0});
  }
  function handleImageKey(event){
    if((state.manual&&($('timed-manual-dialog').open||$('timed-multi-dialog')?.open))||!$('timed-image-dialog').open||state.markTarget||event.defaultPrevented||event.isComposing||
      event.altKey||event.metaKey||event.ctrlKey||event.shiftKey||event.target.isContentEditable||
      event.target.closest?.('input,textarea,select,[role="textbox"],[role="combobox"]'))return;
    const step=event.key==='ArrowLeft'||event.key==='ArrowUp'?-1:
      event.key==='ArrowRight'||event.key==='ArrowDown'?1:0;
    if(!step)return;
    event.preventDefault();
    if(!$('timed-image-'+(step<0?'prev':'next')).disabled)moveModalPage(step);
  }
  const originalImagePoint=(x,y,degrees)=>degrees===90?{x:y,y:1-x}:
    degrees===180?{x:1-x,y:1-y}:degrees===270?{x:1-y,y:x}:{x,y};
  function drawModalImage(){
    const image=state.modalImage;
    if(!image)return;
    const marked=/\/marked(?:\?|$)/.test(state.modalSourceUrl),width=image.naturalWidth,height=image.naturalHeight;
    const crop=state.crop,sx=crop?Math.round(crop.x*width):0,sy=crop?Math.round(crop.y*height):0;
    const photoWidth=marked?state.modalPhotoWidth:crop?Math.round((crop.x+crop.w)*width)-sx:width;
    const photoHeight=marked?state.modalPhotoHeight:crop?Math.round((crop.y+crop.h)*height)-sy:height;
    if(!Number.isInteger(photoWidth)||!Number.isInteger(photoHeight)||photoWidth<=0||photoHeight<=0||
      photoWidth>width||photoHeight>height)throw new Error('批改图缺少照片区域尺寸，请刷新页面');
    const degrees=(state.modalRotation+(crop?.rotation||0))%360,turn=degrees===90||degrees===270;
    const rotatedWidth=turn?photoHeight:photoWidth,rotatedHeight=turn?photoWidth:photoHeight;
    const outputWidth=rotatedWidth+(marked?width-photoWidth:0),outputHeight=Math.max(rotatedHeight,marked?height:0);
    const scale=Math.min(1,3600/outputWidth,3600/outputHeight,Math.sqrt(12000000/(outputWidth*outputHeight)));
    const canvas=$('timed-image-large');
    canvas.width=Math.max(1,Math.round(outputWidth*scale));
    canvas.height=Math.max(1,Math.round(outputHeight*scale));
    const ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('浏览器无法绘制照片');
    ctx.setTransform(scale,0,0,scale,0,0);
    ctx.fillStyle='#fff';ctx.fillRect(0,0,outputWidth,outputHeight);
    ctx.save();
    if(degrees===90){ctx.translate(photoHeight,0);ctx.rotate(Math.PI/2);}
    else if(degrees===180){ctx.translate(photoWidth,photoHeight);ctx.rotate(Math.PI);}
    else if(degrees===270){ctx.translate(0,photoWidth);ctx.rotate(3*Math.PI/2);}
    ctx.drawImage(image,sx,sy,photoWidth,photoHeight,0,0,photoWidth,photoHeight);
    ctx.restore();
    // Rotate positions with the photo, then draw upright glyphs and labels.
    if(state.feedback)paintFeedback(ctx,rotatedWidth,rotatedHeight,degrees);
    if(marked&&width>photoWidth)
      ctx.drawImage(image,photoWidth,0,width-photoWidth,height,rotatedWidth,0,width-photoWidth,height);
    $('timed-image-direction').textContent='';
    sizeModalImage();
  }
  function showImageRotation(degrees){
    if(!state.modalSourceUrl)return;
    state.modalRotation=degrees;
    if(!state.modalImage)return;
    try{drawModalImage();}catch(error){reportError(error);}
  }
  function hideDetail(){
    state.detailRequest=null;
    state.batch=null;state.arrangeQuestions=null;state.detailGroupId=null;state.openGroups.clear();state.photoPages.clear();
    clearPrivateImages();$('timed-detail').hidden=true;$('timed-detail-body').replaceChildren();
  }
  async function openImage(url,markTarget=null,gallery=[],view={}){
    state.whole=!!view.whole;state.column=view.column||0;
    const request=++state.modalRequest;
    try{
      if(state.feedback)clearInkControls();
      if(state.modalUrl)URL.revokeObjectURL(state.modalUrl);
      state.modalUrl=null;state.modalGallery=markTarget?[]:gallery;state.modalZoom=null;
      state.modalSourceUrl=url;state.markTarget=markTarget;state.modalRotation=0;
      state.modalImage=null;state.modalPhotoWidth=0;state.modalPhotoHeight=0;
      const canvas=$('timed-image-large');canvas.width=1;canvas.height=1;
      $('timed-image-hint').hidden=!markTarget;
      $('timed-image-large').classList.toggle('is-marking',!!markTarget);
      $('timed-image-direction').textContent='正在读取照片…';
      if(!$('timed-image-dialog').open)$('timed-image-dialog').showModal();
      updateModalNavigation();sizeModalImage();
      $('timed-image-viewport').scrollTo(0,0);
      const page=gallery.find(item=>item.url===url);
      if(page?.scores){
        state.ink=await loadInk();
        if(request!==state.modalRequest)return;
      }
      const result=await privateImage(url,page?.scores?'bounds':page?'sheet':null);
      if(request!==state.modalRequest||url!==state.modalSourceUrl){URL.revokeObjectURL(result.url);return;}
      const image=new Image();image.src=result.url;
      try{await image.decode();}catch(error){URL.revokeObjectURL(result.url);throw error;}
      if(request!==state.modalRequest||url!==state.modalSourceUrl){URL.revokeObjectURL(result.url);return;}
      state.modalUrl=result.url;state.modalImage=image;
      if(page?.scores){page.bounds=result.bounds;showInkControls(page);updateModalNavigation();}
      state.modalPhotoWidth=result.photoWidth;state.modalPhotoHeight=result.photoHeight;
      drawModalImage();
    }catch(error){if(request===state.modalRequest){reportError(error);$('timed-image-direction').textContent='照片读取失败';}}
  }
  function preview(){
    if(state.uploading)return;
    const files=Array.from($('timed-files').files||[]),problems=[];
    state.files=[];state.sourceFiles=[];state.traceId=null;state.submittedBatchId=null;

    if(files.length>2000)problems.push('作业照片与 PDF 页面合计不得超过 2000 张');
    state.referenceFiles=Array.from($('timed-references').files||[]);
    const imageReferences=state.referenceFiles.filter(file=>/\.(jpe?g|png|webp)$/i.test(file.name));
    if(imageReferences.length===state.referenceFiles.length)
      state.referenceFiles.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));
    state.blankPaperFile=$('timed-blank-paper')?.files?.[0]||null;
    if(state.blankPaperFile&&!/\.pdf$/i.test(state.blankPaperFile.name))problems.push('空白作业底稿仅支持 PDF');
    else if(state.blankPaperFile&&(state.blankPaperFile.size<50||state.blankPaperFile.size>20*1024*1024))
      problems.push('空白作业底稿须为 50 字节至 20 MiB');

    if(imageReferences.length&&imageReferences.length!==state.referenceFiles.length)
      problems.push('图片评分标准与 PDF／DOCX 不能混合选择');
    if(imageReferences.length===state.referenceFiles.length&&state.referenceFiles.length>40)
      problems.push('评分标准图片最多选择 40 张');
    if(!imageReferences.length&&state.referenceFiles.length>3)
      problems.push('评分标准文档最多选择 3 份');
    if(imageReferences.reduce((sum,file)=>sum+file.size,0)>60*1024*1024)
      problems.push('评分标准图片合计不能超过 60 MiB');
    for(const file of state.referenceFiles){
      if(!/\.(pdf|docx|jpe?g|png|webp)$/i.test(file.name))
        problems.push(file.name+'：评分标准仅支持 PDF、DOCX、JPG、PNG、WebP');
      if(file.size<50||file.size>10*1024*1024)
        problems.push(file.name+'：评分标准须为 50 B 至 10 MiB');
    }
    for(const file of files){
      if(/\.pdf$/i.test(file.name)){
        if(file.size<50||file.size>150*1024*1024)problems.push(file.name+'：作业 PDF 须为 50 B 至 150 MiB');
      }else if(!/\.(jpe?g|png|webp)$/i.test(file.name))problems.push(file.name+'：仅支持 JPG、PNG、WebP 或 PDF');
      else if(!file.size||file.size>26214400)problems.push(file.name+'：照片须为 1 至 25 MiB');
    }
    if(english){
      for(const [id,list] of [['work-name',files],['key-name',state.referenceFiles]]){
        const output=$(id);
        output.emptyText??=output.textContent;
        output.textContent=list.length>1?list.length+' 个文件':list[0]?.name||output.emptyText;
        output.title=list.map(f=>f.name).join('\n');
      }
    }
    $('timed-upload').disabled=!!problems.length||!files.length||!state.referenceFiles.length||(!english&&!state.blankPaperFile);
    $('timed-precheck').hidden=!problems.length;
    $('timed-precheck').textContent=problems.join('\n');
    if($('timed-upload').disabled){
      const missing=[!files.length&&'作业',!state.referenceFiles.length&&'评分标准',!state.blankPaperFile&&'底稿'].filter(Boolean);
      $('timed-progress').textContent=english||problems.length||missing.length===3?'':'还需选择'+missing.join('、');
      return;
    }
    state.sourceFiles=files;
    $('timed-progress').textContent=!english&&imageReferences.length>1?
      '评分标准 '+imageReferences.length+' 张图片，按文件名排序':'';
  }
  function uploadProgress(title,detail=''){
    const text=detail?title+' · '+detail:title;
    $('timed-progress').textContent=text+'。提交完成前请保持本页打开，可继续查询作业。';
  }
  async function prepareSources(){
    const prepared=[],files=state.sourceFiles;
    let convertedBytes=0;
    for(const [sourceIndex,file] of files.entries()){
      if(!/\.pdf$/i.test(file.name)){
        prepared.push({file});continue;
      }
      const label='作业 PDF '+(sourceIndex+1)+'/'+files.length;
      uploadProgress('正在校验原件',label);
      const sourceHash=await sha(file);
      const pdf=await performanceSpan('pdf_conversion',
        result=>({fileIndex:sourceIndex+1,byteCount:file.size,itemCount:result.sourcePages}),
        ()=>prepareTimedPdf(file,sourceHash,(page,total,ready,phase,detail)=>{
          if(phase==='upload')uploadProgress('正在上传原件',label+(total?' · 第 '+page+'/'+total+' 块':'')+(detail?' · '+detail:''));
          else uploadProgress('服务器正在转换',label+' · '+page+'/'+(total||'?')+' 页，已生成 '+ready+' 张');
        },event=>performanceEvent('pdf_conversion','instant',{
          ...event,fileIndex:sourceIndex+1,status:'incomplete'})));
      if(!pdf.files.length)throw new Error('PDF 未生成作业照片，请检查原件');
      if(prepared.length+pdf.files.length>2000)throw new Error('作业照片与 PDF 页面合计不得超过 2000 张');
      for(const rendered of pdf.files){
        convertedBytes+=rendered.size;
        if(convertedBytes>256*1024*1024)throw new Error('PDF 转换后照片合计超过 256 MiB，请分批上传');
        prepared.push({pdfJobId:pdf.jobId,pdfSourceIndex:sourceIndex,page:rendered});
      }
    }
    if(prepared.length>2000)throw new Error('作业照片与 PDF 页面合计不得超过 2000 张');
    const verified=files.length===1&&prepared.every(item=>Number.isInteger(item.page?.verifiedGroupNo)&&
      Number.isInteger(item.page?.verifiedSequenceNo));
    state.files=prepared.map((item,index)=>({...item,
      groupNo:verified?item.page.verifiedGroupNo:1,
      sequenceNo:verified?item.page.verifiedSequenceNo:index+1}));
  }
  function uploadPhoto(batchId,item,index,total){
    const form=new FormData();form.append('sequenceNo',String(item.sequenceNo));form.append('file',item.file,item.file.name);
    return new Promise((resolve,reject)=>{
      const xhr=new XMLHttpRequest();xhr.open('POST',root+base()+'/batches/'+batchId+'/photos');xhr.withCredentials=true;
      if(token())xhr.setRequestHeader('Authorization','Bearer '+token());
      xhr.setRequestHeader('X-Homework-Subject',subject);
      xhr.timeout=600000;
      xhr.upload.onprogress=e=>{if(e.lengthComputable)uploadProgress('第 '+index+'/'+total+' 张 · '+Math.round(e.loaded/e.total*100)+'%');};
      xhr.onload=()=>{let data={};try{data=JSON.parse(xhr.responseText);}catch{}
        xhr.status>=200&&xhr.status<300?resolve(data):reject(Object.assign(
          new Error(data.error||'上传失败'),{status:xhr.status,
            retryAfter:Number(xhr.getResponseHeader('Retry-After'))||0}));};
      xhr.onerror=()=>reject(Object.assign(new Error('网络中断；已成功上传的照片可续传'),{status:0}));
      xhr.ontimeout=()=>reject(Object.assign(new Error('上传超时；已成功上传的照片可续传'),{status:408}));
      if(globalThis.WswyFiles)globalThis.WswyFiles.send(xhr,root+base()+'/batches/'+batchId+'/photos',form,requestHeaders());else xhr.send(form);
    });
  }
  async function uploadPhotoWithRetry(batchId,item,index,total){
    for(let attempt=1;attempt<=4;attempt++){
      try{return await uploadPhoto(batchId,item,index,total);}
      catch(error){
        if(attempt===4||![0,408,429,500,502,503,504].includes(error.status))throw error;
        await new Promise(resolve=>setTimeout(resolve,Math.max(error.retryAfter*1000,1000*attempt)));
      }
    }
  }
  async function uploadPhotos(batch,manifest,complete){
    let next=0,firstError=null;
    const workers=Array.from({length:Math.min(2,state.files.length)},async()=>{
      while(!firstError&&next<state.files.length){
        const index=next++,item=state.files[index],key=item.groupNo+':'+item.sequenceNo;
        if(complete.has(key)||!item.file)continue;
        try{
          await performanceSpan('file_upload',{batchId:batch.id,fileIndex:index+1,
            byteCount:item.file.size,inputSha256:manifest[index].sha256},()=>
            uploadPhotoWithRetry(batch.id,item,index+1,state.files.length));
          complete.add(key);
          $('timed-progress').textContent='已保存 '+complete.size+'/'+state.files.length+' 张';
        }catch(error){firstError??=error;}
      }
    });
    await Promise.all(workers);
    if(firstError)throw firstError;
  }
  async function attachPdfPhotos(batch,complete){
    for(let index=0;index<state.files.length;){
      const item=state.files[index];
      if(!item.pdfJobId){index++;continue;}
      const first=index;
      while(index<state.files.length&&state.files[index].pdfJobId===item.pdfJobId&&
        state.files[index].pdfSourceIndex===item.pdfSourceIndex)index++;
      await api(base()+'/derived-pdf-conversions/'+item.pdfJobId+'/attach','POST',{
        batchId:batch.id,firstSequenceNo:item.sequenceNo});
      for(const page of state.files.slice(first,index))
        complete.add(page.groupNo+':'+page.sequenceNo);
      $('timed-progress').textContent='已保存 '+complete.size+'/'+state.files.length+' 张';
    }
  }
  async function uploadReference(batchId,file,index,total,essay=false){
    const form=new FormData();form.append('file',file,file.name);
    if(essay)form.append('composition','1');
    const response=await (globalThis.WswyFiles?.request||fetch)(root+base()+'/batches/'+batchId+'/references',{
      method:'POST',credentials:'same-origin',headers:requestHeaders(),body:form});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'评分标准上传失败');
    $('timed-progress').textContent='评分标准已保存 '+index+'/'+total+' 份';
    return data;
  }
  function calibrate(batch,paper){
    const dlg=$('cal-dialog'),canvas=$('cal-paper'),ctx=canvas.getContext('2d'),input=$('cal-number');
    const picker=$('cal-sheet'),note=$('cal-note'),done=$('cal-done'),back=$('cal-back');
    let image,start,ticket=0,cursor,result=null;
    const boxes=[];
    picker.replaceChildren(...Array.from({length:paper.pageCount},(_,i)=>new Option(i+1,i+1)));
    return new Promise((resolve,reject)=>{
      const sheet=()=>Number(picker.value);
      function draw(){
        const {width:w,height:h}=canvas;
        const here=boxes.filter(b=>b.sheet===sheet());
        done.disabled=!image||!boxes.length||!!start;
        back.disabled=!start&&!here.length;
        if(!image)return;
        ctx.drawImage(image,0,0,w,h);ctx.font='bold 24px sans-serif';ctx.lineWidth=3;
        for(const b of here){
          ctx.strokeStyle='#006080';ctx.fillStyle='#0085a51e';
          ctx.fillRect(b.x*w,b.y*h,b.w*w,b.h*h);ctx.strokeRect(b.x*w,b.y*h,b.w*w,b.h*h);
          ctx.fillStyle='#005571';ctx.fillText(b.number,b.x*w,Math.max(25,b.y*h-3));
        }
        for(const p of [cursor,start].filter(Boolean)){
          ctx.strokeStyle=p===start?'#c43412':'#047196';ctx.beginPath();
          ctx.moveTo(p.x*w-13,p.y*h);ctx.lineTo(p.x*w+13,p.y*h);
          ctx.moveTo(p.x*w,p.y*h-13);ctx.lineTo(p.x*w,p.y*h+13);ctx.stroke();
        }
        note.textContent='第 '+sheet()+' 张已有 '+here.length+' 框，共 '+boxes.length+' 框。'+
          (start?'请点选「'+start.number+'」的对角。':'可继续标下一处，或应用并批改。');
      }
      async function load(){
        const id=++ticket;start=cursor=image=null;canvas.hidden=true;draw();note.textContent='正在读取底稿…';
        try{
          const r=await fetch(root+base()+'/batches/'+batch.id+'/blank-preview/'+sheet(),{credentials:'same-origin',headers:requestHeaders()});
          if(!r.ok)throw Error('底稿暂不可用，请切换张号重试或跳过校准。');
          const img=await createImageBitmap(await r.blob());
          if(ticket!==id){img.close();return;}
          canvas.width=img.width;canvas.height=img.height;image=img;canvas.hidden=false;draw();
          canvas.parentElement.scrollTop=0;
        }catch(e){if(id===ticket)note.textContent=e.message;}
      }
      function point({x,y}){
        if(!image)return;
        if(!start){
          const number=input.value.normalize('NFKC').trim();
          if(!/^[一二三四五六七八九十百0-9（）().、\s\-]{1,32}$/u.test(number)||!/[一二三四五六七八九十百0-9]/.test(number)){
            input.focus();note.textContent='请先输入完整题号，例如 四（一）-2。';return;
          }
          start={x,y,number};draw();return;
        }
        const b={sheet:sheet(),number:start.number,x:Math.min(x,start.x),y:Math.min(y,start.y),w:Math.abs(x-start.x),h:Math.abs(y-start.y)};
        if(b.w*b.h<.00004||b.w*b.h>.08||b.h>.55||b.w>.96){
          note.textContent='范围过大或过小，请重新点选对角或撤销。';return;
        }
        if(boxes.length>=500||boxes.filter(a=>a.sheet===b.sheet&&a.number===b.number).length>=64||
          boxes.some(a=>a.sheet===b.sheet&&Math.max(0,Math.min(b.x+b.w,a.x+a.w)-Math.max(b.x,a.x))*
          Math.max(0,Math.min(b.y+b.h,a.y+a.h)-Math.max(b.y,a.y))>.45*Math.min(b.w*b.h,a.w*a.h))){
          note.textContent='请勿重复框选。每题最多 64 框，整卷最多 500 框。';return;
        }
        boxes.push(b);start=null;draw();
      }
      canvas.onclick=e=>{const r=canvas.getBoundingClientRect();cursor=null;point({x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height});};
      canvas.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Enter',' '].includes(e.key))return;
        e.preventDefault();e.stopPropagation();cursor??={x:.5,y:.5};
        if(e.key==='Enter'||e.key===' ')return point(cursor);
        const delta=(e.shiftKey?.001:.01)*(e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:1);
        const axis=/Left|Right/.test(e.key)?'x':'y';
        cursor[axis]=Math.max(0,Math.min(1,cursor[axis]+delta));draw();
      };
      picker.onchange=()=>{image?.close();load();};
      back.onclick=()=>{if(start)start=null;else{const i=boxes.findLastIndex(b=>b.sheet===sheet());if(i>=0)boxes.splice(i,1);}draw();};
      done.onclick=()=>{result={sha256:paper.sha256,boxes};dlg.close();};
      $('cal-skip').onclick=()=>{result=false;dlg.close();};
      dlg.onclose=()=>{
        ticket++;image?.close();canvas.width=1;input.value='';
        picker.onchange=canvas.onclick=canvas.onkeydown=done.onclick=back.onclick=$('cal-skip').onclick=dlg.onclose=null;
        if(result===null)reject(Error('已暂停提交，文件已上传。再次点击上传可继续。'));else resolve(result);
      };
      dlg.showModal();load();
    });
  }
  async function uploadBlankPaper(batchId,file){
    const form=new FormData();form.append('file',file,file.name);
    const response=await (globalThis.WswyFiles?.request||fetch)(root+base()+'/batches/'+batchId+'/blank-paper',{
      method:'POST',credentials:'same-origin',headers:requestHeaders(),body:form});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'空白作业底稿上传失败');
    return data;
  }
  async function upload(){
    if(state.uploading||!state.classId||!state.sourceFiles.length||!state.referenceFiles.length||
      (!english&&!state.blankPaperFile))return;
    state.uploading=true;
    const initialSearch=state.searchTicket;
    const essayInput=$('timed-essay-reference'),essay=essayInput?.files?.[0];
    const controls=['timed-files','timed-references','timed-blank-paper','timed-class'].map($).filter(Boolean);
    const calibrator=$('timed-calibrate');
    if(calibrator)controls.push(calibrator);
    const declaration=$('timed-essay-submission');
    const essaySubmission=declaration?.value||'auto';
    if(declaration)controls.push(declaration);
    if(essayInput)controls.push(essayInput);
    for(const control of controls)control.disabled=true;
    $('timed-upload').disabled=true;
    $('timed-precheck').hidden=true;
    uploadProgress('正在准备上传','正在核对文件');
    try{
      if(!state.traceId){
        state.traceId=crypto.randomUUID();
        await performanceEvent('teacher_submit','instant',{clientAt:new Date().toISOString(),status:'ok'});
      }
      await prepareSources();
      uploadProgress('正在保存作业','正在计算校验值');
      const manifest=[];
      for(const item of state.files)manifest.push({fileName:item.file?.name||item.page.fileName,
        size:item.file?.size||item.page.size,sha256:item.file?await sha(item.file):item.page.sha256,
        groupNo:item.groupNo,sequenceNo:item.sequenceNo});
      const essayHash=essay?await sha(essay):null;
      const referenceHashes=[];
      for(const file of state.referenceFiles)referenceHashes.push(await sha(file));
      const blankHash=state.blankPaperFile?await sha(state.blankPaperFile):null;
      const groupingMode=state.sourceFiles.length===1&&state.files.length>0&&
        state.files.every(item=>Number.isInteger(item.page?.verifiedGroupNo)&&
          Number.isInteger(item.page?.verifiedSequenceNo))?'filename':'ocr';
      let batch=null,saved=localStorage.getItem(storage());
      if(saved){try{const old=await api(base()+'/batches/'+saved);
        if(old.status==='uploading'&&old.groupingMode===groupingMode&&old.subjectCode===subject&&
          sameManifest(old.manifest,manifest)&&(old.essaySubmission||'auto')===essaySubmission&&(!old.essayReference||old.essayReference.sha256===essayHash)&&
          (old.references||[]).every(reference=>referenceHashes.includes(reference.sha256))&&
          (!old.blankPaper||old.blankPaper.sha256===blankHash))batch=old;}catch{}}
      if(!batch){const created=await performanceSpan('batch_create',{},()=>
        api(base()+'/batches','POST',{files:manifest,groupingMode,traceId:state.traceId,essaySubmission}));
        localStorage.setItem(storage(),created.id);batch=await api(base()+'/batches/'+created.id);}
      if(batch.performanceTraceId)state.traceId=batch.performanceTraceId;
      const complete=new Set(batch.groups.flatMap(g=>g.photos.map(p=>p.groupNo+':'+p.sequenceNo)));
      if(essay&&!batch.essayReference){
        uploadProgress('正在保存本批作文评分标准');
        await uploadReference(batch.id,essay,1,1,true);
      }
      await attachPdfPhotos(batch,complete);
      await uploadPhotos(batch,manifest,complete);
      const uploaded=new Set((batch.references||[]).map(reference=>reference.sha256));
      for(const [index,file] of state.referenceFiles.entries()){
        if(uploaded.has(referenceHashes[index]))continue;
        uploadProgress('正在处理评分标准 '+(index+1)+'/'+state.referenceFiles.length+' · '+file.name);
        await performanceSpan('file_upload',{
          batchId:batch.id,fileIndex:state.files.length+index+1,byteCount:file.size,
          inputSha256:referenceHashes[index]},()=>
          uploadReference(batch.id,file,index+1,state.referenceFiles.length));
      }
      if(state.blankPaperFile&&!batch.blankPaper){
        uploadProgress('正在上传空白作业底稿 · '+state.blankPaperFile.name);
        batch.blankPaper=await performanceSpan('file_upload',{
          batchId:batch.id,fileIndex:state.files.length+state.referenceFiles.length+1,
          byteCount:state.blankPaperFile.size,inputSha256:blankHash},()=>
          uploadBlankPaper(batch.id,state.blankPaperFile));
      }
      let calibration;
      if(calibrator?.checked&&batch.blankPaper){
        const updated=await api(base()+'/batches/'+batch.id);
        if(updated.manifest.some(x=>x.pageMode==='whole-v1'))calibration=await calibrate(batch,batch.blankPaper);
        else notice('仅整张 PDF 支持校准，继续正常批改。');
      }
      uploadProgress('文件已保存，正在提交参考批改');
      await performanceSpan('batch_analyze',{batchId:batch.id},()=>
        api(base()+'/batches/'+batch.id+'/analyze','POST',calibration?{calibration}:undefined));
      if(calibrator)calibrator.checked=false;
      if(essayInput)essayInput.value='';
      if(declaration)declaration.value='auto';
      localStorage.removeItem(storage());state.files=[];state.sourceFiles=[];state.referenceFiles=[];state.blankPaperFile=null;$('timed-files').value='';$('timed-references').value='';if(!english)$('timed-blank-paper').value='';
      if(english)for(const id of ['work-name','key-name']){
        const output=$(id);output.textContent=output.emptyText;output.title='';
      }
      state.submittedBatchId=batch.id;
      $('timed-progress').textContent='已提交，批改进度及结果请查看下方列表。';
      // Preserve another review or search the teacher opened during conversion.
      if(!state.detailGroupId&&!state.manual&&!$('timed-image-dialog').open&&state.searchTicket===initialSearch){
        try{await refresh();}catch{notice('批次已提交，列表刷新失败，请重新查询。');return;}
      }
      if(!english)notice('已提交，可在列表查询批改进度。');
    }catch(e){
      $('timed-precheck').hidden=false;
      $('timed-precheck').textContent=e.message||String(e);
      if(state.sourceFiles.length)$('timed-progress').textContent='上传未完成，可再次点击“上传并批改”重试。';
    }finally{
      state.uploading=false;
      for(const control of controls)control.disabled=false;
      $('timed-upload').disabled=!state.sourceFiles.length;
    }
  }
  const selectedDeleteButton=()=>{const button=$('timed-delete-selected');button.disabled=!state.selectedBatches.size;button.hidden=button.disabled;button.textContent=state.selectedBatches.size?`删除（${state.selectedBatches.size}）`:'删除';};
  function resetBatchReview(){
    clearInterval(state.poll);
    state.searchTicket=Symbol();
    const button=$('timed-batch-review');
    if(button){
      button.disabled=true;button.onclick=null;
      button.title='请先输入完整批次编号并查询';
      $('timed-resume-review').hidden=true;
      $('timed-resume-review').onclick=null;
    }
    return state.searchTicket;
  }
  function updateBatchReview(data,batchId,ticket){
    const button=$('timed-batch-review');
    if(!button||!batchId||ticket!==state.searchTicket)return;
    const id=batchId.toLowerCase();
    const found=data.items.some(item=>item.batchId===id);
    const review=data.batchReview;
    if(!found||review?.batchId!==id||review.problem){
      button.title=!found?'未查询到该批次的作业':review?.problem||'请等待整批作业处理完成后再查询';
      return;
    }
    const pending=review.pendingCount>0;
    button.disabled=!pending;
    button.title=pending?'整批还有 '+review.pendingCount+' 题待审，从第一道未审题开始':'本批暂无待审题目';
    const resume=$('timed-resume-review');
    resume.hidden=pending||!review.resume;
    resume.disabled=resume.hidden;
    if(!pending&&resume.hidden)return;
    const action=pending?button:resume;
    action.onclick=async()=>{
      if(ticket!==state.searchTicket||$('timed-search-batch').value.trim().toLowerCase()!==id){
        resetBatchReview();return;
      }
      action.disabled=true;
      try{await startManual(id);}
      catch(error){reportError(error);}
      finally{if(ticket===state.searchTicket)action.disabled=false;}
    };
  }
  function toggleFilters(expanded){
    $('filter-toggle').setAttribute('aria-expanded',String(expanded));
    $('timed-search-form').hidden=!expanded;
  }
  function englishBatchHeader(group,summary){
    const heading=node('div','','english-batch');
    const title=node('h3',group.paperTitle||'作业');
    const info=node('details','','english-meta');
    info.append(node('summary','批次'),node('span',group.batchId,'timed-batch-id'));
    const date=node('time',new Date(group.createdAt).toLocaleDateString('zh-CN'));
    heading.append(title,date,info);
    const batchId=group.batchId,classId=state.classId;
    const known=summary?.batchId===batchId?summary:null;
    if(known&&!known.problem&&!known.pendingCount&&!known.resume)return heading;
    const review=node('button',known?.resume&&!known.pendingCount?'继续汇总':'审核本批','english-action');
    review.type='button';
    review.onclick=async()=>{
      if(state.classId!==classId||!review.isConnected)return;
      const ticket=state.searchTicket;
      review.disabled=true;
      try{
        const data=await api(base()+'/groups/search?batchId='+encodeURIComponent(batchId));
        if(ticket!==state.searchTicket||classId!==state.classId||!review.isConnected)return;
        const result=data.batchReview;
        if(!data.items.some(i=>i.batchId===batchId)||result?.batchId!==batchId||result.problem){
          notice(result?.problem||'请等待整批处理完成');return;
        }
        if(result.pendingCount>0||result.resume)await startManual(batchId);
        else notice('本批暂无待审题目');
      }catch(e){reportError(e);}finally{review.disabled=false;}
    };
    heading.append(review);
    return heading;
  }
  async function refresh(){
    const ticket=resetBatchReview();
    const params=new URLSearchParams({page:String(state.searchPage)});
    for(const [key,id] of [['batchId','timed-search-batch'],['date','timed-search-date'],
      ['title','timed-search-title'],['studentName','timed-search-student'],
      ['studentNumber','timed-search-number']]){
      const value=$(id).value.trim();if(value)params.set(key,value);
    }
    const data=await api(base()+'/groups/search?'+params),box=$('timed-batches');
    if(ticket!==state.searchTicket)return {items:[]};
    if(state.submittedBatchId){
      const batchRows=data.items.filter(row=>row.batchId===state.submittedBatchId);
      if(batchRows.some(row=>row.status==='failed')){
        $('timed-progress').textContent=batchRows.some(row=>row.status==='failed'&&row.groupingPending)?
          '本批分组阶段处理失败，尚未逐份批改。请在列表查看详情。':'本批有作业处理失败，请在列表查看详情。';
      }else if(batchRows.length){
        $('timed-progress').textContent=batchRows.some(row=>row.groupingPending)?
          english?'正在核对评分标准和作业分组。':'正在核对底稿、评分标准和作业分组。':'已完成分组，逐份批改进度及结果请查看下方列表。';
      }
    }
    state.searchTotal=data.total;state.searchPageSize=data.pageSize;
    if(state.searchPage>1&&state.searchPage>Math.max(1,Math.ceil(data.total/data.pageSize))){
      state.searchPage=Math.max(1,Math.ceil(data.total/data.pageSize));return refresh();
    }
    box.replaceChildren();
    $('record-count').textContent=String(data.total);
    $('record-pages').hidden=data.total<=data.pageSize;
    if(english){
      const filters=[...$('timed-search-form').querySelectorAll('input')].filter(input=>input.value.trim());
      $('filter-label').textContent=filters.length?'筛选 · '+filters.length:'筛选';
    }
    for(const [index,group] of data.items.entries()){
      const row=node('div','','timed-batch'),check=node('input','','timed-batch-check'),
        ordinal=node('span',String((data.page-1)*data.pageSize+index+1),'timed-batch-index'),
        left=node('div','','timed-batch-info'),actions=node('div','','timed-batch-actions'),button=node('button','详情','secondary'),remove=node('button','删除','danger');
      const groupingActive=group.groupingPending&&['queued','processing'].includes(group.status);
      check.type='checkbox';check.disabled=groupingActive;remove.disabled=groupingActive;
      check.checked=state.selectedBatches.has(group.id);check.setAttribute('aria-label','选择'+workLabel+'：'+(group.paperTitle||'第 '+group.groupNo+' 组'));
      check.onchange=()=>{if(check.checked)state.selectedBatches.add(group.id);else state.selectedBatches.delete(group.id);row.classList.toggle('is-selected',check.checked);selectedDeleteButton();};
      row.classList.toggle('is-selected',check.checked);
      const student=state.roster.find(item=>item.id===group.studentId);
      const name=student?.name||group.studentName||(
        group.status==='failed'?'身份未识别':
          group.status==='queued'?'等待识别学号':group.status==='processing'?'正在识别学号':'学号待核对');
      const number=group.studentNumber||student?.number||'';
      if(english){
        const prior=data.items[index-1];
        if(prior?.batchId!==group.batchId||prior?.paperTitle!==group.paperTitle)
          box.append(englishBatchHeader(group,data.batchReview));
        const text=groupingActive?'分组中':group.status==='ready'&&group.hasIncompleteResults?
          (group.scoringState==='annotation'?'待补旁批':group.scoringState==='review'?'待核分':'评分未完成'):status(group.status,group.reviewSource);
        const person=groupingActive?'待识别':name;
        const score=node('span',group.finalScore==null?'—':Number(group.finalScore)+' 分','english-result');
        check.setAttribute('aria-label','选择第 '+group.groupNo+' 组 '+person);
        button.type='button';button.dataset.groupId=group.id;
        button.onclick=()=>showBatch(group.batchId,true,group.id).catch(reportError);
        const identity=node('span',person,'english-person');
        const label=node('span',text,'english-state '+group.status);
        const num=node('span',number?'学号 '+number:'第 '+group.groupNo+' 组','english-number');
        actions.append(button);
        row.append(check,num,identity,score,label,actions);
        box.append(row);
        continue;
      }
      check.setAttribute('aria-label','选择第 '+group.groupNo+' 份 '+name);
      const firstInBatch=index===0||data.items[index-1].batchId!==group.batchId||data.items[index-1].paperTitle!==group.paperTitle;
      if(firstInBatch){
        const header=node('div','','batch-heading');
        const info=node('details','','batch-code');
        info.append(node('summary','批次编号'),node('span',group.batchId,'timed-batch-id'));
        const query=node('button','查询本批','secondary');
        query.type='button';
        query.onclick=()=>{
          const form=$('timed-search-form');
          form.reset();
          $('timed-search-batch').value=group.batchId;
          form.requestSubmit();
          $('timed-search-batch').focus();
        };
        header.append(node('strong',group.paperTitle||workLabel),
          node('time',new Date(group.createdAt).toLocaleDateString('zh-CN')),info,query);
        box.append(header);
      }
      left.append(node('strong',groupingActive?'正在分组':name+(number?' · 学号 '+number:'')),
        node('small',group.status==='ready'&&group.hasIncompleteResults?
          (group.scoringState==='review'?'自动评分存在缺口':group.scoringState==='annotation'?'错题旁批未完成':'自动评分未完成'):status(group.status,group.reviewSource)));
      button.type=remove.type='button';button.onclick=()=>showBatch(group.batchId,true,group.id).catch(reportError);
      remove.onclick=()=>deleteGroups([group.id]).catch(reportError);actions.append(button);
      if(!english){
        const analysis=node('button','试卷分析','secondary');analysis.type='button';
        analysis.disabled=!['ready','reviewed'].includes(group.status);
        analysis.onclick=()=>editAnalysis(group).catch(reportError);actions.append(analysis);
      }
      actions.append(remove);
      ordinal.setAttribute('aria-label','列表第 '+ordinal.textContent+' 份');
      row.append(check,ordinal,left,actions);box.append(row);
    }
    if(!data.items.length)box.append(node('p',english?'暂无记录':'没有符合条件的'+workLabel,'timed-tip'));
    const pageCount=Math.max(1,Math.ceil(data.total/data.pageSize));
    $('timed-search-page-label').textContent=english?data.page+' / '+pageCount:`第 ${data.page} / ${pageCount} 页 · 共 ${data.total} 份`;
    $('timed-search-page-input').max=String(pageCount);
    $('timed-search-page-input').value=String(data.page);
    $('timed-search-prev').disabled=state.searchPage<=1;$('timed-search-next').disabled=state.searchPage*data.pageSize>=data.total;
    selectedDeleteButton();
    updateBatchReview(data,params.get('batchId'),ticket);
    if(data.items.some(x=>x.status==='queued'||x.status==='processing'))
      state.poll=setInterval(()=>refresh().then(updated=>{
        if(updated.items.some(x=>x.id===state.detailGroupId)&&!$('timed-image-dialog').open&&
          !$('timed-detail').contains(document.activeElement))return showBatch(state.batch.id,false);
      }).catch(()=>{}),10000);
    return data;
  }
  async function editAnalysis(group){
    const path=base()+'/groups/'+group.id+'/paper-analysis';
    const {paperAnalysis,revision}=await api(path);
    if(path!==base()+'/groups/'+group.id+'/paper-analysis')return;
    const dialog=node('dialog','','timed-analysis-editor');
    const heading=node('h3','第 '+group.groupNo+' 份 · 试卷分析');
    heading.id='analysis-editor-title';dialog.setAttribute('aria-labelledby',heading.id);
    const input=node('textarea'),counter=node('small'),message=node('p','','timed-warning');
    input.value=paperAnalysis?.text||'';input.rows=6;input.setAttribute('aria-label','试卷分析');
    input.placeholder='填写优势点、薄弱点和改进措施';
    message.setAttribute('role','alert');
    const actions=node('div','','timed-batch-actions'),cancel=node('button','取消','secondary'),save=node('button','保存','secondary');
    cancel.type=save.type='button';cancel.onclick=()=>dialog.close();
    const count=()=>{const n=[...input.value.trim()].length;counter.textContent=n+' / 100 字';save.disabled=n<1||n>100;};
    input.oninput=count;count();
    save.onclick=async()=>{
      save.disabled=input.disabled=cancel.disabled=true;
      try{
        const result=await api(path,'PATCH',{text:input.value.trim(),revision});
        const open=state.batch?.groups?.find(g=>g.id===group.id);
        if(open){
          open.paperAnalysis=result.paperAnalysis;
          if(state.detailGroupId===group.id){
            const section=$('timed-detail').querySelector('.timed-paper-analysis');
            if(section)section.replaceChildren(node('h4','试卷分析'),node('p',result.paperAnalysis.text,'timed-note-analysis'));
          }
        }
        dialog.close();notice('试卷分析已保存');
      }catch(error){message.textContent=error.message||String(error);}
      finally{cancel.disabled=input.disabled=false;count();}
    };
    dialog.oncancel=e=>{if(input.disabled)e.preventDefault();};
    dialog.onclose=()=>{input.value='';dialog.remove();};
    actions.append(cancel,save);dialog.append(heading);
    if(paperAnalysis?.partial)dialog.append(node('p','自动分析未计入待核题。','timed-tip'));
    dialog.append(input,counter,message,actions);document.body.append(dialog);dialog.showModal();input.focus();
  }
  async function deleteGroups(ids){
    if(!ids.length)return;
    const approved=window.WswyUI?.confirm?await window.WswyUI.confirm({title:'删除'+workLabel,
      message:english?`将永久删除所选 ${ids.length} 份作业及其原图、识别和评分结果，无法恢复。`:
        `确定删除选中的 ${ids.length} 份作业及其私有原图、识别和评分结果？同批次未选中的作业会保留。此操作无法恢复。`,
      danger:true,confirmLabel:'删除'}):window.confirm(`确定删除选中的 ${ids.length} 份${workLabel}吗？`);
    if(!approved)return;
    const result=await api(base()+'/groups/bulk-delete','POST',{ids});
    ids.forEach(id=>state.selectedBatches.delete(id));
    if(state.detailGroupId&&ids.includes(state.detailGroupId)){
      hideDetail();
    }else if(state.batch?.groups.some(group=>ids.includes(group.id))){
      await showBatch(state.batch.id,false).catch(reportError);
    }
    await refresh();notice(result.warnings?.length?result.warnings.join('；'):`已删除 ${ids.length} 份作业`);
  }
  function renderScaleNotices(body,batch){
    const panel=node('div'),docs=batch.canonicalRubric?.documents||[];
    const path=base()+'/batches/'+batch.id+'/scale-notices';
    const render=()=>{
      panel.replaceChildren();
      for(const note of batch.scaleNotices||[]){
        const prefix=docs.length>1?'标准 '+(note.documentIndex+1)+' · ':'';
        panel.append(node('p',prefix+note.message,'timed-warning'));
      }
    };
    body.append(panel);
    render();
    docs.forEach((doc,documentIndex)=>{
      const eligible=(doc.questions||[]).filter(q=>!q.isComposition&&q.maxScore>0);
      const points=q=>q.normalizedMaxScore??q.maxScore;
      if(new Set(eligible.map(points)).size<2)return;
      const box=node('details'),title=node('summary','记录满分疑点'+(docs.length>1?' · 标准 '+(documentIndex+1):''));
      const controls=node('div','','timed-batch-actions');
      controls.className+=' timed-scale-controls';
      const status=node('p','','timed-tip'),save=node('button','记录疑点','secondary');
      status.setAttribute('role','status');
      save.type='button';
      const inputs=['第一题','第二题'].map(label=>{
        const select=node('select');
        select.setAttribute('aria-label','疑似满分互换的'+label);
        const placeholder=node('option','选择'+label);
        placeholder.value='';
        select.append(placeholder);
        for(const q of eligible){
          const option=node('option',q.number+' · '+points(q)+' 分');
          option.value=q.number;select.append(option);
        }
        controls.append(select);
        return select;
      });
      const valid=()=>{
        const [a,b]=inputs.map(input=>eligible.find(q=>q.number===input.value));
        save.disabled=!a||!b||points(a)===points(b);
        status.textContent=a&&b&&save.disabled?'请选择满分不同的两道题。':'';
      };
      inputs.forEach(input=>input.onchange=valid);
      valid();
      save.onclick=async()=>{
        if(save.disabled)return;
        save.disabled=true;
        inputs.forEach(input=>input.disabled=true);
        try{
          const data=await api(path,'POST',{documentIndex,numbers:inputs.map(i=>i.value)});
          batch.scaleNotices=[...(batch.scaleNotices||[]).filter(n=>n.source!=='teacher'),...data.notices];
          render();
          inputs.forEach(input=>input.value='');
          status.textContent='已记录，分值和成绩保持不变。';
        }catch(error){status.textContent=error.message;save.disabled=false;}
        finally{inputs.forEach(input=>input.disabled=false);}
      };
      controls.append(save);
      box.append(title,node('p','选择疑似读反满分的两道题。仅记录疑点，不修改分值，不重新批改。','timed-tip'),controls,status);
      body.append(box);
    });
  }
  async function showBatch(id,scroll=true,groupId=null){
    const selectedGroupId=groupId||state.detailGroupId;
    if(!selectedGroupId)return;
    const request=state.detailRequest={classId:state.classId};
    const batch=await api(base()+'/batches/'+id+'?groupId='+encodeURIComponent(selectedGroupId));
    if(state.detailRequest!==request||state.classId!==request.classId)return;
    const selectedGroup=batch.groups.find(group=>group.id===selectedGroupId);
    if(!selectedGroup)throw new Error('这份作业已不在当前批次，请刷新查询列表');
    if(selectedGroup.photos?.length&&!state.ink)state.ink=await loadInk();
    if(state.detailRequest!==request||state.classId!==request.classId)return;
    if(state.batch?.id!==id||state.detailGroupId!==selectedGroupId){
      state.openGroups.clear();state.photoPages.clear();
    }
    state.detailGroupId=selectedGroupId;state.openGroups.add(selectedGroupId);
    state.batch=batch;
    $('timed-detail').hidden=false;$('timed-detail-title').textContent='作业详情 · 第 '+selectedGroup.groupNo+' 组';
    $('timed-detail-status').textContent=status(selectedGroup.status,selectedGroup.reviewSource);
    if(english){
      $('timed-detail-title').textContent=selectedGroup.paperTitle||'第 '+selectedGroup.groupNo+' 组';
      if(scroll)$('timed-detail-close').focus({preventScroll:true});
    }
    clearPrivateImages();const body=$('timed-detail-body');body.replaceChildren();
    const meta=english?node('details','','english-meta'):body;
    if(english){
      meta.append(node('summary','批次与标准'),node('p','第 '+selectedGroup.groupNo+' 组 · '+selectedGroup.photos.map(p=>p.fileName).join('、'),'timed-tip'));
      body.append(meta);
    }
    meta.append(node('p','批次编号：'+state.batch.id,'timed-batch-id'));
    if(!english)renderScaleNotices(body,batch);
    if(!english)body.append(node('p','作文评分标准：'+(state.batch.essayReference?.fileName||
      (state.batch.rubric?'本年级通用标准':'暂无内置年级标准，有作文时需核对')),'timed-tip'));
    (english&&!state.batch.references?.length?body:meta).append(node('p',state.batch.references?.length?
      '本批评分标准：'+state.batch.references.map(reference=>reference.fileName).join('、'):
      english?'本批尚未上传评分标准。':'本批未上传评分标准：系统按满分 100 分（作文 30 分、其他题目 70 分）参考评分。','timed-tip'));
    if(state.batch.blankPaper)body.append(node('p',
      `同版空白作业底稿：${state.batch.blankPaper.fileName} · ${state.batch.blankPaper.pageCount} 页`,'timed-tip'));
    else if(state.batch.requiresBlankPaper)body.append(node('p','本批尚未上传空白作业底稿。','timed-warning'));
    for(const document of state.batch.canonicalRubric?.documents||[]){
    if(document.normalization)body.append(node('p',
        document.normalization.method==='explicit_70'?'本卷无作文题，满分 70 分。':
        `评分标准换算：原始 ${document.normalization.rawTotal} 分，作文换算为 30 分，其他题目合计换算为 70 分；原题分值已保留。`,'timed-tip'));
      else if(document.unresolved?.length)body.append(node('p',
        '评分标准尚有待核内容，百分制换算可能无法完成。','timed-warning'));
    }
    const rule=selectedGroup.analysis?.essayPolicy;
    if(rule)body.append(node('p',rule.review||('作文跑题按'+rule.rule+'计 '+rule.offTopicScore+' / 30 分。'),
      rule.review?'timed-warning':'timed-tip'));
    if(state.batch.groupingError)body.append(node('p',state.batch.groupingError,'timed-alert'));
    else if(state.batch.groupingMode==='ocr'&&['queued','processing'].includes(state.batch.status)&&
      state.batch.groups.length===1&&state.batch.groups[0].photos.length===state.batch.manifest.length)
      body.append(node('p','正在根据照片内容识别学生作业分组，完成后逐组批改。','timed-tip'));
    body.append(renderGroup(selectedGroup));
    if(scroll)$('timed-detail').scrollIntoView({behavior:'smooth',block:'start'});
  }
  function groupIdentity(group){
    const decision=group.identityDecision||group.analysis?.identity?.autoSuggestion;
    return {studentId:group.studentId||decision?.studentId||'',
      number:String(decision?.number??group.analysis?.identity?.filledStudentNumber??
        group.analysis?.identity?.handwrittenStudentNumber??'—'),
      name:decision?.name||'—'};
  }
  function visibleGroupingWarning(group){
    const warning=group.grouping?.warning||'';
    const decision=group.identityDecision;
    if(/^未在纸面上看到清晰完整可核对的学号[。.!！]?$/.test(warning.trim())&&
      group.studentId&&decision?.studentId===group.studentId&&/^\d+$/.test(String(decision.number||'')))return '';
    return warning;
  }
  function renderGroup(group){
    const identity=groupIdentity(group),card=node(english?'section':'details','','timed-group'),content=node('div','','timed-group-body');
    card.dataset.groupId=group.id;
    if(!english){
      const head=node('summary','','timed-group-head');
      head.append(node('span',(group.paperTitle||'第 '+group.groupNo+' 组')+' - '+identity.number+' · '+identity.name+' - '+group.photos.reduce((n,p)=>n+(p.viewRegions?.length||1),0)+' 页','timed-group-title'),
        node('span',status(group.status,group.reviewSource),'timed-status'));
      card.open=state.openGroups.has(group.id);
      card.addEventListener('toggle',()=>{if(card.open)state.openGroups.add(group.id);else state.openGroups.delete(group.id);});
      card.append(head);
    }
    card.append(content);
    const groupingWarning=visibleGroupingWarning(group);
    if(groupingWarning)content.append(node('p','分组待核对：'+groupingWarning,'timed-warning'));
    else if(group.grouping?.confidence<0.65)content.append(node('p','此张照片归属不明确，请核对原图及学生身份。','timed-warning'));
    if(group.error)content.append(node('p',group.error,'timed-warning'));
    if(!group.analysis){
      content.append(node('p',group.status==='uploading'?'照片尚未提交识别':'自动参考结果尚未返回','timed-tip'));
      return card;
    }
    const report=group.editedResult||group.analysis;
    if(english&&report.englishVersion){
      const pending=(report.questionScores||[]).filter(q=>q.needsReview||q.awardedScore==null||q.missingPhoto);
      if(pending.length)content.append(node('p','待核 '+pending.length+' 题'+(pending.length<=6?' · '+pending.map(q=>q.questionNumber).join('、'):''),'timed-tip'));
    }
    for(const issue of (report.scoringIssues||[]).slice(0,8))content.append(node('p','自动评分存在缺口：'+issue,'timed-warning'));
    for(const note of (report.reviewNotes||[]).slice(0,8))content.append(node('p','待教师审核要点：'+note,'timed-tip'));
    for(const issue of (report.outputIssues||[]).slice(0,8))content.append(node('p',
      (english?'逐题核对：':String(issue).includes('试卷分析')?'试卷分析待完善：':'旁批未完成：')+issue,'timed-warning'));
    const identitySelect=node('select');
    identitySelect.setAttribute('aria-label','第 '+group.groupNo+' 组学生身份');
    if(!identity.studentId)identitySelect.append(new Option('— · —',''));
    for(const student of state.roster)
      identitySelect.append(new Option(String(student.number??'—')+' · '+student.name,student.id));
    if(identity.studentId&&!state.roster.some(student=>student.id===identity.studentId)){
      const previous=new Option(identity.number+' · '+identity.name,identity.studentId);
      previous.disabled=true;identitySelect.prepend(previous);
    }
    identitySelect.value=identity.studentId;
    if(english&&!group.analysis.englishVersion)identitySelect.disabled=true;
    identitySelect.addEventListener('change',async()=>{
      const studentId=identitySelect.value;
      if(!studentId||studentId===identity.studentId)return;
      identitySelect.disabled=true;
      try{
        await api(base()+'/groups/'+group.id+'/identity','PATCH',{editVersion:group.editVersion,studentId,note:'教师在学生身份下拉框选择'});
        await showBatch(state.batch.id,false);
        notice('学生身份已保存');
      }catch(error){identitySelect.value=identity.studentId;identitySelect.disabled=false;reportError(error);}
    });
    if(english){
      const person=node('label','学生','english-identity');person.append(identitySelect);content.append(person);
    }else content.append(node('h4','学生身份核对'),identitySelect);
    if(group.analysis?.identity?.reason&&(!english||!group.studentId||group.analysis.identity.conflict))content.append(node('p',
      '学号识别：'+group.analysis.identity.reason,
      group.analysis.identity.conflict?'timed-warning':'timed-tip'));
    const grouped=node('div','','timed-answer-group');
    const pageSections=[];
    if(group.pendingLocations?.length)content.append(node('p','尚有 '+group.pendingLocations.length+' 题需人工定位，可在查看错题旁批时补齐。','timed-warning'));
    const scoreEditors=[],sections=new Map(),lines=[],unknown=new Map();
    const originals=group.photos.map(item=>({url:item.imageUrl,pageCount:item.viewRegions?.length||1}));
    for(const photo of group.photos){
      const count=photo.viewRegions?.length||1,parts=[];
      sections.set(photo.sequenceNo,parts);
      for(let column=0;column<count;column++){
        const section=node('section','','timed-page-result'),title=node('div','','timed-page-title');
        if(!english)title.append(node('h4','第 '+(pageSections.length+1)+' 页 · '+photo.fileName));
        const inspect=node('button','查看原图','secondary');inspect.type='button';
        inspect.onclick=()=>openImage(photo.imageUrl,null,originals,{whole:true,column});
        title.append(inspect);
        if(group.questionScores?.length){
          const marked=node('button','查看错题旁批','secondary');marked.type='button';
          marked.onclick=()=>openImage(photo.imageUrl,null,inkGallery(group,report),{column});
          title.append(marked);
        }
        section.append(title);pageSections.push(section);parts.push(section);grouped.append(section);
      }
    }
    for(const photo of group.photos){
      const page=report.pages?.find(item=>item.sequenceNo===photo.sequenceNo);
      if(!page){
        for(const part of sections.get(photo.sequenceNo))part.append(node('p','本页未取得题目识别结果','timed-warning'));
        continue;
      }
      for(const [questionIndex,question] of (page.questions||[]).entries()){
        const section=node('div','','timed-question-entry');
        lines.push({section,photo,questionIndex});
        const line=node('div','','timed-answer-line');
        const score=report.questionScores?.find(item=>item.sequenceNo===page.sequenceNo&&item.questionIndex===questionIndex);
        if(english){
          line.append(node('strong',question.number==='写作'?'写作':'题 '+question.number),
            node('span',score?.studentAnswer||question.studentAnswer||'未识别','english-answer'),
            node('span',score?.openResponse?'':correctness(score),'timed-judgement'));
          if(score?.referenceAnswer&&score.studentAnswer!==score.referenceAnswer)
            line.append(node('span','参考答案　'+score.referenceAnswer,'timed-answer-detail'));
          if(score?.basis&&(score.needsReview||score.openResponse||score.awardedScore!==score.maxScore))
            line.append(node('span',displayBasis(score.basis),'timed-answer-detail'));
          if(score?.rawMaxScore===null)line.append(node('span','请在修订中核对满分','timed-answer-detail'));
        }else{
          line.append(node('strong','题 '+question.number),
            node('span','学生作答：'+(score?.studentAnswer||question.studentAnswer||'未记录')),
            node('span','判断：'+correctness(score),'timed-judgement'),
            node('span','得分：'+(score?.awardedScore??'—')+' / '+(score?.maxScore??'—')+' 分','timed-score-text'));
          if(score?.rawMaxScore!=null&&score.rawMaxScore!==score.maxScore)
            line.append(node('span','原始分值：'+(score.rawAwardedScore??'—')+' / '+score.rawMaxScore+' 分','timed-answer-detail'));
          if(score?.referenceAnswer||score?.basis){
            const why=node('details','','timed-answer-detail');
            why.open=!!score.needsReview;
            why.append(node('summary','答案与依据'));
            if(score.referenceAnswer)why.append(node('p','参考答案：'+score.referenceAnswer));
            if(score.basis)why.append(node('p','评分依据：'+displayBasis(score.basis)));
            line.append(why);
          }
        }
        if(score){
          const editor=node(english?'div':'label','','timed-score-editor'),value=node('input'),check=node('input');
          value.type='number';value.min='0';value.max=score.maxScore==null?'1000':String(score.maxScore);
          value.step='0.01';value.value=score.awardedScore??'';
          value.setAttribute('aria-label','题 '+question.number+' 教师核对得分');
          check.type='checkbox';check.checked=score.needsReview===true;
          check.setAttribute('aria-label','题 '+question.number+' 仍需核对');
          if(english){
            const flag=node('label');flag.append(check,'待核');
            editor.append(value,node('span','/ '+(score.maxScore??'—')+' 分'),flag);
          }
          else editor.append(node('span','教师核对得分'),value,node('span','仍需核对'),check);
          line.append(editor);
          const editState={score,value,check,anchorDraft:score.answerAnchor};scoreEditors.push(editState);
          if(english){
            const details=node('details','','english-edit');
            details.append(node('summary','修订'));editState.details=details;
            const input=(name,label,text)=>{
              const field=node('textarea'),wrapper=node('label',label);
              field.value=text||'';field.rows=2;field.maxLength=name==='basis'?2000:5000;
              field.setAttribute('aria-label','题 '+question.number+' '+label);
              wrapper.append(field);details.append(wrapper);editState[name]=field;
            };
            input('studentAnswer','实际作答',score.studentAnswer);
            if(!score.openResponse)input('referenceAnswer','教师答案',score.referenceAnswer);
            input('basis','评分依据',score.basis);
            if(score.rawMaxScore===null){
              const max=node('input'),caption=node('label','建议满分（需核对）');
              max.type='number';max.min='0.01';max.step='0.01';max.value=String(score.maxScore);
              max.oninput=()=>{value.max=max.value;editor.children[1].textContent='/ '+(max.value||'—')+' 分';};
              caption.append(max);details.append(caption);editState.maxScore=max;
            }
            line.append(details);
          }
          if(!score.missingPhoto&&!score.isComposition&&!score.openResponse&&score.maxScore>0&&(english||score.referenceAnswer)){
            const markEditor=node('div','','timed-mark-editor'),answer=node('input'),
              pick=node('button','在原图定位红叉','secondary'),clear=node('button','清除红叉','secondary'),
              markStatus=node('span',score.answerAnchor?'已有红叉位置，可重新标记':'尚无红叉位置','timed-tip');
            answer.type='text';answer.maxLength=120;answer.placeholder='从参考答案摘录该处正确答案';
            answer.value=Array.isArray(score.answerAnchor)?score.answerAnchor[0]?.correctAnswer||'':
              score.answerAnchor?.correctAnswer||'';
            answer.setAttribute('aria-label','题 '+question.number+' 红叉旁正确答案');
            pick.type=clear.type='button';
            const refreshMarkAvailability=()=>{
              const awarded=value.value.trim()===''?null:Number(value.value);
              const eligible=awarded!==null&&Number.isFinite(awarded)&&awarded>=0&&awarded<Number(editState.maxScore?.value??score.maxScore);
              answer.disabled=pick.disabled=clear.disabled=!eligible;
              markEditor.hidden=!eligible;
              if(!eligible)markStatus.textContent='此题得分低于满分时才需要红叉';
              else if(!editState.anchorDraft)markStatus.textContent='尚无红叉位置';
            };
            value.addEventListener('input',refreshMarkAvailability);
            editState.maxScore?.addEventListener('input',refreshMarkAvailability);
            refreshMarkAvailability();
            pick.onclick=async()=>{
              const correctAnswer=answer.value.trim();
              if(!correctAnswer||!(editState.referenceAnswer?.value??score.referenceAnswer).includes(correctAnswer)){
                markStatus.textContent='请先填写参考答案中的连续原文，最多 120 字';return;
              }
              await openImage(photo.imageUrl,(x,y)=>{
                const w=.03,h=.02;
                editState.anchorDraft=[{x:Math.min(1-w,Math.max(0,x-w/2)),
                  y:Math.min(1-h,Math.max(0,y-h/2)),w,h,correctAnswer}];
                markStatus.textContent='已选红叉位置；请保存逐题核对后查看批改图';
              });
            };
            clear.onclick=()=>{editState.anchorDraft=null;markStatus.textContent='已清除；请保存逐题核对';};
            markEditor.append(answer,pick,clear,markStatus);(english?editState.details:line).append(markEditor);
          }
        }
        section.append(line);
        if(score?.isComposition&&score.maxScore!==0){
          if(report.teacherFindings?.compositionSequenceNo===page.sequenceNo&&
            ['优秀','良好'].includes(report.teacherFindings.compositionGradeLabel))
            section.append(node('p','作文等第：'+report.teacherFindings.compositionGradeLabel,'timed-score-text'));
          const notes=node('div','','timed-marginal-notes');
          for(const [index,note] of (score.marginalNotes||[]).entries())
            notes.append(node('p','旁批 '+(index+1)+'｜“'+note.excerpt+'” '+note.comment));
          if(notes.childElementCount)section.append(notes);
        }
      }
    }
    // Move existing editor nodes, never recreate them when a teacher relocates a mark.
    function arrangeQuestions(){
      const byKey=state.ink&&group.questionScores?.length?questionLocations(group,inkGallery(group,report)):new Map();
      for(const {section,photo,questionIndex} of lines){
        const location=byKey.get(photo.sequenceNo+'-'+questionIndex);
        const seq=location?.page??photo.sequenceNo,parts=sections.get(seq);
        const dest=parts?.[location?.col??(parts.length===1?0:-1)];
        if(dest){dest.append(section);continue;}
        if(!unknown.has(seq)){
          const extra=node('section','','timed-page-result');
          extra.append(node('h4','尚未确定页码 · '+photo.fileName));unknown.set(seq,extra);grouped.append(extra);
        }
        unknown.get(seq).append(section);
      }
      for(const extra of unknown.values())extra.hidden=extra.childElementCount<=1;
    }
    arrangeQuestions();
    state.arrangeQuestions={group,run:arrangeQuestions};
    const unsubmitted=(report.questionScores||[]).filter(item=>item.missingPhoto===true);
    if(english&&unsubmitted.length)
      content.append(node('p','缺少照片，请核对 '+unsubmitted.map(q=>q.questionNumber).join('、'),'timed-warning'));
    if(!english&&unsubmitted.length){
      const section=node('section','','timed-page-result');
      section.append(node('h4','未提供照片的第 '+(report.missingPageScoring?.printedPages||[]).join('、')+
        ' 页：按未作答记 0 分；无图无法画标记'));
      for(const score of unsubmitted){
        const line=node('div','','timed-answer-line');
        line.append(node('strong','题 '+score.questionNumber),node('span','学生作答：未提供照片'),
          node('span','判断：未作答','timed-judgement'),
          node('span','得分：0 / '+score.maxScore+' 分','timed-score-text'));
        if(score.referenceAnswer)line.append(node('span','参考答案：'+score.referenceAnswer,'timed-answer-detail'));
        if(score.basis)line.append(node('span','评分依据：'+displayBasis(score.basis),'timed-answer-detail'));
        section.append(line);
      }
      grouped.append(section);
    }
    const total=node('div','','timed-total'),label=node('label','总分'),field=node('input');
    const fullScore=Number(report.scoring?.fullScore);
    const noEssay=report.questionScores?.length&&report.questionScores.every(r=>r.isComposition===false&&r.maxScore!=null);
    const maximum=english?fullScore:Math.min(noEssay?70:100,fullScore>0?fullScore:100);
    field.type='number';field.min='0';field.max=String(maximum);field.step='0.01';
    const hasNumericAnswerScore=report.questionScores?.some(item=>item.awardedScore!=null);
    const initial=hasNumericAnswerScore?
      (Object.hasOwn(group,'workingScore')?group.workingScore:group.finalScore??report.scoring?.awardedScore):null;
    field.value=initial??'';field.setAttribute('aria-label','第 '+group.groupNo+' 组总分');
    if((group.pendingAudit||group.workingScore!=null&&report.scoring?.needsReview)){
      label.textContent='暂计总分';
      field.readOnly=!!group.pendingAudit;
    }
    if(english)field.readOnly=true;
    label.append(field);total.append(label);
    if(report.scoring?.fullScore!=null)total.append(node('span','/ '+report.scoring.fullScore+' 分','timed-total-full'));
    if(!Object.hasOwn(group,'workingScore')&&initial==null&&report.scoring?.provisionalScore!=null&&report.scoring?.fullScore===100)
      total.append(node('span','暂算 '+report.scoring.provisionalScore+' / 100 分，逐题待核，尚非最终总分',
        'timed-total-provisional'));
    const saved=node('span',english?'保存后重算':group.pendingAudit?'随逐题审定自动更新':'修改后自动保存','timed-total-feedback');saved.setAttribute('role','status');total.append(saved);
    let lastSaved=field.value;
    field.addEventListener('keydown',event=>{if(event.key==='Enter')field.blur();});
    field.addEventListener('change',async()=>{
      if(field.value===lastSaved)return;
      const value=Number(field.value);
      if(!/^\d+(?:\.\d{1,2})?$/.test(field.value)||!Number.isFinite(value)||value<0||value>maximum){
        saved.textContent='请输入 0 至 '+maximum+' 之间、最多两位小数的总分';field.value=lastSaved;return;
      }
      field.disabled=true;saved.textContent='保存中…';
      try{
        const result=await api(base()+'/groups/'+group.id+'/total-score','PATCH',{editVersion:group.editVersion,score:value});
        lastSaved=String(result.score);field.value=lastSaved;saved.textContent='已自动保存';
        group.workingScore=group.finalScore=result.score;group.editVersion=result.editVersion;
        if(group.paperAnalysis?.source==='teacher')return;
        group.paperAnalysis=null;
        content.querySelector('.timed-paper-analysis')?.remove();
      }catch(error){saved.textContent='保存失败：'+(error.message||String(error));}
      finally{field.disabled=false;}
    });
    if(english)content.append(total);else content.append(node('h4','学生答案'),total);
    const paperAnalysis=Object.hasOwn(group,'paperAnalysis')?group.paperAnalysis:report.paperAnalysis;
    if(paperAnalysis?.text){
      const analysisSection=node('section','','timed-paper-analysis');
      analysisSection.append(node('h4',paperAnalysis.partial?'试卷分析（不含待核题）':'试卷分析'));
      for(const line of paperAnalysis.text.split('\n')){
        const part=/^(优势点|薄弱点|改进措施)　(.+)$/.exec(line);
        const paragraph=node('p',part?'':line);
        if(part)paragraph.append(node('strong',part[1]+'　'),part[2]);
        analysisSection.append(paragraph);
      }
      content.append(analysisSection);
    }
    if(pageSections.length&&(!english||pageSections.length>1)){
      const navigation=node('nav','','timed-photo-pages');
      navigation.setAttribute('aria-label','第 '+group.groupNo+' 组作业翻页');
      const previous=node('button','上一页','secondary'),next=node('button','下一页','secondary');
      const position=node('span','','timed-photo-position');
      const pageInput=node('input');pageInput.type='number';pageInput.min='1';pageInput.max=String(pageSections.length);
      pageInput.step='1';pageInput.inputMode='numeric';pageInput.setAttribute('aria-label','第 '+group.groupNo+' 组作业页码');
      const jump=node('button','跳转','secondary');previous.type=next.type=jump.type='button';
      const showPage=index=>{
        const selected=Math.max(0,Math.min(pageSections.length-1,index));
        state.photoPages.set(group.id,selected);
        pageSections.forEach((section,pageIndex)=>{section.hidden=pageIndex!==selected;});
        position.textContent=`第 ${selected+1} / ${pageSections.length} 页`;
        pageInput.value=String(selected+1);
        previous.disabled=selected===0;next.disabled=selected===pageSections.length-1;
      };
      previous.onclick=()=>showPage((state.photoPages.get(group.id)||0)-1);
      next.onclick=()=>showPage((state.photoPages.get(group.id)||0)+1);
      jump.onclick=()=>{
        const target=Number(pageInput.value);
        if(!Number.isInteger(target)||target<1||target>pageSections.length){
          pageInput.value=String((state.photoPages.get(group.id)||0)+1);
          notice('请输入 1 至 '+pageSections.length+' 的页码');return;
        }
        showPage(target-1);
      };
      pageInput.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();jump.click();}};
      navigation.append(previous,position,next,pageInput,jump);
      content.append(navigation);
      showPage(state.photoPages.get(group.id)||0);
    }
    content.append(grouped);
    if(Array.isArray(report.questionScores)&&report.questionScores.length){
      const review=node('section','','timed-review'),basis=node('input'),
        save=node('button','保存逐题核对','secondary'),approve=node('button','确认教师审定','primary'),feedback=node('p','','timed-tip');
      basis.value=group.scoreBasis||state.batch.references?.map(item=>item.fileName).join('、')||'';
      basis.maxLength=3000;basis.setAttribute('aria-label','教师采用的评分依据');
      if(english){
        const basisDetails=node('details','','english-meta');
        basisDetails.append(node('summary','评分依据'),basis);
        review.append(basisDetails);
        save.textContent='保存核对';approve.textContent='确认审定';
      }else{
        const basisLabel=node('label','评分依据');basisLabel.append(basis);
        review.append(node('h4','教师核对'),node('p','先核对原图、答案、逐题得分及旁批；有缺口时保留待核状态。保存核对不会自动审定。','timed-tip'),basisLabel);
      }
      const actions=node('div','','timed-review-actions');actions.append(save,approve);review.append(actions,feedback);
      const missingPages=(report.missingPrintedPages||[]).length>0||report.pages?.some(page=>page.missing||page.unreadable);
      const missingConfirm=node('input'),missingLabel=node('label','','timed-missing-confirm');
      if(missingPages){missingConfirm.type='checkbox';missingLabel.append(missingConfirm,node('span',english?'已核对缺页或看不清的作业':'我已核对缺页或无法辨认的照片及其扣分'));review.insertBefore(missingLabel,actions);}
      const initialValues=scoreEditors.map(({value,check,anchorDraft})=>({value:value.value,
        checked:check.checked,anchor:JSON.stringify(anchorDraft??null)}));
      if(group.pendingAudit||english&&!group.analysis.englishVersion){
        save.disabled=approve.disabled=basis.disabled=true;
        for(const editor of scoreEditors){
          editor.value.disabled=editor.check.disabled=true;
          for(const field of ['studentAnswer','referenceAnswer','basis','maxScore'])
            if(editor[field])editor[field].disabled=true;
        }
        feedback.textContent=english&&!group.analysis.englishVersion?'旧版英语批次仅供查阅，请重新上传后批改。':'逐题审定进行中，请在人工审核中继续。';
      }
      const initialBasis=basis.value;
      const extras=e=>Object.fromEntries(['studentAnswer','referenceAnswer','basis','maxScore']
        .filter(k=>e[k]).map(k=>[k,k==='maxScore'?Number(e[k].value):e[k].value]));
      const initialExtras=scoreEditors.map(e=>JSON.stringify(extras(e)));
      const readRows=()=>report.questionScores.map(row=>{
        const editor=scoreEditors.find(item=>item.score===row);
        if(!editor)return row;
        const raw=editor.value.value.trim();
        const awardedScore=raw===''?null:Number(raw);
        return {...row,...extras(editor),awardedScore,needsReview:editor.check.checked,
          answerAnchor:awardedScore!==null&&awardedScore<Number(editor.maxScore?.value??row.maxScore)?editor.anchorDraft:null};
      });
      save.onclick=async()=>{
        save.disabled=true;feedback.textContent='正在保存教师核对…';
        try{
          const updated=structuredClone(report);updated.questionScores=readRows();
          await api(base()+'/groups/'+group.id+'/review','PATCH',{editVersion:group.editVersion,result:updated,scoreBasis:basis.value.trim()});
          feedback.textContent='逐题核对已保存；教师审定仍需单独确认';
          await showBatch(state.batch.id,false);
        }catch(error){feedback.textContent='保存失败：'+(error.message||String(error));}
        finally{save.disabled=false;}
      };
      approve.onclick=async()=>{
        if(basis.value!==initialBasis||scoreEditors.some((e,i)=>JSON.stringify(extras(e))!==initialExtras[i])||scoreEditors.some(({value,check,anchorDraft},index)=>
          value.value!==initialValues[index].value||check.checked!==initialValues[index].checked||
          JSON.stringify(anchorDraft??null)!==initialValues[index].anchor)){
          feedback.textContent='请先保存修改后的逐题得分和评分依据';return;
        }
        if(missingPages&&!missingConfirm.checked){feedback.textContent='请先核对缺页或无法辨认的照片';return;}
        const confirmed=window.WswyUI?.confirm?await window.WswyUI.confirm({title:'教师审定',
          message:english?'已核对原图、答案、各题得分、总分和旁批，确认由教师审定？':
            '请确认已核对原图、答案、逐题得分、总分与错题旁批。确认后记录为教师已审定。',confirmLabel:'确认审定'}):
          window.confirm('已核对原图、答案、逐题得分、总分与错题旁批，并确认教师审定？');
        if(!confirmed)return;
        approve.disabled=true;feedback.textContent='正在记录教师审定…';
        try{await api(base()+'/groups/'+group.id+'/approve','POST',{editVersion:group.editVersion,missingPagesConfirmed:missingPages&&missingConfirm.checked});
          await showBatch(state.batch.id,false);notice('教师审定已记录');
        }catch(error){feedback.textContent='未能审定：'+(error.message||String(error));}
        finally{approve.disabled=false;}
      };
      content.append(review);
    }
    return card;
  }
  async function loadClass(){
    const path=base()+'/roster';
    const roster=await api(path);
    if(path!==base()+'/roster')return;
    state.roster=roster.students||[];
    await refresh();
    if(!state.sourceFiles.length&&localStorage.getItem(storage()))
      $('timed-progress').textContent='如需续传，请重新选择原文件并点击“上传并批改”。';
    if(!english)restoreTemplate();
  }
  async function start(){
    try{
      const [session,structure]=await Promise.all([api('/identity/session'),api('/identity/structure')]);
      if(session.user?.role!=='teacher'||session.user?.mustChangePassword)throw new Error('请以教师身份登录并完成密码设置');
      if(!session.user.teacherSubjects?.includes(subject))throw new Error('此功能仅开放给'+(english?'英语':'语文')+'教师');
      window.WswyTeacherShell?.setSubjects(session.user.teacherSubjects);
      const classes=window.WswyClassOrder.sort(structure.classes||[],structure.grades||[]);
      if(!classes.length)throw new Error('尚未分配负责班级');
      const picker=$('timed-class');
      for(const c of classes){const grade=structure.grades.find(x=>x.id===c.grade_id);picker.append(new Option((grade?.name||'')+' · '+c.name,c.id));}
      const direct=new URLSearchParams(window.location.search),requestedClass=direct.get('classId');
      const requestedBatch=direct.get('batchId');
      state.classId=classes.some(item=>item.id===requestedClass)?requestedClass:classes[0].id;
      picker.value=state.classId;
      if(requestedBatch&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestedBatch))
        $('timed-search-batch').value=requestedBatch;
      if(!english&&$('timed-search-batch').value)$('reset-filters').hidden=false;
      picker.onchange=()=>{resetBatchReview();hideDetail();state.traceId=null;
        $('timed-search-form').reset();
        $('timed-batches').replaceChildren();$('record-count').textContent='';
        $('record-pages').hidden=$('timed-delete-selected').hidden=true;
        if(english){
          $('filter-label').textContent='筛选';
          for(const id of ['work-name','key-name']){const output=$(id);output.textContent=output.emptyText??output.textContent;output.title='';}
        }
        state.files=[];state.sourceFiles=[];state.referenceFiles=[];
        if(!english){
          $('timed-essay-reference').value='';
          $('timed-essay-submission').value='auto';
          $('timed-calibrate').checked=false;
          $('options-state').textContent='';

        }
        state.blankPaperFile=null;$('timed-files').value='';$('timed-references').value='';
        if(!english)$('timed-blank-paper').value='';$('timed-upload').disabled=true;
        $('timed-precheck').hidden=true;$('timed-progress').textContent='';
        state.classId=picker.value;state.roster=[];
        state.searchPage=1;state.selectedBatches.clear();
        loadClass().catch(reportError);};
      if($('logout'))$('logout').onclick=async()=>{
        try{
          await api('/identity/logout','POST',{});
          sessionStorage.removeItem('wswy_role_token');
          location.assign('/grading/account.html');
        }catch(error){reportError(error);}
      };
      $('timed-workspace').hidden=false;await loadClass();
    }catch(e){$('timed-error').textContent=e.message||'加载失败';$('timed-gate').hidden=false;}
  }
  $('timed-files').onchange=preview;$('timed-references').onchange=preview;if(!english)$('timed-blank-paper').onchange=preview;
  $('timed-upload').onclick=upload;
  if(!english)$('timed-template-submit').onclick=submitTemplate;
  if(!english)$('timed-template-download').onclick=()=>downloadTemplate().catch(reportError);
  if(!english){
    const form=$('timed-search-form'), fieldset=$('query-fields'), toggle=$('more-filters');
    const updateFilters=()=>{
      const count=[...fieldset.querySelectorAll('input')].filter(el=>el.value.trim()).length;
      toggle.textContent=(fieldset.hidden?'更多筛选':'收起筛选')+(count?' · '+count:'');
      $('reset-filters').hidden=!count&&!$('timed-search-batch').value;
    };
    toggle.onclick=()=>{
      fieldset.hidden=!fieldset.hidden;
      toggle.setAttribute('aria-expanded',String(!fieldset.hidden));
      updateFilters();
    };
    form.addEventListener('input',updateFilters);
    form.addEventListener('submit',updateFilters);
    form.addEventListener('reset',()=>queueMicrotask(updateFilters));
    $('reset-filters').onclick=event=>{
      event.preventDefault();
      form.reset();
      form.requestSubmit();
    };
    const describeOptions=()=>{
      const declaration=$('timed-essay-submission');
      const choices=[declaration.value!=='auto'&&declaration.selectedOptions[0].textContent,
        $('timed-essay-reference').files.length&&'自定标准',$('timed-calibrate').checked&&'校准作答区'].filter(Boolean);
      $('options-state').textContent=choices.length?' · '+choices.join(' · '):'';
    };
    for(const id of ['timed-essay-reference','timed-essay-submission','timed-calibrate'])
      $(id).addEventListener('change',describeOptions);
  }
  $('timed-search-form').oninput=resetBatchReview;
  $('timed-search-form').onsubmit=event=>{event.preventDefault();state.searchPage=1;state.selectedBatches.clear();refresh().catch(reportError);};
  $('timed-search-prev').onclick=()=>{if(state.searchPage>1){state.searchPage--;refresh().catch(reportError);}};
  $('timed-search-next').onclick=()=>{if(state.searchPage*state.searchPageSize<state.searchTotal){state.searchPage++;refresh().catch(reportError);}};
  $('timed-search-jump').onclick=()=>{
    const input=$('timed-search-page-input'),page=Number(input.value);
    const maximum=Math.max(1,Math.ceil(state.searchTotal/state.searchPageSize));
    if(!Number.isInteger(page)||page<1||page>maximum){input.value=String(state.searchPage);notice('请输入 1 至 '+maximum+' 的查询页号');return;}
    if(page!==state.searchPage){state.searchPage=page;refresh().catch(reportError);}
  };
  $('timed-search-page-input').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();$('timed-search-jump').click();}};
  $('timed-delete-selected').onclick=()=>deleteGroups([...state.selectedBatches]).catch(reportError);
  if(english){
    const tools=$('english-tools-toggle');
    tools.onclick=()=>{
      const expanded=tools.getAttribute('aria-expanded')!=='true';
      tools.setAttribute('aria-expanded',String(expanded));
      sizeModalImage();
    };
    $('filter-toggle').onclick=()=>{
      const open=$('timed-search-form').hidden;
      toggleFilters(open);
      if(open)$('timed-search-batch').focus();
    };
    $('filter-clear').onclick=()=>{
      $('timed-search-form').reset();$('timed-search-form').requestSubmit();
    };
  }
  $('timed-detail-close').onclick=()=>{
    const id=state.detailGroupId;hideDetail();
    if(english){
      const trigger=[...$('timed-batches').querySelectorAll('button[data-group-id]')].find(b=>b.dataset.groupId===id);
      (trigger||$('filter-toggle')).focus();
    }
  };
  $('timed-jump-unit').onchange=()=>{
    const gallery=state.modalGallery,index=gallery.findIndex(p=>p.url===state.modalSourceUrl);
    const input=$('timed-jump-number'),byPage=$('timed-jump-unit').value==='page';
    input.setCustomValidity('');
    input.max=String(byPage?pageOffset(gallery,gallery.length):gallery.length);
    input.value=String(byPage?pageOffset(gallery,index)+state.column+1:index+1);
    input.focus();input.select();
  };
  $('timed-jump-number').oninput=event=>event.target.setCustomValidity('');
  $('timed-jump-number').onkeydown=event=>{
    if(event.key==='Enter'){event.preventDefault();jumpModalImage();}
  };
  $('timed-jump-go').onclick=jumpModalImage;
  $('timed-image-close').onclick=()=>$('timed-image-dialog').close();
  $('timed-image-left').onclick=()=>showImageRotation((state.modalRotation+270)%360);
  $('timed-image-half').onclick=()=>showImageRotation((state.modalRotation+180)%360);
  $('timed-image-right').onclick=()=>showImageRotation((state.modalRotation+90)%360);
  $('timed-image-reset').onclick=()=>showImageRotation(0);
  $('timed-edge-prev').onclick=$('timed-image-prev').onclick=()=>moveModalPage(-1);
  $('timed-edge-next').onclick=$('timed-image-next').onclick=()=>moveModalPage(1);
  document.addEventListener('keydown',handleImageKey);
  $('timed-image-zoom-in').onclick=()=>zoomModalImage(1.25);
  $('timed-image-zoom-out').onclick=()=>zoomModalImage(0.8);
  $('timed-image-fit').onclick=()=>{state.modalZoom=null;sizeModalImage();};
  const resizeViewer=()=>{if(state.modalImage)sizeModalImage();};
  if(typeof ResizeObserver==='function')new ResizeObserver(resizeViewer).observe($('timed-image-viewport'));
  else window.addEventListener('resize',resizeViewer);
  $('timed-image-large').onclick=event=>{
    if(!state.modalImage||!state.markTarget&&!state.inkTarget)return;
    const rect=event.currentTarget.getBoundingClientRect();
    const x=(event.clientX-rect.left)/rect.width,y=(event.clientY-rect.top)/rect.height;
    if(x<0||x>1||y<0||y>1)return;
    const crop=state.crop,point=originalImagePoint(x,y,(state.modalRotation+(crop?.rotation||0))%360);
    if(crop){point.x=crop.x+point.x*crop.w;point.y=crop.y+point.y*crop.h;}
    if(state.inkTarget){savePlacement(point);return;}
    state.markTarget(point.x,point.y);$('timed-image-dialog').close();
  };
  if($('timed-manual-dialog')){setupManual();setupMultiReview();}
  $('timed-image-dialog').onclose=()=>{
    if(english)$('english-tools-toggle').setAttribute('aria-expanded','false');
    if(state.manual){
      state.manual=null;$('timed-manual-bar').hidden=true;
      $('timed-manual-dialog').close();$('timed-manual-form').reset();$('timed-manual-result').replaceChildren();
    }
    if(state.modalUrl)URL.revokeObjectURL(state.modalUrl);
    state.modalRequest++;state.modalUrl=null;state.modalImage=null;state.modalSourceUrl=null;state.modalRotation=0;
    state.modalPhotoWidth=0;state.modalPhotoHeight=0;state.markTarget=null;
    clearInkControls();state.modalGallery=[];state.modalZoom=null;
    $('timed-image-large').width=1;$('timed-image-large').height=1;};
  start();
})();
