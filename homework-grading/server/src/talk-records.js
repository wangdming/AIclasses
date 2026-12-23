import crypto from 'node:crypto';
import {defaultTeacherTalkRatingItems} from './talk-rating-defaults.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const keys=new Set(['academic','attitude','discipline','health','character','fitness']);
const builtinItems=defaultTeacherTalkRatingItems;
const archivedItems=[['character','品德'],['fitness','身体素质']];
const fail=(message,status=422)=>Object.assign(new Error(message),{status});
const validDate=value=>{
  if(typeof value!=='string'||!/^(\d{4})-(\d{2})-(\d{2})$/.test(value))throw fail('日期格式无效');
  const date=new Date(value+'T00:00:00Z');
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==value)throw fail('日期无效');
  return value;
};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
  if(!error.status)console.error('teacher talk record failed',error);
  res.status(error.status||500).json({error:error.status?error.message:'谈话记录暂不可用'});
});

export function validateTalkRecord(body,allowedKeys=keys){
  const studentId=String(body?.studentId||'');
  if(!uuid.test(studentId))throw fail('请选择学生');
  const occurredOn=validDate(body?.occurredOn);
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  if(occurredOn>today)throw fail('谈话日期不能晚于今天');
  if(typeof body?.content!=='string')throw fail('请输入谈话内容');
  const content=body.content.trim();
  if(!content||Array.from(content).length>800)throw fail('谈话内容应为 1 至 800 字');
  const ratings=body?.ratings??{};
  if(!ratings||typeof ratings!=='object'||Array.isArray(ratings)||Object.entries(ratings).some(([key,value])=>!allowedKeys.has(key)||![1,-1].includes(value)))throw fail('评价项无效');
  const ratingNotes=body?.ratingNotes??{};
  if(!ratingNotes||typeof ratingNotes!=='object'||Array.isArray(ratingNotes)||Object.entries(ratingNotes).some(([key,value])=>
    !allowedKeys.has(key)||!Object.hasOwn(ratings,key)||typeof value!=='string'||Array.from(value.trim()).length>50))throw fail('评价备注无效或超过 50 字');
  return {studentId,occurredOn,content,ratings,ratingNotes:Object.fromEntries(Object.entries(ratingNotes).map(([key,value])=>[key,value.trim()]).filter(([,value])=>value))};
}

export function validateTalkBatch(body,allowedKeys=keys){
  const studentIds=body?.studentIds;
  if(!Array.isArray(studentIds)||studentIds.length<1||studentIds.length>5000||studentIds.some(id=>typeof id!=='string'||!uuid.test(id))||new Set(studentIds).size!==studentIds.length)throw fail('请选择 1 至 5000 名不同的学生');
  const record=validateTalkRecord({...body,studentId:studentIds[0]},allowedKeys);
  return {...record,studentIds};
}

