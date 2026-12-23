export function importWindows(total,maxTotal=150){
  if(!Number.isInteger(total)||total<1||total>maxTotal)throw new Error('照片数量须为 1 到 '+maxTotal);
  const windows=[];
  for(let start=0;start<total;start+=16){
    const count=Math.min(20,total-start);
    windows.push({start,count});
    if(start+count===total)break;
  }
  return windows;
}

export function mergeImportWindows(chunks,total){
  const records=chunks.flatMap(chunk=>chunk.groups.map(group=>({...group,pageIndices:group.pageIndices.map(i=>i+chunk.start)})));
  const parent=records.map((_,i)=>i);
  const root=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
  const unite=(a,b)=>{const x=root(a),y=root(b);if(x!==y)parent[y]=x;};
  const owner=new Map();
  for(const [i,group] of records.entries())for(const page of group.pageIndices){if(owner.has(page))unite(i,owner.get(page));else owner.set(page,i);}
  if(owner.size!==total)throw new Error('分段结果有照片遗漏');
  const components=new Map();
  for(let i=0;i<records.length;i++){const r=root(i);if(!components.has(r))components.set(r,[]);components.get(r).push(records[i]);}
  const merged=[];
  for(const candidates of components.values()){
    const pages=[...new Set(candidates.flatMap(g=>g.pageIndices))].sort((a,b)=>a-b);
    if(pages.length>8){for(const page of pages)merged.push({pageIndices:[page],title:'',confidence:0,isEssay:true,studentName:'',studentNumber:'',completion:'uncertain',failureReason:'跨分段分组超过 8 页，无法确认归属，请人工核对。',reason:'分段结果冲突',warning:'此照片未自动润色。'});continue;}
    const full=candidates.filter(g=>g.pageIndices.length===pages.length&&g.pageIndices.every(p=>pages.includes(p))).sort((a,b)=>b.confidence-a.confidence);
    const chosen=full[0]||candidates.sort((a,b)=>b.pageIndices.length-a.pageIndices.length||b.confidence-a.confidence)[0];
    const names=[...new Set(candidates.map(g=>g.studentName).filter(Boolean))];
    const titles=[...new Set(candidates.map(g=>g.title).filter(Boolean))];
    const essayKinds=[...new Set(candidates.map(g=>g.isEssay))];
    const conflict=names.length>1||titles.length>1||essayKinds.length>1;
    const complete=chosen.isEssay&&!!full.length&&!conflict&&chosen.completion==='complete';
    const reason=conflict?'跨分段识别的姓名、题目或材料类别不一致':!full.length?'跨分段没有一次完整看到该篇全部照片':chosen.failureReason;
    const warning=[chosen.warning,candidates.length>1?'已核对重叠分段；请复核照片归属和页序。':'',conflict?'分段判断有冲突，已停止自动润色。':''].filter(Boolean).join(' ');
    merged.push({
      pageIndices:full.length?chosen.pageIndices:pages,
      title:chosen.title||titles[0]||'',confidence:Math.min(...candidates.map(g=>g.confidence)),
      isEssay:essayKinds.length===1?chosen.isEssay:true,
      studentName:conflict?'':chosen.studentName||names[0]||'',studentNumber:chosen.studentNumber||'',
      completion:complete?'complete':chosen.isEssay?'uncertain':chosen.completion,
      failureReason:complete?'':reason||'末页无法确认，请人工核对。',
      reason:chosen.reason||'依据照片内容与笔迹分组',warning
    });
  }
  merged.sort((a,b)=>Math.min(...a.pageIndices)-Math.min(...b.pageIndices));
  return merged;
}
