// Historical snapshots predate subject isolation. Validate referenced groups in
// batches before exposing any saved analysis or a practice derived from it.
export function snapshotFilter(db,getWorkspace){
  return async (ctx,versions)=>{
    const references=new Map(),keys=new Set(),valid=new Set();
    const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
    for(const version of versions){
      const student=ctx.scope.student_id||version.student_id;
      const required=[];
      references.set(version,required);
      if(!Array.isArray(version.evidence_snapshot)){required.push(null);continue;}
      for(const ref of version.evidence_snapshot){
        if(ref?.kind!=='timed')continue;
        if(![student,ref.recordId,ref.sourceClassId].every(uuid)){required.push(null);continue;}
        const key=[ref.sourceClassId,ref.recordId,student].join(':');
        required.push(key);keys.add(key);
      }
    }
    if(!keys.size)return versions.filter(v=>!references.get(v).length);
    const classes=[...new Set([...keys].map(key=>key.split(':')[0]))];
    const {rows:scoped}=await db.query(`SELECT c.id FROM public.organization_classes c
      WHERE c.organization_id=$1 AND c.id=ANY($2::uuid[])`,[ctx.account.organization_id,classes]);
    for(const klass of scoped){
      const ids=[...new Set([...keys].filter(k=>k.startsWith(klass.id+':')).map(k=>k.split(':')[1]))];
      if(!ids.length)continue;
      const {classDb}=await getWorkspace(klass.id);
      const {rows}=await classDb.query(`SELECT g.id,g.student_id FROM timed_homework_groups g
        JOIN timed_homework_batches b ON b.id=g.batch_id
        WHERE g.id=ANY($1::uuid[]) AND g.identity_decision IS NOT NULL
          AND g.status IN ('ready','reviewed') AND b.subject_code='chinese'`,[ids]);
      for(const row of rows)valid.add([klass.id,row.id,row.student_id].join(':'));
    }
    return versions.filter(v=>references.get(v).every(key=>valid.has(key)));
  };
}
