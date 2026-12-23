const $=id=>document.getElementById(id);
const feature=window.WswyTeacherFeature;
let homeworks=[],currentHomework=null,pages=[],currentPage=null,annotations=[],marks=[],editor=null,photoUrl=null,photoSource=null,toastTimer;
let markTool='select',selectedMarkId=null,draftMark=null,markGesture=null;
let busyCount=0,pageRequest=0;
const colors={error:'#df5550',warning:'#d5902b',praise:'#359173'};
function toast(message){const node=$('toast');node.textContent=message;node.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>node.classList.remove('show'),3500);}
async function withBusy(message,work){if(window.WswyUI?.isPageLoading())return work();busyCount++;$('busy-text').textContent=message;if(!$('busy-overlay').open)$('busy-overlay').showModal();const start=Date.now();try{return await work();}finally{const wait=180-(Date.now()-start);if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));busyCount=Math.max(0,busyCount-1);if(!busyCount&&$('busy-overlay').open)$('busy-overlay').close();}}
async function api(path,options={}){
  const {silent=false,loadingMessage,classId,...fetchOptions}=options;
  const work=async()=>{const response=await (globalThis.WswyFiles?.request||fetch)((await feature.base(classId))+path,{credentials:'same-origin',...fetchOptions,headers:{...(fetchOptions.body instanceof FormData?{}:{'Content-Type':'application/json'}),...feature.headers(),...fetchOptions.headers}});
    if(!response.ok){let data={};try{data=await response.json();}catch{}throw new Error(data.error||'请求失败（'+response.status+'）');}
    return response.headers.get('content-type')?.includes('application/json')?response.json():response.blob();};
  return silent?work():withBusy(loadingMessage||(fetchOptions.method&&fetchOptions.method!=='GET'?'正在保存…':'正在加载…'),work);
}
const json=(method,body)=>({method,body:JSON.stringify(body)});
async function showWorkspace(){ $('login').hidden=true;$('workspace').hidden=false;$('logout').hidden=false;await loadHomeworks();}
async function loadHomeworks(select=currentHomework?.id){
  homeworks=await api('/homeworks');$('homework-count').textContent=homeworks.length+' 份';
  const list=$('homework-list');list.replaceChildren();
  for(const hw of homeworks){
    const button=document.createElement('button');button.className='homework-item'+(hw.id===select?' active':'');
    const strong=document.createElement('strong');strong.textContent=hw.title;
    const small=document.createElement('small');small.textContent=hw.subject+(hw.grade_level?' · '+hw.grade_level:'')+' · '+hw.page_count+' 页';
    button.append(strong,small);button.onclick=()=>selectHomework(hw.id);list.append(button);
  }
  if(select&&homeworks.some(x=>x.id===select))await selectHomework(select);
  else if(homeworks.length)await selectHomework(homeworks[0].id);
  else{$('page-list').replaceChildren();$('empty').hidden=false;$('detail').hidden=true;}
}
async function selectHomework(id){
  currentHomework=homeworks.find(x=>x.id===id);
  document.querySelectorAll('.homework-item').forEach((b,i)=>b.classList.toggle('active',homeworks[i]?.id===id));
  pages=await api('/homeworks/'+id+'/pages');
  const list=$('page-list');list.replaceChildren();
  pages.forEach((page,i)=>{const b=document.createElement('button');b.className='page-item'+(currentPage?.id===page.id?' active':'');b.textContent='第 '+(i+1)+' 页 · '+(page.reviewed_at?'教师已审核':page.status==='processing'?'等待服务器 Agent':page.status==='graded'?'批改已生成，待核对':page.status==='failed'?'处理失败':'尚未批改');b.onclick=()=>selectPage(page.id);list.append(b);});
  if(pages.length)await selectPage(pages.find(x=>x.id===currentPage?.id)?.id||pages[0].id);
  else{currentPage=null;$('empty').hidden=false;$('detail').hidden=true;}
}
async function selectPage(id,{silent=false}={}){const request=++pageRequest;
  const work=async()=>{const result=await api('/pages/'+id,{silent:true});if(request!==pageRequest)return;
  currentPage=result.page;annotations=result.annotations;marks=result.marks||[];selectedMarkId=null;
  $('empty').hidden=true;$('detail').hidden=false;
  $('page-title').textContent=currentHomework.title+' · 第 '+(pages.findIndex(x=>x.id===id)+1)+' 页';
  const hasManualResult=annotations.some(a=>a.status!=='deleted'&&a.source==='human')||marks.length>0;
  $('page-state').textContent=currentPage.reviewed_at?'教师已审核':currentPage.status==='processing'?'等待服务器 Agent':currentPage.status==='graded'?'批改结果已生成，待教师核对':hasManualResult?'手工批改已生成，待教师核对':currentPage.status==='failed'?'AI 处理失败':'尚未批改';
  $('page-meta').textContent=currentPage.width+' × '+currentPage.height+' px · '+annotations.length+' 条旁批 · '+marks.length+' 处图形标记'+(currentPage.error_message?' · '+currentPage.error_message:'');
  $('overall-comment').value=currentPage.overall_comment||'';
  const lines=Array.isArray(currentPage.ocr_lines)?currentPage.ocr_lines:[];
  $('ocr-count').textContent='（'+lines.length+' 行）';
  $('ocr-lines').replaceChildren();
  lines.forEach((line,i)=>{const p=document.createElement('p');p.textContent=(i+1)+'. '+line.text+' · 置信度 '+Math.round(line.confidence*100)+'%';$('ocr-lines').append(p);});
  $('confirm-page').disabled=(currentPage.status!=='graded'&&!hasManualResult)||annotations.some(a=>a.status==='ai_draft');
  $('ai-grade').disabled=currentPage.status==='processing';
  $('rotate-left').disabled=currentPage.status==='processing';$('rotate-right').disabled=currentPage.status==='processing';
  const img=$('photo');
  if(!silent||!img.complete||!img.naturalWidth||photoSource!==currentPage.imageUrl){
    if(photoUrl?.startsWith('blob:'))URL.revokeObjectURL(photoUrl);
    const image=await api('/pages/'+id+'/image',{silent:true});
    const url=URL.createObjectURL(image);photoUrl=url;photoSource=currentPage.imageUrl;
    await new Promise((resolve,reject)=>{const probe=new Image();const timer=setTimeout(()=>{probe.onload=null;probe.onerror=null;reject(new Error('照片加载超时，请重试'));},30000);
      probe.onload=()=>{clearTimeout(timer);resolve();};probe.onerror=()=>{clearTimeout(timer);reject(new Error('照片加载失败，请重试'));};probe.src=url;});
    if(request===pageRequest){img.src=url;await img.decode();}
  }
  if(request!==pageRequest)return;renderBoard();
  document.querySelectorAll('.page-item').forEach((b,i)=>b.classList.toggle('active',pages[i]?.id===id));
  if(currentPage.status==='processing')setTimeout(()=>{if(currentPage?.id===id)selectPage(id,{silent:true}).catch(e=>toast(e.message));},3000);
  };return silent?work():withBusy('正在加载照片…',work);
}
function renderBoard(){
  if(!currentPage||!$('photo').complete||!$('photo').naturalWidth)return;
  const width=$('photo').clientWidth,height=$('photo').clientHeight;
  $('photo-wrap').style.height=height+'px';
  const anchors=$('anchors'),notes=$('notes');anchors.replaceChildren();notes.replaceChildren();
  const sorted=annotations.slice().sort((a,b)=>a.anchor.y-b.anchor.y||a.index-b.index);
  const cardMap=new Map(),occupied=sorted.map(({anchor:a})=>({x:(a.x+a.w)*width-14,y:a.y*height-14,w:28,h:28}));
  for(const a of sorted){
    const anchor=document.createElement('div');anchor.className='anchor sev-'+a.severity;anchor.dataset.id=a.id;
    setAnchorStyle(anchor,a.anchor,width,height);
    const center=answerInk?.inkCenter(a.anchor,width,height);
    if(center&&(a.suggestion||a.note)){
      const label=answerInk.noteLayout(center.x,center.y,32,a.suggestion||a.note,width,height,occupied);
      const inline=document.createElement('span');inline.textContent=label.text;
      Object.assign(inline.style,{position:'absolute',left:(label.x-a.anchor.x*width)+'px',
        top:(label.y-label.font-a.anchor.y*height)+'px',whiteSpace:'nowrap',color:answerInk.inkRed,
        fontSize:label.font+'px',lineHeight:'1.2',textShadow:'0 0 2px white',pointerEvents:'none'});
      anchor.append(inline);
    }
    const badge=document.createElement('span');badge.className='badge';badge.textContent=a.index;anchor.append(badge);
    anchor.addEventListener('pointerdown',event=>startDrag(event,a,anchor,width,height));anchors.append(anchor);
    const card=document.createElement('article');card.className='note-card sev-'+a.severity;card.dataset.id=a.id;
    const head=document.createElement('div');head.className='note-head';
    const idx=document.createElement('span');idx.className='note-index';idx.textContent=a.index;
    const category=document.createElement('span');category.className='tag';category.textContent=a.category;
    head.append(idx,category);
    if(a.status==='ai_draft'){const draft=document.createElement('b');draft.className='note-draft';draft.textContent='AI 待确认';head.append(draft);}
    if(a.status==='confirmed'){const confirmed=document.createElement('b');confirmed.textContent='已确认';head.append(confirmed);}
    const paragraph=document.createElement('p');paragraph.textContent=a.note;
    const actions=document.createElement('div');actions.className='note-actions';
    if(a.status==='ai_draft'){const confirm=document.createElement('button');confirm.textContent='✓ 确认';confirm.onclick=()=>mutateAnnotation(a.id,json('PATCH',{status:'confirmed'}));actions.append(confirm);}
    const edit=document.createElement('button');edit.textContent='编辑';edit.onclick=()=>openEditor(a);actions.append(edit);
    const del=document.createElement('button');del.className='delete';del.textContent='删除';del.onclick=()=>deleteAnnotation(a.id);actions.append(del);
    card.append(head,paragraph);
    if(a.quote){const quote=document.createElement('small');quote.textContent='原文：'+a.quote;card.append(quote);}
    if(a.suggestion){const suggestion=document.createElement('small');suggestion.textContent='建议：'+a.suggestion;card.append(suggestion);}
    card.append(actions);notes.append(card);cardMap.set(a.id,card);
  }
  let bottom=10;
  for(const a of sorted){const card=cardMap.get(a.id);const top=Math.max(10,bottom,a.anchor.y*height-card.offsetHeight/2);card.style.top=top+'px';bottom=top+card.offsetHeight+12;}
  $('board').style.height=Math.max(height,bottom+10)+'px';
  renderMarks();
  requestAnimationFrame(drawLeaders);
}
function setAnchorStyle(el,a,w,h){Object.assign(el.style,{left:(a.x*w)+'px',top:(a.y*h)+'px',width:(a.w*w)+'px',height:(a.h*h)+'px'});}
const svgNS='http://www.w3.org/2000/svg';
const clamp01=n=>Math.max(0,Math.min(1,n));
let answerInk;
import('./answer-ink.js').then(ink=>{answerInk=ink;if(currentPage)renderBoard();});
const markName={pen:'自由画笔',wave:'波浪线',line:'横线',double:'双横线',circle:'圈选',check:'对勾',partial:'半对',cross:'叉号',caret:'插入号',strike:'删除线'};
function svgNode(name,attributes={}){const node=document.createElementNS(svgNS,name);for(const [key,value] of Object.entries(attributes))node.setAttribute(key,String(value));return node;}
function markPath(kind,g,w,h){
  if(kind==='pen'){
    const first=g.points[0],rest=g.points.slice(1);
    return `M ${first[0]*w} ${first[1]*h} `+(rest.length?rest.map(([x,y])=>`L ${x*w} ${y*h}`).join(' '):`L ${first[0]*w+.01} ${first[1]*h}`);
  }
  const x1=g.x1*w,y1=g.y1*h,x2=g.x2*w,y2=g.y2*h,dx=x2-x1,dy=y2-y1,length=Math.max(1,Math.hypot(dx,dy)),nx=-dy/length,ny=dx/length;
  const line=(a,b,c,d)=>`M ${a} ${b} L ${c} ${d}`;
  if(kind==='line'||kind==='strike')return line(x1,y1,x2,y2);
  if(kind==='double')return line(x1-2*nx,y1-2*ny,x2-2*nx,y2-2*ny)+' '+line(x1+2*nx,y1+2*ny,x2+2*nx,y2+2*ny);
  if(kind==='wave'){let d=`M ${x1} ${y1}`;const steps=Math.max(12,Math.ceil(length/2.5)),period=12,amp=3.2;
    for(let i=1;i<=steps;i++){const t=i/steps,a=Math.sin(t*length/period*2*Math.PI)*amp;d+=` L ${x1+dx*t+nx*a} ${y1+dy*t+ny*a}`;}return d;}
  const left=Math.min(x1,x2),right=Math.max(x1,x2),top=Math.min(y1,y2),bottom=Math.max(y1,y2),bw=Math.max(3,right-left),bh=Math.max(3,bottom-top);
  if(kind==='circle'){const cx=(left+right)/2,cy=(top+bottom)/2,rx=bw/2,ry=bh/2;return `M ${cx+rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx-rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx+rx} ${cy}`;}
  if(['check','partial','cross'].includes(kind))return '';
  return `M ${left} ${bottom} L ${left+bw*.5} ${top} L ${right} ${bottom}`;
}
function markPoint(event){const rect=$('marks-layer').getBoundingClientRect();return {x:clamp01((event.clientX-rect.left)/rect.width),y:clamp01((event.clientY-rect.top)/rect.height)};}
function renderMarks(){
  const svg=$('marks-layer'),w=$('photo').clientWidth,h=$('photo').clientHeight;if(!w||!h)return;
  svg.setAttribute('viewBox',`0 0 ${w} ${h}`);svg.replaceChildren();svg.classList.toggle('select-mode',markTool==='select');
  for(const mark of [...marks,...(draftMark?[draftMark]:[])]){
    const d=markPath(mark.kind,mark.geometry,w,h),group=svgNode('g',{'aria-label':markName[mark.kind]});
    const g=mark.geometry,glyph=answerInk?.manualGlyph(mark.kind,Math.min(g.x1,g.x2)*w,Math.min(g.y1,g.y2)*h,
      Math.abs(g.x1-g.x2)*w,Math.abs(g.y1-g.y2)*h);
    const shape=glyph?{d:glyph.path,transform:'translate('+glyph.x+' '+glyph.y+') scale('+glyph.scale+')'}:{d};
    const visible=svgNode('path',{...shape,fill:'none',stroke:glyph?answerInk.inkRed:mark.color,'stroke-width':glyph?glyph.stroke:mark.kind==='pen'?Math.max(1,mark.geometry.size*Math.min(w,h)):mark.kind==='wave'?2.8:2.6,'stroke-linecap':'round','stroke-linejoin':'round',class:'mark-visible'+(mark.id===selectedMarkId?' mark-selected':'')});group.append(visible);
    if(mark.id){const hit=svgNode('path',{...shape,fill:'none',stroke:'transparent','stroke-width':glyph?22/glyph.scale:22,'stroke-linecap':'round',class:'mark-hit'});hit.addEventListener('pointerdown',event=>{if(markTool==='select'){event.stopPropagation();startMarkGesture(event,{mode:'move',id:mark.id});}});group.append(hit);}
    svg.append(group);
    if(mark.id===selectedMarkId&&markTool==='select'&&mark.kind!=='pen'){
      for(const endpoint of [1,2]){const g=mark.geometry,handle=svgNode('circle',{cx:g['x'+endpoint]*w,cy:g['y'+endpoint]*h,r:8,class:'mark-handle'});
        handle.addEventListener('pointerdown',event=>{event.stopPropagation();startMarkGesture(event,{mode:'handle',id:mark.id,endpoint});});svg.append(handle);}
    }
  }
  $('delete-mark').disabled=!selectedMarkId;
}
function startMarkGesture(event,gesture){
  if(!currentPage)return;event.preventDefault();const p=markPoint(event);
  markGesture={...gesture,pointerId:event.pointerId,start:p,moved:false,original:gesture.id?JSON.parse(JSON.stringify(marks.find(x=>x.id===gesture.id)?.geometry)):null};
  if(gesture.id)selectedMarkId=gesture.id;
  if(gesture.mode==='draw')draftMark={kind:markTool,color:$('mark-color').value,geometry:markTool==='pen'?{points:[[p.x,p.y]],size:Number($('pen-size').value)/Math.min($('photo').clientWidth,$('photo').clientHeight)}:{x1:p.x,y1:p.y,x2:p.x,y2:p.y}};
  $('marks-layer').setPointerCapture(event.pointerId);renderMarks();
}
const markLayer=$('marks-layer');
markLayer.addEventListener('pointerdown',event=>{if(markTool==='select'&&event.target!==markLayer&&event.target.tagName.toLowerCase()!=='g')return;startMarkGesture(event,{mode:markTool==='select'?'blank':'draw'});});
markLayer.addEventListener('pointermove',event=>{
  const gesture=markGesture;if(!gesture||gesture.pointerId!==event.pointerId)return;
  const p=markPoint(event),dx=p.x-gesture.start.x,dy=p.y-gesture.start.y;
  if(Math.hypot(dx*$('photo').clientWidth,dy*$('photo').clientHeight)>3)gesture.moved=true;
  if(gesture.mode==='draw'){
    if(draftMark.kind==='pen'){
      const points=draftMark.geometry.points,[x,y]=points[points.length-1];
      if(points.length<1200&&Math.hypot((p.x-x)*$('photo').clientWidth,(p.y-y)*$('photo').clientHeight)>1.5)points.push([p.x,p.y]);
      draftMark.geometry.x2=p.x;draftMark.geometry.y2=p.y;
    }else{draftMark.geometry.x2=p.x;draftMark.geometry.y2=p.y;}
    renderMarks();return;
  }
  if(gesture.mode==='blank')return;
  const row=marks.find(x=>x.id===gesture.id);if(!row)return;
  if(gesture.mode==='handle'){row.geometry={...gesture.original,['x'+gesture.endpoint]:p.x,['y'+gesture.endpoint]:p.y};}
  else {const g=gesture.original,coords=g.points||[[g.x1,g.y1],[g.x2,g.y2]],minX=Math.min(...coords.map(v=>v[0])),maxX=Math.max(...coords.map(v=>v[0])),minY=Math.min(...coords.map(v=>v[1])),maxY=Math.max(...coords.map(v=>v[1]));
    const moveX=Math.max(-minX,Math.min(1-maxX,dx)),moveY=Math.max(-minY,Math.min(1-maxY,dy));row.geometry={...g,x1:g.x1+moveX,y1:g.y1+moveY,x2:g.x2+moveX,y2:g.y2+moveY,...(g.points?{points:g.points.map(([x,y])=>[x+moveX,y+moveY])}:{})};}
  renderMarks();
});
markLayer.addEventListener('pointerup',async event=>{
  const gesture=markGesture;if(!gesture||gesture.pointerId!==event.pointerId)return;markGesture=null;
  try{
    if(gesture.mode==='blank'){
      if(!gesture.moved){const p=gesture.start,w=.08,h=.035;openEditor(null,{x:Math.max(0,Math.min(1-w,p.x-w/2)),y:Math.max(0,Math.min(1-h,p.y-h/2)),w,h});}return;
    }
    if(gesture.mode==='draw'){
      const pending=draftMark;draftMark=null;if(!gesture.moved&&pending.kind!=='pen'){renderMarks();return;}
      const saved=await api('/pages/'+currentPage.id+'/marks',json('POST',pending));marks.push(saved);selectedMarkId=saved.id;toast(markName[saved.kind]+'已保存');renderMarks();return;
    }
    if(!gesture.moved)return;
    const row=marks.find(x=>x.id===gesture.id);if(!row)return;
    await api('/marks/'+row.id,json('PATCH',{geometry:row.geometry}));toast('标记位置已保存');
  }catch(e){const row=marks.find(x=>x.id===gesture.id);if(row&&gesture.original)row.geometry=gesture.original;toast(e.message);}finally{renderMarks();}
});
markLayer.addEventListener('pointercancel',()=>{if(markGesture?.id){const row=marks.find(x=>x.id===markGesture.id);if(row)row.geometry=markGesture.original;}markGesture=null;draftMark=null;renderMarks();});
document.querySelectorAll('.mark-tool').forEach(button=>button.onclick=()=>{
  markTool=button.dataset.kind;selectedMarkId=null;document.querySelectorAll('.mark-tool').forEach(b=>{b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button));});
  $('mark-tip').textContent=markTool==='select'?'点击照片可加旁批；点击标记可移动，线条可拖动两端。':markTool==='pen'?'在照片上按住并移动，可自由画线或写字；选取一笔可移动或删除。':`在照片上按住并拖动，绘制${markName[markTool]}；拖得越长，标记越长。`;renderMarks();
});
$('delete-mark').onclick=async()=>{if(!selectedMarkId||!confirm('删除选中的图形标记？'))return;try{await api('/marks/'+selectedMarkId,{method:'DELETE',loadingMessage:'正在删除标记…'});marks=marks.filter(x=>x.id!==selectedMarkId);selectedMarkId=null;renderMarks();toast('图形标记已删除');}catch(e){toast(e.message);}};
function drawLeaders(){
  if(!currentPage)return;
  const board=$('board'),svg=$('leaders'),width=board.clientWidth,height=board.clientHeight,photoW=$('photo').clientWidth;
  svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.replaceChildren();
  for(const a of annotations){
    const card=$('notes').querySelector('[data-id="'+a.id+'"]');if(!card)continue;
    const startX=(a.anchor.x+a.anchor.w)*photoW,startY=(a.anchor.y+a.anchor.h/2)*$('photo').clientHeight;
    const endX=$('notes').offsetLeft+card.offsetLeft,endY=card.offsetTop+Math.min(36,card.offsetHeight/2);
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',`M ${startX} ${startY} L ${photoW+12} ${startY} L ${photoW+12} ${endY} L ${endX} ${endY}`);
    path.setAttribute('fill','none');path.setAttribute('stroke',colors[a.severity]);path.setAttribute('stroke-width','1.6');path.setAttribute('opacity','.75');svg.append(path);
  }
}
function startDrag(event,a,element,w,h){
  event.preventDefault();event.stopPropagation();
  const startX=event.clientX,startY=event.clientY,original={...a.anchor};let moved=false;
  element.setPointerCapture(event.pointerId);
  element.onpointermove=e=>{const dx=e.clientX-startX,dy=e.clientY-startY;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;
    a.anchor={...original,x:Math.max(0,Math.min(1-original.w,original.x+dx/w)),y:Math.max(0,Math.min(1-original.h,original.y+dy/h))};
    setAnchorStyle(element,a.anchor,w,h);drawLeaders();};
  element.onpointerup=async()=>{element.onpointermove=null;element.onpointerup=null;
    if(!moved){openEditor(a);return;}
    try{await api('/annotations/'+a.id,json('PATCH',{anchor:a.anchor}));toast('锚点位置已保存');renderBoard();}
    catch(e){a.anchor=original;renderBoard();toast(e.message);}
  };
}
function openEditor(a=null,anchor=null){
  editor={id:a?.id||null,anchor:anchor||a?.anchor,source:a?.source||'human'};
  $('dialog-title').textContent=a?'编辑第 '+a.index+' 条旁批':'添加旁批';
  $('note-text').value=a?.note||'';$('note-category').value=a?.category||'错字';$('note-severity').value=a?.severity||'error';
  $('note-quote').value=a?.quote||'';$('note-suggestion').value=a?.suggestion||'';
  setReasonOptions($('note-reason'),a?.source==='ai'?[['','请选择修改原因'],['ocr_error','文字识别有误'],['judgment_error','判断有误'],['location_error','定位有误'],['wording','措辞或教学表达调整'],['duplicate','重复建议'],['other','其他']]:[['','请选择原因'],['ai_missed','AI 漏检，我补充了批注'],['teacher_supplement','教师主动补充'],['other','其他']]);
  $('note-reason').required=a?.source==='ai';$('note-reason-detail').value='';
  $('delete-note').hidden=!a;$('note-dialog').showModal();$('note-text').focus();
}
function setReasonOptions(select,options){select.replaceChildren(...options.map(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;return option;}));}
async function mutateAnnotation(id,options){try{await api('/annotations/'+id,options);await selectPage(currentPage.id);toast('旁批已更新');}catch(e){toast(e.message);}}
async function deleteAnnotation(id){const row=annotations.find(a=>a.id===id);if(!row)return;
  setReasonOptions($('delete-reason'),row.source==='ai'?[['','请选择删除原因'],['ocr_error','文字识别有误'],['judgment_error','判断有误'],['location_error','定位有误'],['duplicate','重复建议'],['wording','表述不适合'],['other','其他']]:[['','请选择删除原因'],['other','不再需要'],['duplicate','重复'],['teacher_supplement','重新整理批注']]);
  $('delete-reason-detail').value='';const dialog=$('delete-dialog');dialog.showModal();
  const reason=await new Promise(resolve=>{const cancel=event=>{event?.preventDefault();cleanup();dialog.close();resolve(null);};const submit=event=>{event.preventDefault();const value={reasonCode:$('delete-reason').value,reasonNote:$('delete-reason-detail').value};cleanup();dialog.close();resolve(value);};
    const cleanup=()=>{$('delete-form').removeEventListener('submit',submit);$('delete-cancel').removeEventListener('click',cancel);$('delete-back').removeEventListener('click',cancel);dialog.removeEventListener('cancel',cancel);};
    $('delete-form').addEventListener('submit',submit);$('delete-cancel').addEventListener('click',cancel);$('delete-back').addEventListener('click',cancel);dialog.addEventListener('cancel',cancel);});
  if(reason)await mutateAnnotation(id,{...json('DELETE',reason),loadingMessage:'正在删除旁批…'});}
