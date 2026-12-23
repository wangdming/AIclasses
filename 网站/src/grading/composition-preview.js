import {loadCompositionPhoto} from './composition-photo-state.js';

export function createCompositionPreview({feature,api,showPhoto,statusName,batchStatusName}) {
  const byId=id=>document.getElementById(id);
  const make=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
  const dialog=byId('batch-preview-dialog'),content=byId('batch-preview-content');
  let currentBatch=null,observer=null;
  const urls=[];

  function clearPhotos(){
    observer?.disconnect();observer=null;
    if(byId('photo-dialog').open)byId('photo-dialog').close();
    for(const url of urls)URL.revokeObjectURL(url);
    urls.length=0;
  }

  async function fetchPhoto(id,kind,batchId){
    const response=await (globalThis.WswyFiles?.request||fetch)((await feature.base())+`/composition-photos/${id}/${kind}`,{credentials:'same-origin',headers:feature.headers()});
    if(!response.ok)throw new Error('图片读取失败');
    const url=URL.createObjectURL(await response.blob());
    if(currentBatch!==batchId){URL.revokeObjectURL(url);throw new Error('预览已关闭');}
    urls.push(url);return url;
  }

  function loadPhoto(stage,batchId){
    if(stage.dataset.loaded)return;
    stage.dataset.loaded='1';
    const img=stage.querySelector('img'),state=stage.querySelector('.composition-image-state');
    const marked=img.dataset.marked==='1',id=img.dataset.photoId,button=stage.closest('button');
    loadCompositionPhoto({img,state,load:()=>fetchPhoto(id,marked?'marked-image':'thumbnail',batchId),isCurrent:()=>currentBatch===batchId,onReady:url=>{
      button.disabled=false;let fullUrl=marked?url:null;
      button.onclick=async()=>{try{button.disabled=true;fullUrl ||= await fetchPhoto(id,'image',batchId);if(currentBatch===batchId)showPhoto(fullUrl,img.alt);}catch{state.textContent='丢失';state.hidden=false;}finally{button.disabled=false;}};
    }});
  }

  function photoFigure(photo,notes,batchId,sourceKind){
    const figure=make('figure','composition-photo composition-preview-photo');
    if(notes.length)figure.classList.add('has-notes');
    const button=make('button','composition-photo-button');button.type='button';button.setAttribute('aria-label',`查看第 ${photo.pageOrder||photo.slotNo} 页${notes.length?'旁批图':'原图'}`);
    const stage=make('span','composition-image-stage'),img=make('img');
    img.alt=`作文第 ${photo.pageOrder||photo.slotNo} 页${notes.length?'旁批图':'原图'}`;img.dataset.photoId=photo.id;img.dataset.marked=notes.length?'1':'0';
    img.hidden=true;stage.append(img,make('span','composition-image-state','加载中'));button.disabled=true;
    button.append(stage);figure.append(button);
    const label=sourceKind==='pdf'?`PDF 第 ${photo.slotNo} 页`:`原照片 ${photo.slotNo}`;
    figure.append(make('figcaption','',photo.pageOrder?`作文第 ${photo.pageOrder} 页 · ${label}`:label));
    if(photo.status==='uploaded')observer?.observe(stage);
    return figure;
  }

  function evaluation(caseData){
    const section=make('section','composition-preview-evaluation');section.append(make('h4','','评价'));
    if(caseData.score){
      const score=caseData.score;
      section.append(make('p','composition-preview-score',`总分 ${score.total} / 40 · 内容 ${score.content}、结构 ${score.structure}、语言 ${score.language}、书写 ${score.handwriting}`));
    }
    section.append(make('p','',caseData.overallComment||'暂无评价；请查看当前状态并由教师复核。'));
    if(caseData.reviewedAt&&['teacher','system'].includes(caseData.reviewSource))section.append(make('small','',`${caseData.reviewSource==='teacher'?'教师':'系统'}已审定：${new Date(caseData.reviewedAt).toLocaleString('zh-CN')}`));
    return section;
  }

  function caseCard(caseData,batchId,sourceKind){
    const card=make('article','composition-preview-case');
    const head=make('div','composition-preview-case-head'),title=make('div');
    title.append(make('h3','',caseData.title),make('p','',`${caseData.studentName||'学生待核对'}${caseData.studentNumber?' · 学号 '+caseData.studentNumber:''} · ${statusName(caseData.status,caseData.reviewSource)}`));
    head.append(title,make('span','composition-preview-page-count',`${caseData.photos.length} 页`));card.append(head);
    const gallery=make('div','composition-photo-grid');
    for(const photo of caseData.photos)gallery.append(photoFigure(photo,caseData.annotations.filter(note=>note.photo_id===photo.id),batchId,sourceKind));
    card.append(gallery);
    const notes=make('section','composition-preview-notes');notes.append(make('h4','',`旁批 · ${caseData.annotations.length} 条`));
    if(!caseData.annotations.length)notes.append(make('p','composition-preview-empty','暂无旁批。'));
    for(const note of caseData.annotations){
      const row=make('div','composition-preview-note');
      const located=note.anchor?'已定位':'位置待核对';
      const number=caseData.annotations.filter(item=>item.photo_id===note.photo_id).indexOf(note)+1;
      row.append(make('strong','',`第 ${note.page_order} 页 · 旁批 ${number} · ${note.category} · ${located}`));
      if(note.quote)row.append(make('small','',`原句：${note.quote}`));
      row.append(make('p','',note.teacher_note??note.note));notes.append(row);
    }
    card.append(notes,evaluation(caseData));
    return card;
  }

  async function openPreview(batchId){
    const data=await api(`/composition-imports/${batchId}/preview`,{message:'正在读取整批预览…'});
    clearPhotos();currentBatch=batchId;content.replaceChildren();
    const source=data.batch.source_kind==='pdf'?'PDF':'多张照片';
    byId('batch-preview-title').textContent=`整批预览 · ${source}`;
    content.append(make('p','composition-preview-summary',`${data.summary.essayCount} 篇作文 · ${data.summary.photoCount} 张图片 · ${data.summary.annotationCount} 条旁批 · ${data.summary.evaluatedCount} 篇已有评价`));
    if(data.batch.source_name)content.append(make('p','composition-preview-source',`来源文件：${data.batch.source_name}`));
    observer=new IntersectionObserver(entries=>{
      for(const entry of entries)if(entry.isIntersecting){observer.unobserve(entry.target);loadPhoto(entry.target,batchId);}
    },{root:dialog,rootMargin:'300px'});
    if(!data.cases.length)content.append(make('p','composition-preview-empty',`当前批次${batchStatusName(data.batch.status)}，尚无可预览的作文分篇。`));
    for(const caseData of data.cases)content.append(caseCard(caseData,batchId,data.batch.source_kind));
    if(data.unassignedPhotos.length){
      const section=make('section','composition-preview-unassigned');section.append(make('h3','',`未归入作文的图片 · ${data.unassignedPhotos.length} 张`));
      section.append(make('p','',`这些图片仍单独保存在本批次中，可核对分篇结果。`));
      const gallery=make('div','composition-photo-grid');
      for(const photo of data.unassignedPhotos)gallery.append(photoFigure(photo,[],batchId,data.batch.source_kind));
      section.append(gallery);content.append(section);
    }
    if(!dialog.open)dialog.showModal();
  }

  byId('close-batch-preview').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{currentBatch=null;clearPhotos();content.replaceChildren();});
  return {openPreview};
}