export function mountTeacherTalkRecords(app,{db,rosterDb,rosterClassId}){
  const rows=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  const ownerRows=(sql,args=[])=>rosterDb.query(sql,args).then(result=>result.rows);
  async function ratingItems(req){
    const saved=await ownerRows('SELECT key,label,active,deleted,builtin,sort_order FROM public.teacher_talk_rating_items WHERE created_by=$1 ORDER BY sort_order,created_at',[req.teacherId]);
    const overrides=new Map(saved.map(item=>[item.key,item]));
    return [...builtinItems.map(([key,label],index)=>overrides.get(key)||{key,label,active:true,deleted:false,builtin:true,sort_order:index}),
      ...archivedItems.map(([key,label])=>({...overrides.get(key),key,label:overrides.get(key)?.label||label,active:false,deleted:true,builtin:true})),
      ...saved.filter(item=>!keys.has(item.key))];
  }
  const ratingKeys=async req=>new Set((await ratingItems(req)).filter(item=>item.active&&!item.deleted).map(item=>item.key));
  async function studentInClass(req,id){
    const result=await rosterDb.query(`SELECT id FROM organization_users
      WHERE id=$1 AND organization_id=$2 AND class_id=$3 AND role='student'`,[id,req.organizationId,rosterClassId]);
    if(!result.rowCount)throw fail('该学生不在当前班级名册中',404);
  }
  async function windowDates(req){
    const from=validDate(req.query.from),to=validDate(req.query.to);
    if(from>to)throw fail('结束日期不能早于开始日期');
    const days=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000;
    if(days>400)throw fail('时间范围最长 400 天');
    return {from,to};
  }
  app.get('/api/v1/talks/roster',wrap(async(req,res)=>{
    const result=await rosterDb.query(`SELECT id,display_name AS name,student_number AS number FROM organization_users
      WHERE organization_id=$1 AND class_id=$2 AND role='student'
      ORDER BY student_number NULLS LAST,display_name,id LIMIT 5000`,[req.organizationId,rosterClassId]);
    res.json(result.rows);
  }));
  app.get('/api/v1/talks/rating-items',wrap(async(req,res)=>res.json({items:await ratingItems(req)})));
  app.post('/api/v1/talks/rating-items',wrap(async(req,res)=>{
    const label=String(req.body?.label||'').trim();
    if(Array.from(label).length<2||Array.from(label).length>8)throw fail('评价项名称应为 2 至 8 字');
    const items=await ratingItems(req);
    if(items.filter(item=>!item.deleted).length>=20)throw fail('评价项最多 20 个');
    if(items.some(item=>!item.deleted&&item.label===label))throw fail('评价项名称已存在',409);
    const key='custom_'+crypto.randomUUID();
    const result=await ownerRows(`INSERT INTO public.teacher_talk_rating_items(key,created_by,label,sort_order)
      VALUES($1,$2,$3,$4) RETURNING key,label,active,deleted,builtin,sort_order`,[key,req.teacherId,label,items.length]);
    res.status(201).json(result[0]);
  }));
  app.patch('/api/v1/talks/rating-items/:key',wrap(async(req,res)=>{
    const key=String(req.params.key||''),items=await ratingItems(req),item=items.find(value=>value.key===key);
    if(!item||item.deleted)throw fail('评价项不存在',404);
    if(typeof req.body?.active!=='boolean')throw fail('评价项状态无效');
    const label=req.body?.label===undefined?item.label:String(req.body.label).trim();
    if(Array.from(label).length<2||Array.from(label).length>8||items.some(value=>value.key!==key&&value.label===label))throw fail('评价项名称无效或已存在');
    const result=await ownerRows(`INSERT INTO public.teacher_talk_rating_items(key,created_by,label,active,builtin,sort_order)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(created_by,key) DO UPDATE SET label=excluded.label,active=excluded.active
      RETURNING key,label,active,deleted,builtin,sort_order`,[key,req.teacherId,label,req.body.active,item.builtin,item.sort_order]);
    res.json(result[0]);
  }));
  app.delete('/api/v1/talks/rating-items/:key',wrap(async(req,res)=>{
    const key=String(req.params.key||''),item=(await ratingItems(req)).find(value=>value.key===key&&!value.deleted);
    if(!item)throw fail('评价项不存在',404);
    await ownerRows(`INSERT INTO public.teacher_talk_rating_items(key,created_by,label,active,deleted,builtin,sort_order)
      VALUES($1,$2,$3,false,true,$4,$5)
      ON CONFLICT(created_by,key) DO UPDATE SET active=false,deleted=true
      RETURNING key`,[key,req.teacherId,item.label,item.builtin,item.sort_order]);
    res.json({ok:true});
  }));
  app.get('/api/v1/talks/records',wrap(async(req,res)=>{
    const {from,to}=await windowDates(req);
    const args=[req.teacherId,from,to],filters=['created_by=$1','occurred_on BETWEEN $2 AND $3'];
    if(req.query.studentId){
      if(!uuid.test(String(req.query.studentId)))throw fail('学生编号无效');
      await studentInClass(req,req.query.studentId);
      args.push(req.query.studentId);filters.push(`student_id=$${args.length}`);
    }
    if(req.query.cursor){
      let last;
      try{last=JSON.parse(Buffer.from(req.query.cursor,'base64url').toString());}catch{throw fail('翻页参数无效');}
      if(!last||!uuid.test(last.id)||!/^\d{4}-\d{2}-\d{2}$/.test(last.day)||last.from!==from||last.to!==to||
        last.student!==String(req.query.studentId||''))throw fail('请按当前条件重新查询');
      args.push(last.day,last.id);
      filters.push(`(occurred_on,id)<($${args.length-1}::date,$${args.length}::uuid)`);
    }
    const result=await rows(`SELECT id,student_id,occurred_on::text AS occurred_on,content,ratings,rating_notes,created_at,updated_at
      FROM teacher_talk_records WHERE ${filters.join(' AND ')}
      ORDER BY occurred_on DESC,id DESC LIMIT 201`,args);
    const records=result.slice(0,200),limited=result.length>200,last=records.at(-1);
    const nextCursor=limited?Buffer.from(JSON.stringify({day:last.occurred_on,id:last.id,from,to,
      student:String(req.query.studentId||'')})).toString('base64url'):null;
    res.json({records,limited,nextCursor});
  }));
  app.post('/api/v1/talks/records',wrap(async(req,res)=>{
    const record=validateTalkRecord(req.body,await ratingKeys(req));
    await studentInClass(req,record.studentId);
    const result=await rows(`INSERT INTO teacher_talk_records(id,student_id,created_by,occurred_on,content,ratings,rating_notes)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,student_id,occurred_on,content,ratings,rating_notes,created_at,updated_at`,
      [crypto.randomUUID(),record.studentId,req.teacherId,record.occurredOn,record.content,JSON.stringify(record.ratings),JSON.stringify(record.ratingNotes)]);
    res.status(201).json(result[0]);
  }));
  app.post('/api/v1/talks/records/batch',wrap(async(req,res)=>{
    const record=validateTalkBatch(req.body,await ratingKeys(req)),client=await db.connect();
    try{
      await client.query('BEGIN');
      const members=await client.query(`SELECT id FROM public.organization_users
        WHERE id=ANY($1::uuid[]) AND organization_id=$2 AND class_id=$3 AND role='student'
        FOR KEY SHARE`,[record.studentIds,req.organizationId,rosterClassId]);
      if(members.rowCount!==record.studentIds.length)throw fail('所选学生已不在当前班级名册中，请刷新后重试',409);
      const ids=record.studentIds.map(()=>crypto.randomUUID());
      const inserted=await client.query(`INSERT INTO teacher_talk_records(id,student_id,created_by,occurred_on,content,ratings,rating_notes)
        SELECT entry.id,entry.student_id,$3,$4,$5,$6::jsonb,$7::jsonb
        FROM unnest($1::uuid[],$2::uuid[]) AS entry(id,student_id)
        RETURNING id`,[ids,record.studentIds,req.teacherId,record.occurredOn,record.content,JSON.stringify(record.ratings),JSON.stringify(record.ratingNotes)]);
      await client.query('COMMIT');
      res.status(201).json({created:inserted.rowCount});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.patch('/api/v1/talks/records/:id',wrap(async(req,res)=>{
    if(!uuid.test(req.params.id))throw fail('记录编号无效');
    const previous=(await rows('SELECT ratings FROM teacher_talk_records WHERE id=$1 AND created_by=$2',[req.params.id,req.teacherId]))[0];
    if(!previous)throw fail('未找到本人记录',404);
    const allowed=await ratingKeys(req);
    for(const key of Object.keys(previous.ratings||{}))allowed.add(key);
    const record=validateTalkRecord(req.body,allowed);
    await studentInClass(req,record.studentId);
    const result=await rows(`UPDATE teacher_talk_records SET student_id=$3,occurred_on=$4,content=$5,ratings=$6,rating_notes=$7,updated_at=now()
      WHERE id=$1 AND created_by=$2 RETURNING id,student_id,occurred_on,content,ratings,rating_notes,created_at,updated_at`,
      [req.params.id,req.teacherId,record.studentId,record.occurredOn,record.content,JSON.stringify(record.ratings),JSON.stringify(record.ratingNotes)]);
    if(!result.length)throw fail('未找到本人记录',404);
    res.json(result[0]);
  }));
  app.delete('/api/v1/talks/records/:id',wrap(async(req,res)=>{
    if(!uuid.test(req.params.id))throw fail('记录编号无效');
    const result=await rows('DELETE FROM teacher_talk_records WHERE id=$1 AND created_by=$2 RETURNING id',[req.params.id,req.teacherId]);
    if(!result.length)throw fail('未找到本人记录',404);
    res.json({ok:true});
  }));
  app.get('/api/v1/talks/trends',wrap(async(req,res)=>{
    if(!uuid.test(String(req.query.studentId||'')))throw fail('请选择学生');
    await studentInClass(req,req.query.studentId);
    const {from,to}=await windowDates(req);
    const result=await rows(`SELECT occurred_on::text AS occurred_on,jsonb_object_agg(key,total) AS ratings,max(day_count)::int AS day_count
      FROM (SELECT occurred_on,entry.key,sum(entry.value::integer) AS total,max(day_count) AS day_count
        FROM (SELECT occurred_on,ratings,count(*) OVER(PARTITION BY occurred_on) AS day_count
          FROM teacher_talk_records WHERE created_by=$1 AND student_id=$2 AND occurred_on BETWEEN $3 AND $4) r
        CROSS JOIN LATERAL jsonb_each_text(CASE WHEN ratings='{}'::jsonb THEN '{"_empty":0}'::jsonb ELSE ratings END) entry
        GROUP BY occurred_on,entry.key) grouped GROUP BY occurred_on ORDER BY occurred_on`,[req.teacherId,req.query.studentId,from,to]);

    const allKeys=new Set([...keys,...(await ratingItems(req)).map(item=>item.key)]);
    const perDay=new Map(),totals=Object.fromEntries([...allKeys].map(key=>[key,0]));
    for(const record of result){
      const day=String(record.occurred_on).slice(0,10),point=perDay.get(day)||Object.fromEntries([...allKeys].map(key=>[key,0]));
      for(const [key,value] of Object.entries(record.ratings))if(allKeys.has(key)){point[key]+=value;totals[key]+=value;}
      perDay.set(day,point);
    }
    const cumulative=Object.fromEntries([...allKeys].map(key=>[key,0]));
    const points=[...perDay].map(([date,changes])=>{
      for(const key of allKeys)cumulative[key]+=changes[key];
      return {date,values:{...cumulative}};
    });
    res.json({from,to,recordCount:result.reduce((sum,r)=>sum+(r.day_count??1),0),totals,points});
  }));
}
