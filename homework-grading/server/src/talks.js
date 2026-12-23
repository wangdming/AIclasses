import crypto from 'node:crypto';

const uuid=()=>crypto.randomUUID();
const error=(message,status=422)=>Object.assign(new Error(message),{status});
const clean=(value,max)=>String(value??'').trim().slice(0,max);
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scenes=new Set(['走廊','课间','课堂','办公室','线上','其他']);
const topics=new Set(['学习','作业','规则','同伴','成长','其他']);
const noteFields=['occurred_at','scene','topic','facts','student_view','next_step','followup_on','scores','behaviors'];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function range(req){
  const from=String(req.query.from||''),to=String(req.query.to||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to))throw error('请选择开始和结束日期');
  const start=new Date(from+'T00:00:00+08:00'),end=new Date(to+'T00:00:00+08:00');end.setTime(end.getTime()+86400000);
  if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||start>=end||end-start>1097*86400000)throw error('日期范围无效，最长三年');
  return [start,end];
}
function normalizedDate(value){
  if(value==null||value==='')return null;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value)))throw error('回看日期无效');
  const date=new Date(value+'T00:00:00+08:00');if(!Number.isFinite(date.getTime()))throw error('回看日期无效');return value;
}

export function mountTalks(app,{db,secret}){
  const query=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>{if(!e.status)console.error('talk route failed',e);res.status(e.status||500).json({error:e.status?e.message:'随记操作失败'});});
  async function transaction(fn){const client=await db.connect();try{await client.query('BEGIN');const value=await fn(client);await client.query('COMMIT');return value;}catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}}
  function actor(req){const raw=(req.get('authorization')||'')||(req.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('grading_session='))||'';return crypto.createHmac('sha256',secret).update(raw).digest('hex').slice(0,24);}
  async function log(client,req,studentId,noteId,action,fields){await client.query('INSERT INTO talk_changes(id,student_id,note_id,action,actor_key,changed_fields) VALUES($1,$2,$3,$4,$5,$6)',[uuid(),studentId,noteId,action,actor(req),fields]);}
  async function validateNote(body){
    if(body?.authorizationConfirmed!==true)throw error('请确认已获授权且仅记录必要的去标识化事实');
    const occurred=new Date(body?.occurredAt||'');if(!Number.isFinite(occurred.getTime())||occurred.getTime()>Date.now()+86400000||occurred.getTime()<Date.now()-5*365*86400000)throw error('发生时间无效');
    const scene=clean(body.scene,20),topic=clean(body.topic,20),facts=clean(body.facts,2000),view=clean(body.studentView,1000),step=clean(body.nextStep,1000),followup=normalizedDate(body.followupOn);
    if(!scenes.has(scene)||!topics.has(topic)||facts.length<4)throw error('请填写场景、主题和至少4个字的客观随记');
    const scores=body.scores==null?{}:body.scores;if(typeof scores!=='object'||Array.isArray(scores))throw error('评分格式无效');
    const entries=Object.entries(scores);if(entries.length>20)throw error('每条随记最多记录20个评分维度');
    const keys=entries.map(([key])=>key),known=keys.length?await query('SELECT key FROM talk_metrics WHERE key=ANY($1::text[])',[keys]):[];
    if(known.length!==keys.length||entries.some(([,value])=>!Number.isInteger(value)||value<0||value>10))throw error('评分维度或分数无效');
    const behaviors=body.behaviors==null?[]:body.behaviors;if(!Array.isArray(behaviors)||behaviors.length>8)throw error('每条随记最多记录8类具体行为');
    const cleaned=behaviors.map(item=>{const label=clean(item?.label,40),count=Number(item?.count),direction=String(item?.direction||''),points=Number(item?.points??0);
      if(label.length<2||!Number.isInteger(count)||count<1||count>99||!['positive','attention'].includes(direction)||!Number.isInteger(points)||points< -20||points>20||direction==='positive'&&points<0||direction==='attention'&&points>0)throw error('具体行为的名称、次数或积分无效');
      return {label,count,direction,points};});
    return {occurred_at:occurred,scene,topic,facts,student_view:view||null,next_step:step||null,followup_on:followup,scores,behaviors:cleaned};
  }
  app.get('/api/v1/talks/metrics',wrap(async(_req,res)=>res.json(await query('SELECT key,label,low_anchor,high_anchor,builtin,active FROM talk_metrics ORDER BY builtin DESC,created_at,key'))));
  app.post('/api/v1/talks/metrics',wrap(async(req,res)=>{const label=clean(req.body?.label,24),low=clean(req.body?.lowAnchor,100),high=clean(req.body?.highAnchor,100);
    if(label.length<2||low.length<4||high.length<4)throw error('请写明维度名称与0分、10分的具体行为锚点');
    const number=(await query('SELECT count(*)::int AS count FROM talk_metrics WHERE active'))[0].count;if(number>=30)throw error('启用的维度最多30项，请停用不再使用的维度');
    if((await query('SELECT 1 FROM talk_metrics WHERE label=$1 AND active',[label])).length)throw error('已有同名维度');
    const row=(await query('INSERT INTO talk_metrics(key,label,low_anchor,high_anchor) VALUES($1,$2,$3,$4) RETURNING key,label,low_anchor,high_anchor,builtin,active',['custom_'+uuid(),label,low,high]))[0];res.status(201).json(row);
  }));
  app.patch('/api/v1/talks/metrics/:key',wrap(async(req,res)=>{if(typeof req.body?.active!=='boolean')throw error('状态无效');const row=(await query('UPDATE talk_metrics SET active=$2 WHERE key=$1 RETURNING key,label,low_anchor,high_anchor,builtin,active',[req.params.key,req.body.active]))[0];if(!row)throw error('未找到维度',404);res.json(row);}));
  app.get('/api/v1/talks/students',wrap(async(_req,res)=>res.json(await query('SELECT s.id,s.code,s.created_at,count(n.id)::int AS note_count FROM talk_students s LEFT JOIN talk_notes n ON n.student_id=s.id GROUP BY s.id,s.code,s.created_at ORDER BY s.code LIMIT 500'))));
  app.post('/api/v1/talks/students',wrap(async(req,res)=>{const code=clean(req.body?.code,24).toUpperCase();if(!/^[A-Z0-9_-]{2,24}$/.test(code))throw error('学生代号只能使用2—24位字母、数字、横线或下划线');
    try{const row=(await query('INSERT INTO talk_students(id,code) VALUES($1,$2) RETURNING id,code,created_at',[uuid(),code]))[0];res.status(201).json(row);}catch(e){if(e.code==='23505')throw error('该代号已存在',409);throw e;}
  }));
  app.delete('/api/v1/talks/students/:id',wrap(async(req,res)=>{if(!uuidPattern.test(req.params.id))throw error('学生编号无效');const row=(await query('DELETE FROM talk_students WHERE id=$1 RETURNING id',[req.params.id]))[0];if(!row)throw error('未找到学生代号',404);res.json({ok:true});}));
  app.get('/api/v1/talks/notes',wrap(async(req,res)=>{const [from,to]=range(req),args=[from,to],filters=['n.occurred_at >= $1','n.occurred_at < $2'];
    if(req.query.studentId){if(!uuidPattern.test(String(req.query.studentId)))throw error('学生编号无效');args.push(req.query.studentId);filters.push(`n.student_id=$${args.length}`);}
    if(req.query.topic){if(!topics.has(String(req.query.topic)))throw error('主题无效');args.push(String(req.query.topic));filters.push(`n.topic=$${args.length}`);}
    if(req.query.q){const q=clean(req.query.q,80);args.push('%'+q.replace(/[\\%_]/g,'\\$&')+'%');filters.push(`(n.facts ILIKE $${args.length} ESCAPE '\\' OR n.student_view ILIKE $${args.length} ESCAPE '\\' OR n.next_step ILIKE $${args.length} ESCAPE '\\')`);}
    const rows=await query(`SELECT n.*,s.code AS student_code FROM talk_notes n JOIN talk_students s ON s.id=n.student_id WHERE ${filters.join(' AND ')} ORDER BY n.occurred_at DESC,n.created_at DESC LIMIT 201`,args);
    res.json({notes:rows.slice(0,200),limited:rows.length>200});
  }));
  app.post('/api/v1/talks/notes',wrap(async(req,res)=>{const studentId=String(req.body?.studentId||'');if(!uuidPattern.test(studentId))throw error('请选择学生代号');
    if(!(await query('SELECT 1 FROM talk_students WHERE id=$1',[studentId])).length)throw error('未找到学生代号',404);
    const note=await validateNote(req.body),noteId=uuid();const row=await transaction(async client=>{const result=(await client.query(`INSERT INTO talk_notes(id,student_id,occurred_at,scene,topic,facts,student_view,next_step,followup_on,scores,behaviors)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,[noteId,studentId,note.occurred_at,note.scene,note.topic,note.facts,note.student_view,note.next_step,note.followup_on,note.scores,JSON.stringify(note.behaviors)])).rows[0];await log(client,req,studentId,noteId,'created',noteFields);return result;});res.status(201).json(row);
  }));
  app.patch('/api/v1/talks/notes/:id',wrap(async(req,res)=>{if(!uuidPattern.test(req.params.id))throw error('随记编号无效');const note=await validateNote(req.body);const row=await transaction(async client=>{const before=(await client.query('SELECT * FROM talk_notes WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!before)throw error('未找到随记',404);
    const fields=noteFields.filter(key=>!same(key==='occurred_at'?new Date(before[key]).toISOString():before[key],key==='occurred_at'?note[key].toISOString():note[key]));
    const after=(await client.query(`UPDATE talk_notes SET occurred_at=$2,scene=$3,topic=$4,facts=$5,student_view=$6,next_step=$7,followup_on=$8,scores=$9,behaviors=$10,updated_at=now() WHERE id=$1 RETURNING *`,[req.params.id,note.occurred_at,note.scene,note.topic,note.facts,note.student_view,note.next_step,note.followup_on,note.scores,JSON.stringify(note.behaviors)])).rows[0];
    if(fields.length)await log(client,req,before.student_id,before.id,'updated',fields);return after;});res.json(row);
  }));
  app.delete('/api/v1/talks/notes/:id',wrap(async(req,res)=>{if(!uuidPattern.test(req.params.id))throw error('随记编号无效');await transaction(async client=>{const row=(await client.query('DELETE FROM talk_notes WHERE id=$1 RETURNING id,student_id',[req.params.id])).rows[0];if(!row)throw error('未找到随记',404);await log(client,req,row.student_id,row.id,'deleted',[]);});res.json({ok:true});}));
  app.get('/api/v1/talks/students/:id/stats',wrap(async(req,res)=>{if(!uuidPattern.test(req.params.id))throw error('学生编号无效');const [from,to]=range(req);const student=(await query('SELECT id,code FROM talk_students WHERE id=$1',[req.params.id]))[0];if(!student)throw error('未找到学生代号',404);
    const rows=await query('SELECT id,occurred_at,scene,topic,scores,behaviors FROM talk_notes WHERE student_id=$1 AND occurred_at >= $2 AND occurred_at < $3 ORDER BY occurred_at ASC,id ASC LIMIT 2001',[student.id,from,to]);const limited=rows.length>2000,notes=rows.slice(0,2000);
    const byTopic={},byScene={},behaviorMap=new Map(),series={};for(const note of notes){byTopic[note.topic]=(byTopic[note.topic]||0)+1;byScene[note.scene]=(byScene[note.scene]||0)+1;
      for(const [key,score] of Object.entries(note.scores||{})){(series[key]??=[]).push({at:note.occurred_at,score,noteId:note.id});}
      for(const item of note.behaviors||[]){const key=item.direction+'\u0000'+item.label,current=behaviorMap.get(key)||{label:item.label,direction:item.direction,occurrences:0,points:0,entries:0};current.occurrences+=item.count;current.points+=item.points;current.entries++;behaviorMap.set(key,current);}}
    const metricRows=await query('SELECT key,label FROM talk_metrics');const labels=Object.fromEntries(metricRows.map(row=>[row.key,row.label]));
    const metrics=Object.entries(series).map(([key,points])=>{const avg=list=>Math.round(list.reduce((sum,item)=>sum+item.score,0)/list.length*10)/10;
      return {key,label:labels[key]||key,count:points.length,points,firstThreeAverage:points.length>=6?avg(points.slice(0,3)):null,lastThreeAverage:points.length>=6?avg(points.slice(-3)):null,delta:points.length>=6?Math.round((avg(points.slice(-3))-avg(points.slice(0,3)))*10)/10:null};});
    res.json({student,from:req.query.from,to:req.query.to,noteCount:notes.length,limited,byTopic,byScene,behaviors:[...behaviorMap.values()].sort((a,b)=>b.occurrences-a.occurrences),metrics});
  }));
}