$('photo').onclick=event=>{if(!currentPage)return;const rect=event.target.getBoundingClientRect(),x=(event.clientX-rect.left)/rect.width,y=(event.clientY-rect.top)/rect.height;
  const w=Math.min(.085,60/rect.width),h=Math.min(.035,30/rect.height);
  openEditor(null,{x:Math.max(0,Math.min(1-w,x-w/2)),y:Math.max(0,Math.min(1-h,y-h/2)),w,h});};
$('add-note').onclick=()=>openEditor(null,{x:.45,y:.45,w:.08,h:.035});
async function rotatePhoto(direction){if(!currentPage)return;try{await api('/pages/'+currentPage.id+'/rotate',{...json('POST',{direction}),loadingMessage:'正在旋转照片…'});await selectPage(currentPage.id);toast('照片及已有批注已旋转');}catch(e){toast(e.message);}}
$('rotate-left').onclick=()=>rotatePhoto('ccw');$('rotate-right').onclick=()=>rotatePhoto('cw');
$('note-form').onsubmit=async event=>{event.preventDefault();const body={anchor:editor.anchor,note:$('note-text').value,category:$('note-category').value,severity:$('note-severity').value,quote:$('note-quote').value,suggestion:$('note-suggestion').value};
  body.reasonCode=$('note-reason').value||null;body.reasonNote=$('note-reason-detail').value;
  $('note-dialog').close();try{await api(editor.id?'/annotations/'+editor.id:'/pages/'+currentPage.id+'/annotations',json(editor.id?'PATCH':'POST',body));await selectPage(currentPage.id);toast('旁批已保存');}catch(e){$('note-dialog').showModal();toast(e.message);}};
