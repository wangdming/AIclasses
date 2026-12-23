import crypto from 'node:crypto';
const valid=n=>Number.isInteger(n)&&n>=1&&n<=100;
const bad=(message,status=422)=>Object.assign(new Error(message),{status});
export function forecasts(rows,live){
  if(!live)return [];
  const stats=rows.filter(r=>r.total===live.total&&r.active>0&&r.samples>=3&&
    r.peak>0&&r.peak<=r.total&&r.rss>0).sort((a,b)=>a.active-b.active);
  if(!stats.length)return [];
  const idle=rows.find(r=>r.total===live.total&&r.active===0&&r.samples>=3);
  const current=live.total-live.available;
  // Upper envelope of observed peaks. RSS includes the shared runtime and is
  // intentionally conservative for extrapolation from just one load level.
  const slopes=stats.map((r,i)=>{
    const prev=stats[i-1]||idle;
    return prev?(r.peak-prev.peak)/(r.active-prev.active):0;
  });
  const marginal=Math.ceil(Math.max(...slopes,...stats.map(r=>r.rss/r.active)));
  return Array.from({length:100},(_,index)=>{
    const n=index+1,exact=stats.find(r=>r.active===n);
    const near=exact||stats.find(r=>r.active>n)||stats.at(-1);
    const extra=Math.max(0,n-near.active);
    const used=Math.ceil(Math.max(current,...stats.filter(r=>r.active<=near.active).map(r=>r.peak))+extra*marginal);
    return {n,used,remaining:live.total-used,risk:live.total-used<live.reserve,
      basis:near.active,samples:near.samples,peak:near.peak,marginal,
      mode:exact?'observed':extra?'extrapolated':'upper'};
  });
}
export async function capacitySnapshot(db){
  const live=(await db.query(`SELECT active,lanes,total,available,reserve,recorded_at,
    recorded_at>now()-interval '45 seconds' AS fresh FROM worker_memory_samples
    ORDER BY recorded_at DESC LIMIT 1`)).rows[0];
  if(!live)return {live:null,forecast:[]};
  const stats=(await db.query(`SELECT total,active,count(*)::int samples,max(total-available) peak,max(rss) rss
    FROM worker_memory_samples WHERE recorded_at>now()-interval '30 days' AND total=$1
    GROUP BY total,active ORDER BY active`,[live.total])).rows;
  return {live,stats,forecast:forecasts(stats,live)};
}
export function workerSampler(app,db,wrap){
  app.post('/api/v1/worker/agents/capacity',wrap(async(req,res)=>{
    const {active,lanes,total,available,rss,reserve}=req.body||{};
    if(!valid(lanes)||![active,total,available,rss,reserve].every(Number.isSafeInteger)||
      active<0||active>100||total<1||total>2147483647||available<0||available>total||
      rss<=0||rss>total||reserve<512||reserve>8192)throw bad('通道采样无效');
    const row=(await db.query(`WITH sample AS (
      INSERT INTO worker_memory_samples(active,lanes,total,available,rss,reserve)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING
    ), expired AS (
      DELETE FROM worker_memory_samples WHERE recorded_at<now()-interval '30 days'
    ) SELECT worker_lanes FROM performance_runtime_config WHERE id=1`,
    [active,lanes,total,available,rss,reserve])).rows[0];
    res.json({lanes:row?.worker_lanes??null});
  }));
}
export function workerSettings(app,db,wrap){
  app.put('/api/v1/admin/performance/worker',wrap(async(req,res)=>{
    const {lanes,revision}=req.body||{};
    if(!valid(lanes)||!Number.isSafeInteger(revision)||revision<1)throw bad('请填写 1 至 100 的整数并刷新配置版本');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const before=(await client.query('SELECT worker_lanes,revision FROM performance_runtime_config WHERE id=1 FOR UPDATE')).rows[0];
      if(before?.revision!==revision)throw bad('并发设置已变化，请刷新后再试',409);
      const {live,forecast}=await capacitySnapshot(client);
      if(!live?.fresh)throw bad('工作进程采样已中断，请刷新后重试',409);
      const old=before.worker_lanes??live.lanes;
      if(lanes>old&&(!forecast.length||forecast[lanes-1].risk)&&req.body.acceptRisk!==true)
        throw bad('缺少历史或预计内存余量不足，请重新核对风险',409);
      const after=(await client.query(`UPDATE performance_runtime_config SET worker_lanes=$1,revision=revision+1,
        updated_at=now() WHERE id=1 RETURNING worker_lanes,revision`,[lanes])).rows[0];
      await client.query('INSERT INTO performance_config_events(id,actor_id,before_state,after_state) VALUES ($1,$2,$3,$4)',
        [crypto.randomUUID(),req.account.account_id,JSON.stringify({...before,effective:live.lanes}),JSON.stringify({...after,forecast:forecast[lanes-1]??null})]);
      await client.query('COMMIT');
      res.json(after);
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
}
