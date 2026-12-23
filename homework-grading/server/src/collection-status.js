export function collectionStatus({exempt_at, paper_received_at, effective_source, effective_submitted_at, conflict, draft_count=0, due_at,homework_status},now=new Date()){
  if(exempt_at)return 'exempt';
  if(effective_source)return due_at&&effective_submitted_at&&new Date(effective_submitted_at)>new Date(due_at)?'late':'submitted';
  if(conflict)return 'conflict';
  if(paper_received_at)return 'paper_received';
  if(homework_status==='closed'||due_at&&new Date(due_at)<now)return 'missing';
  if(Number(draft_count)>0)return 'draft';
  return 'pending';
}

export function collectionSummary(students,now=new Date()){
  const counts={target:0,submitted:0,late:0,paper_received:0,draft:0,missing:0,pending:0,conflict:0,exempt:0};
  for(const student of students){
    const state=collectionStatus(student,now);
    counts[state]++;
    if(state==='late')counts.submitted++;
    if(student.conflict&&state!=='conflict')counts.conflict++;
    if(state!=='exempt')counts.target++;
  }
  return counts;
}