$('delete-note').onclick=()=>{const id=editor.id;$('note-dialog').close();deleteAnnotation(id);};
$('close-dialog').onclick=()=>$('note-dialog').close();$('close-new').onclick=()=>$('new-dialog').close();
const subjectNames={chinese:'语文',math:'数学',english:'英语'};
const yesterday=()=>{const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(Date.now()-86400000));const part=type=>parts.find(item=>item.type===type)?.value;return `${part('year')}-${part('month')}-${part('day')}`;};
let autoHomeworkTitle=true;
function fillHomeworkTitle(){if(autoHomeworkTitle)$('new-title').value=$('new-subject').value?$('new-subject').value+yesterday():'';}
$('new-title').addEventListener('input',()=>{autoHomeworkTitle=false;});
$('new-subject').addEventListener('change',fillHomeworkTitle);
$('new-homework').onclick=async()=>{try{
  const context=await feature.ready,subjects=[...new Set(context.session.user.teacherSubjects||[])].filter(code=>subjectNames[code]);
  if(!subjects.length)throw new Error('教师账号尚未设置负责科目');
  $('new-form').reset();const subject=$('new-subject'),klass=$('new-class');subject.replaceChildren();klass.replaceChildren();
  if(subjects.length>1){const placeholder=new Option('请选择科目','');placeholder.disabled=true;subject.append(placeholder);}
  for(const code of subjects)subject.append(new Option(subjectNames[code],subjectNames[code]));
  subject.value=subjects.length===1?subjectNames[subjects[0]]:'';
  for(const item of context.classes){const grade=context.grades.find(g=>g.id===item.grade_id);klass.append(new Option(`${grade?.name||''} · ${item.name}`,item.id));}
  klass.value=context.classId;autoHomeworkTitle=true;fillHomeworkTitle();$('new-dialog').showModal();
}catch(error){toast(error.message);}};
$('new-form').onsubmit=async event=>{event.preventDefault();const classId=$('new-class').value;$('new-dialog').close();try{const hw=await api('/homeworks',{...json('POST',{title:$('new-title').value,subject:$('new-subject').value,assignmentPrompt:$('new-prompt').value,rubric:$('new-rubric').value}),classId});await feature.setClassId(classId);$('new-form').reset();await loadHomeworks(hw.id);toast('作业已创建，请上传照片');}catch(e){$('new-dialog').showModal();toast(e.message);}};
$('file-input').onchange=async event=>{const file=event.target.files?.[0];if(!file||!currentHomework)return toast('请先新建或选择一份作业');const form=new FormData();form.append('file',file);
  try{const page=await api('/homeworks/'+currentHomework.id+'/pages',{method:'POST',body:form,loadingMessage:'正在上传照片…'});currentPage=page;await loadHomeworks(currentHomework.id);toast('照片已上传，可开始旁批');}catch(e){toast(e.message);}finally{event.target.value='';}};
