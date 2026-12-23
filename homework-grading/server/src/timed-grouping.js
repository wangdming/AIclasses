const invalid=message=>{throw Object.assign(new Error(message),{status:422});};

export function timedLargeJsonRequest(method,pathname){
  return method==='POST'&&
    /^\/api\/v1\/classes\/[0-9a-f-]{36}\/timed-homework\/(?:batches|grouping-jobs\/[0-9a-f-]{36}\/result)$/i.test(pathname);
}

export function inspectOcrManifest(files){
  if(!Array.isArray(files)||files.length<1||files.length>2000)invalid('请选择 1 至 2000 张作业照片或 PDF 页面');
  return files.map((file,index)=>{
    const fileName=String(file?.fileName||'').trim();
    if(!fileName||fileName.length>255||/[\x00-\x1f/\\]/.test(fileName)||
      file?.groupNo!==1||file?.sequenceNo!==index+1||
      !Number.isInteger(file?.size)||file.size<1||file.size>26214400||
      !/^[a-f0-9]{64}$/.test(file?.sha256||''))invalid('第 '+(index+1)+' 张作业文件清单无效');
    return {fileName,size:file.size,sha256:file.sha256,groupNo:1,sequenceNo:index+1};
  });
}

// A fixed blank paper can determine ownership boundaries without asking a model
// to list every photo. Accept only complete, strictly ordered page cycles that
// begin at printed page 1; uncertain geometry uses the existing model path.
export function groupTimedTemplatePages(pages,templatePages){
  if(!Array.isArray(pages)||!pages.length||!Number.isInteger(templatePages)||
    templatePages<1||templatePages>40)invalid('空白底稿分组证据不完整');
  const groups=[];let current=null,last=0;
  for(const [index,page] of pages.entries()){
    const number=page?.templatePage;
    if(page?.status!=='aligned'||!Number.isInteger(number)||number<1||number>templatePages)
      invalid(`第 ${index+1} 张照片未能可靠匹配空白底稿`);
    if(number===1){
      if(current)groups.push(current);
      current={pageIndices:[],confidence:.95,studentName:'',studentNumber:'',
        reason:'根据同版空白底稿的连续印刷页序分组；姓名和学号在逐份批改时识别',warning:''};
      last=0;
    }
    if(!current||number<=last||current.pageIndices.length>=12)
      invalid(`第 ${index+1} 张照片的印刷页序无法确定分组`);
    current.pageIndices.push(index+1);last=number;
  }
  if(current)groups.push(current);
  if(groups.flatMap(group=>group.pageIndices).length!==pages.length)
    invalid('空白底稿分组遗漏照片');
  return groups;
}

export function validateTimedWindow(raw,count){
  if(!Array.isArray(raw)||raw.length<1||raw.length>count)invalid('作业分组数量无效');
  const seen=new Set();
  const groups=raw.map((item,index)=>{
    const pages=item?.pageIndices;
    if(!Array.isArray(pages)||pages.length<1||pages.length>12)invalid('第 '+(index+1)+' 组页数无效');
    for(const page of pages){
      if(!Number.isInteger(page)||page<1||page>count||seen.has(page))invalid('作业分组照片编号重复或超出范围');
      seen.add(page);
    }
    if(typeof item.confidence!=='number'||item.confidence<0||item.confidence>1)invalid('分组置信度无效');
    return {pageIndices:pages,confidence:item.confidence,
      studentName:String(item.studentName||'').trim().slice(0,40),
      studentNumber:String(item.studentNumber||'').trim().slice(0,40),
      reason:String(item.reason||'').trim().slice(0,300),warning:String(item.warning||'').trim().slice(0,300)};
  });
  if(seen.size!==count)invalid('有作业照片未分组');
  return groups;
}

