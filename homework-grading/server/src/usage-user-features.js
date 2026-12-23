const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const phone=/^1[3-9][0-9]{9}$/;
export const usageFeatures={single_page:'单页旁批',draft_import:'作文草稿识别',draft_polish:'作文草稿润色',composition_import:'作文分篇识别',composition_score:'作文旁批与评分',timed_grouping:'限时作业分组',timed_homework:'限时作业批改',homework_design:'作业设计',student_profile:'长期学情草案',student_practice:'逐人练习草案',model_probe:'Agent 验证'};
const bad=message=>Object.assign(new Error(message),{status:422});

export function parseUserFeatureFilter(query={}){
  const days=Number(query.days||30),page=Number(query.page||1);
  const user=String(query.user||'').trim(),feature=String(query.feature||'').trim();
  if(!Number.isInteger(days)||days<1||days>90)throw bad('用量日期范围须为 1 至 90 天');
  if(!Number.isInteger(page)||page<1||page>1000)throw bad('页码无效');
  if(user&&!uuid.test(user)&&!phone.test(user))throw bad('请输入完整用户 ID 或 11 位手机号');
  if(feature&&!Object.hasOwn(usageFeatures,feature))throw bad('功能无效');
  return {days,page,userId:uuid.test(user)?user:null,phone:phone.test(user)?user:null,feature:feature||null};
}

export async function getUserFeatureUsage(db,filter){
  const {days,page,userId,phone:phoneNumber,feature}=filter;
  const {rows}=await db.query(`WITH grouped AS (
    SELECT u.user_id,u.job_kind AS feature,member.display_name,
      coalesce(account.phone,member.phone) AS phone,organization.name AS school_name,
      count(*)::int AS requests,count(*) FILTER(WHERE u.status='failed')::int AS failed,
      sum(u.input_tokens)::bigint AS input_tokens,
      sum(u.cached_input_tokens)::bigint AS cached_input_tokens,
      sum(u.output_tokens)::bigint AS output_tokens,
      count(*) FILTER(WHERE u.input_tokens IS NULL OR u.output_tokens IS NULL)::int AS missing_token_records
    FROM ai_usage_records u
    LEFT JOIN organization_users member ON member.id=u.user_id
    LEFT JOIN login_accounts account ON account.id=member.account_id
    LEFT JOIN organization_classes cls ON cls.id=u.class_id
    LEFT JOIN organizations organization ON organization.id=cls.organization_id
    WHERE u.created_at>=now()-$1::int*interval '1 day'
      AND ($2::uuid IS NULL OR u.user_id=$2)
      AND ($3::text IS NULL OR coalesce(account.phone,member.phone)=$3)
      AND ($4::text IS NULL OR u.job_kind=$4)
    GROUP BY u.user_id,u.job_kind,member.display_name,coalesce(account.phone,member.phone),organization.name
  ) SELECT *,input_tokens+output_tokens AS total_tokens FROM grouped
  ORDER BY total_tokens DESC NULLS LAST,requests DESC,user_id NULLS LAST,feature,school_name NULLS LAST
  LIMIT 51 OFFSET $5`,[days,userId,phoneNumber,feature,(page-1)*50]);
  return {days,page,hasMore:rows.length>50,rows:rows.slice(0,50),features:usageFeatures,
    asOf:new Date().toISOString(),note:'缓存输入已包含在输入 token 中；缺失上报仍单列。无法确认创建者的历史记录保留为未归属。'};
}
