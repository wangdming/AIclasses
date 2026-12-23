import crypto from 'node:crypto';

export const defaultSchoolConcurrency=20;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad=(message,status=422)=>Object.assign(new Error(message),{status});

export function createSchoolWorkerCapacity(db){
  async function eligibleClasses(){
    const result=await db.query(`SELECT c.id,COALESCE(s.max_concurrent,$1)::int AS max_concurrent,
      COALESCE(active.count,0)::int AS active_count FROM organization_classes c
      JOIN organizations o ON o.id=c.organization_id AND o.status='active'
      LEFT JOIN organization_worker_settings s ON s.organization_id=o.id
      LEFT JOIN (SELECT organization_id,count(*) AS count FROM worker_school_leases
        WHERE expires_at>now() GROUP BY organization_id) active ON active.organization_id=o.id
      ORDER BY COALESCE(active.count,0)::numeric/COALESCE(s.max_concurrent,$1),c.id`,[defaultSchoolConcurrency]);
    return result.rows.filter(row=>row.active_count<row.max_concurrent);
  }
  async function acquire(classId,workerKey){
    if(!uuid.test(classId)||!uuid.test(workerKey))throw bad('工作进程编号无效');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      // Serialize allocation across schools and processes. Existing leases always drain normally.
      const cap=(await client.query('SELECT worker_lanes FROM public.performance_runtime_config WHERE id=1 FOR UPDATE')).rows[0]?.worker_lanes;
      if(cap!=null){
        const used=(await client.query('SELECT count(*)::int AS active FROM worker_school_leases WHERE expires_at>now()')).rows[0].active;
        if(used>=cap){await client.query('COMMIT');return null;}
      }
      const school=(await client.query(`SELECT o.id,COALESCE(s.max_concurrent,$2)::int AS max_concurrent
        FROM organization_classes c JOIN organizations o ON o.id=c.organization_id
        LEFT JOIN organization_worker_settings s ON s.organization_id=o.id
        WHERE c.id=$1 AND o.status='active' FOR UPDATE OF o`,[classId,defaultSchoolConcurrency])).rows[0];
      if(!school)throw bad('学校或班级不可用',404);
      await client.query('DELETE FROM worker_school_leases WHERE organization_id=$1 AND expires_at<=now()',[school.id]);
      const active=Number((await client.query('SELECT count(*)::int AS active FROM worker_school_leases WHERE organization_id=$1',[school.id])).rows[0].active);
      if(active>=school.max_concurrent){await client.query('COMMIT');return null;}
      const id=crypto.randomUUID();
      await client.query(`INSERT INTO worker_school_leases(id,organization_id,class_id,worker_key,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '15 minutes')`,[id,school.id,classId,workerKey]);
      await client.query('COMMIT');
      return {id,schoolId:school.id,active:active+1,limit:school.max_concurrent};
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    finally{client.release();}
  }
  async function renew(id,workerKey){
    if(!uuid.test(id)||!uuid.test(workerKey))throw bad('容量租约编号无效');
    const result=await db.query(`UPDATE worker_school_leases SET expires_at=now()+interval '15 minutes'
      WHERE id=$1 AND worker_key=$2 AND expires_at>now() RETURNING id`,[id,workerKey]);
    if(!result.rowCount)throw bad('容量租约已失效',409);
  }
  async function release(id,workerKey){
    if(!uuid.test(id)||!uuid.test(workerKey))throw bad('容量租约编号无效');
    await db.query('DELETE FROM worker_school_leases WHERE id=$1 AND worker_key=$2',[id,workerKey]);
  }
  return {acquire,renew,release,eligibleClasses};
}