export function mergeTimedWindows(chunks,total){
  for(let a=0;a<chunks.length;a++)for(let b=a+1;b<chunks.length;b++){
    const first=chunks[a],second=chunks[b];
    const firstOwner=new Map(first.groups.flatMap((group,index)=>group.pageIndices.map(page=>[page+first.start,index])));
    const secondOwner=new Map(second.groups.flatMap((group,index)=>group.pageIndices.map(page=>[page+second.start,index])));
    const shared=[...firstOwner.keys()].filter(page=>secondOwner.has(page));
    for(let i=0;i<shared.length;i++)for(let j=i+1;j<shared.length;j++){
      const left=shared[i],right=shared[j];
      if((firstOwner.get(left)===firstOwner.get(right))!==
        (secondOwner.get(left)===secondOwner.get(right)))
        invalid('相邻照片段对学生作业归属判断不一致，请人工核对');
    }
  }
  const records=chunks.flatMap(chunk=>chunk.groups.map(group=>({...group,pageIndices:group.pageIndices.map(n=>n+chunk.start)})));
  const parent=records.map((_,i)=>i);
  const root=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
  const owner=new Map();
  for(const [index,group] of records.entries())for(const page of group.pageIndices){
    if(owner.has(page))parent[root(index)]=root(owner.get(page));else owner.set(page,index);
  }
  if(owner.size!==total)invalid('分段分组有照片遗漏');
  const components=new Map();
  for(const [index,group] of records.entries()){
    const id=root(index);if(!components.has(id))components.set(id,[]);components.get(id).push(group);
  }
  const merged=[];
  for(const candidates of components.values()){
    const pages=[...new Set(candidates.flatMap(x=>x.pageIndices))];
    if(pages.length>12)invalid('同一份作业超过 12 页或分组发生冲突，请人工核对');
    const names=[...new Set(candidates.map(x=>x.studentName).filter(Boolean))];
    const numbers=[...new Set(candidates.map(x=>x.studentNumber).filter(Boolean))];
    if(names.length>1||numbers.length>1)invalid('跨页识别的学生身份冲突，请人工核对');
    const edges=new Map(pages.map(page=>[page,new Set()]));
    const indegree=new Map(pages.map(page=>[page,0]));
    for(const group of candidates)for(let i=1;i<group.pageIndices.length;i++){
      const a=group.pageIndices[i-1],b=group.pageIndices[i];
      if(!edges.get(a).has(b)){edges.get(a).add(b);indegree.set(b,indegree.get(b)+1);}
    }
    const ordered=[];
    while(ordered.length<pages.length){
      const next=pages.filter(page=>!ordered.includes(page)&&indegree.get(page)===0).sort((a,b)=>a-b)[0];
      if(!next)invalid('作业页序识别冲突，请人工核对');
      ordered.push(next);for(const child of edges.get(next))indegree.set(child,indegree.get(child)-1);
    }
    merged.push({pageIndices:ordered,confidence:Math.min(...candidates.map(x=>x.confidence)),
      studentName:names[0]||'',studentNumber:numbers[0]||'',
      reason:candidates[0].reason,warning:candidates.map(x=>x.warning).filter(Boolean).join('；')});
  }
  merged.sort((a,b)=>Math.min(...a.pageIndices)-Math.min(...b.pageIndices));
  if(merged.some(group=>group.pageIndices.length>1&&group.confidence<0.65))
    invalid('部分多页作业的学生归属无法可靠判断，请人工核对');
  return merged;
}

// A spread is a physical sheet with two independently identified printed pages.
// A trailing, unpaired blank page remains missing. Never infer a zero score here.
export function verifyPairedGroups(groups,pairs,sourcePages,count){
  if(!Number.isInteger(sourcePages)||sourcePages<2||!Array.isArray(pairs)||pairs.length!==count||
    !Array.isArray(groups)||!groups.length)invalid('双页底稿证据不完整');
  let next=1;
  for(const group of groups){
    if(group.pageIndices.length!==Math.floor(sourcePages/2))invalid('双页试卷存在缺张或重复，需核对扫描顺序');
    for(const [i,n] of group.pageIndices.entries()){
      const item=pairs[n-1];
      if(n!==next++||item?.templatePage!==i+1||![0,90,180,270].includes(item.orientationDegrees)||
        item.logicalPages?.length!==2||item.logicalPages[0]!==2*i+1||item.logicalPages[1]!==2*i+2)
        invalid('第 '+n+' 张双页印刷页码或方向无效');
    }
  }
  if(next!==count+1)invalid('双页分组未覆盖全部照片');
}

export function pairedLayout(page,item){
  if(!item)return page;
  const rects=page?.viewRegions,angle=item.orientationDegrees;
  if(page?.pageMode!=='whole-v1'||!Array.isArray(rects)||rects.length!==2||
     ![0,90,180,270].includes(angle))invalid('双页版面与照片不符');
  const vertical=angle===90||angle===270;
  const centers=rects.map(r=>[r.x+r.w/2,r.y+r.h/2]);
  const axis=vertical?1:0;
  const delta=centers[1][axis]-centers[0][axis];
  if(!Number.isFinite(delta)||Math.abs(delta)<.2||
    Math.abs(delta)<=Math.abs(centers[1][1-axis]-centers[0][1-axis]))invalid('双页分隔与方向不符');
  const views=rects.map((r,sourcePanel)=>({...r,rotation:angle,sourcePanel}));
  if((delta<0)!==(angle===90||angle===180))views.reverse();
  return {...page,viewRegions:views,pairedSheet:{templatePage:item.templatePage,
    orientationDegrees:angle,logicalPages:[...item.logicalPages]}};
}

// An unpaired final page may contain an essay. A missing scan does not say
// anything about whether a student submitted that part on another sheet.
export function pairedMissingReview(report,rows){
  const alignment=report?.templateAlignment;
  if(alignment?.layout!=='paired_pages'||!report.missingPrintedPages?.length)return null;
  const warning='双页试卷缺少底稿对应照片，请核对是否另纸作答或漏扫。';
  for(const row of rows)if(row.isComposition){
    row.needsReview=true;
    row.answerNeedsReview=true;
    if(row.awardedScore===0||!Number.isFinite(row.awardedScore))row.awardedScore=null;
    row.basis=warning;
  }
  return {rows:[],complete:false,issues:[warning]};
}
