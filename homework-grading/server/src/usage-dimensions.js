import {usageFeatures} from './usage-user-features.js';

// Attribution is captured when each model call is recorded. Old calls without a
// reliable creator remain unassigned, including after their source job is deleted.
export async function getUsageDimensions(db,days){
  const {rows:records}=await db.query(`SELECT u.user_id,u.agent_id,u.job_kind,
    c.organization_id,o.name AS school_name,
    count(*)::int AS requests,count(*) FILTER(WHERE u.status='failed')::int AS failed,
    sum(u.input_tokens)::bigint AS input_tokens,
    sum(u.cached_input_tokens)::bigint AS cached_input_tokens,
    sum(u.output_tokens)::bigint AS output_tokens,
    count(*) FILTER(WHERE u.input_tokens IS NULL OR u.output_tokens IS NULL)::int AS missing_token_records
    FROM ai_usage_records u
    LEFT JOIN organization_classes c ON c.id=u.class_id
    LEFT JOIN organizations o ON o.id=c.organization_id
    WHERE u.created_at>=now()-$1::int*interval '1 day'
    GROUP BY u.user_id,u.agent_id,u.job_kind,c.organization_id,o.name`,[days]);
  const ids=[...new Set(records.map(row=>row.user_id).filter(Boolean))];
  const {rows:users}=ids.length?await db.query('SELECT id,organization_id,display_name FROM organization_users WHERE id=ANY($1::uuid[])',[ids]):{rows:[]};
  const userMap=new Map(users.map(row=>[row.id,row]));
  const summaries={school:new Map(),user:new Map(),feature:new Map(),agent:new Map()};
  for(const row of records){
    const school=row.school_name||'平台／未归属';
    const owner=userMap.get(row.user_id),name=owner?.organization_id===row.organization_id?owner.display_name:'未归属用户';
    const agent=row.agent_id||'历史记录：Agent 未记录';
    const values={school,user:name,feature:usageFeatures[row.job_kind]||row.job_kind,agent};
    for(const [dimension,label] of Object.entries(values)){
      const key=dimension==='user'?(row.organization_id||'platform')+':'+(owner?.id||'unknown'):label;
      const current=summaries[dimension].get(key)||{label,school:dimension==='user'?school:undefined,requests:0,failed:0,inputTokens:null,cachedInputTokens:null,outputTokens:null,missingTokenRecords:0};
      current.requests+=Number(row.requests);current.failed+=Number(row.failed);
      if(row.input_tokens!=null)current.inputTokens+=Number(row.input_tokens);
      if(row.cached_input_tokens!=null)current.cachedInputTokens+=Number(row.cached_input_tokens);
      if(row.output_tokens!=null)current.outputTokens+=Number(row.output_tokens);
      current.missingTokenRecords+=Number(row.missing_token_records);
      summaries[dimension].set(key,current);
    }
  }
  return Object.fromEntries(Object.entries(summaries).map(([key,map])=>[key,[...map.values()].sort((a,b)=>b.inputTokens+b.outputTokens-a.inputTokens-a.outputTokens).slice(0,100)]));
}