$('save-overall').onclick=async()=>{try{await api('/pages/'+currentPage.id,json('PATCH',{overallComment:$('overall-comment').value}));toast('总评已保存');}catch(e){toast(e.message);}};
$('confirm-page').onclick=async()=>{try{await api('/pages/'+currentPage.id+'/confirm',json('POST',{}));await selectPage(currentPage.id);toast('本页已由教师审核');}catch(e){toast(e.message);}};
$('ai-grade').onclick=async()=>{if(!confirm('确认已取得学生数据处理授权，并已去除照片中的姓名、班级等可识别信息？继续后照片将发送到已配置的 AI 服务。'))return;
  try{await api('/pages/'+currentPage.id+'/regrade',{...json('POST',{authorizationConfirmed:true}),loadingMessage:'正在提交 AI 任务…'});await selectPage(currentPage.id);toast('AI 正在生成待核对建议');}catch(e){toast(e.message);}};
$('export').onclick=async()=>{try{const blob=await api('/pages/'+currentPage.id+'/export',{loadingMessage:'正在生成旁批图片…'});const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='旁批-'+currentHomework.title+'-第'+(pages.findIndex(x=>x.id===currentPage.id)+1)+'页.png';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}catch(e){toast(e.message);}};
$('logout').onclick=()=>feature.logout();
new ResizeObserver(()=>{if(!$('detail').hidden)renderBoard();}).observe($('board-scroll'));
$('busy-overlay').addEventListener('cancel',event=>event.preventDefault());
feature.ready.then(showWorkspace).catch(error=>feature.showError(error));
