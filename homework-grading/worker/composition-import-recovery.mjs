export function mergeDetectedCompositionTitles(groups,retried){
  if(!Array.isArray(groups)||!Array.isArray(retried))return groups;
  const key=group=>[...group.pageIndices].sort((a,b)=>a-b).join(',');
  const candidates=new Map(retried.filter(group=>group?.isEssay&&group.title?.trim()).map(group=>[key(group),group]));
  return groups.map(group=>{
    if(!group.isEssay||group.title?.trim())return group;
    const candidate=candidates.get(key(group));
    return candidate?.isEssay?{...group,title:candidate.title}:group;
  });
}
