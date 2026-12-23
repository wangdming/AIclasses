import crypto from 'node:crypto';

export const accountTokenHash=raw=>crypto.createHash('sha256').update(raw).digest('hex');
export const accountCookie=req=>(req.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('wswy_session='))?.slice('wswy_session='.length)||'';
export const accountToken=req=>/^Bearer ([a-f0-9]{64})$/i.exec(req.get('authorization')||'')?.[1]||accountCookie(req);
export const persistentAccountCookie=raw=>`wswy_session=${raw}; HttpOnly; Secure; SameSite=Strict; Path=/grading-api/api/v1; Max-Age=1296000`;
export const clearAccountCookie='wswy_session=; HttpOnly; Secure; SameSite=Strict; Path=/grading-api/api/v1; Max-Age=0';

export async function loadAccountSession(db,req){
  const raw=accountToken(req);
  if(!/^[a-f0-9]{64}$/i.test(raw))return null;
  const result=await db.query(`SELECT s.token_hash,s.account_id,s.selected_user_id,s.selected_role,s.client_type,s.parent_token_hash,s.elevated_until,
      a.phone,a.must_change_password,a.is_platform_admin,a.status AS account_status,
      u.id AS user_id,u.organization_id,u.class_id,u.display_name,u.role,u.student_number,u.teacher_subjects,u.status AS user_status,
      o.name AS organization_name,o.code AS organization_code,o.kind AS organization_kind,o.status AS organization_status
    FROM account_sessions s JOIN login_accounts a ON a.id=s.account_id
    LEFT JOIN organization_users u ON u.id=s.selected_user_id AND u.account_id=s.account_id
    LEFT JOIN organizations o ON o.id=u.organization_id
    WHERE s.token_hash=$1 AND s.last_seen_at>now()-interval '15 days'
      AND (s.parent_token_hash IS NULL OR EXISTS (
        SELECT 1 FROM account_sessions parent WHERE parent.token_hash=s.parent_token_hash
          AND parent.account_id=s.account_id AND parent.selected_role IS NULL
          AND parent.last_seen_at>now()-interval '15 days'))`,[accountTokenHash(raw)]);
  const row=result.rows[0];
  if(!row||row.account_status!=='active')return null;
  if(row.selected_role==='platform_admin'&&!row.is_platform_admin)return null;
  if(row.selected_role&&row.selected_role!=='platform_admin'&&(!row.user_id||row.role!==row.selected_role||row.user_status!=='active'||row.organization_status!=='active'))return null;
  await db.query('UPDATE account_sessions SET last_seen_at=now() WHERE token_hash=$1 OR token_hash=$2',[row.token_hash,row.parent_token_hash]);
  return row;
}
