// No persistent SET on pooled connections. Multi-class access is for read-only,
// explicitly authorized aggregates only. Never export the underlying pool client.
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function scopeIds(ids){
  if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'||!idPattern.test(id)))throw Error('班级 ID 无效');
  return [...new Set(ids.map(id=>id.toLowerCase()))].join(',');
}
export const setClass=(client,id)=>client.query("SELECT set_config('wswy.classes',$1,true)",[scopeIds([id])]);
export function workspaceDb(pool,id,{qualified=false}={}){
  return scoped(pool,[id],false,qualified);
}
export function aggregateDb(pool,ids){
  return scoped(pool,ids,true,true);
}
function scoped(pool,ids,readOnly,qualified){
  const classes=scopeIds(ids);
  const start="BEGIN"+(readOnly?" READ ONLY":"")+"; SET LOCAL wswy.classes='"+classes+"';"+
    (qualified?'':' SET LOCAL search_path TO workspace,pg_temp;');
  return {
    async connect(){
      const client=await pool.connect();
      let inTransaction=false,closed=false,broken=false;
      const begin=async()=>{inTransaction=true;await client.query(start);};
      const finish=async(sql)=>{
        try{return await client.query(sql);}
        catch(error){broken=true;throw error;}
        finally{inTransaction=false;}
      };
      return {
        workspace:true,
        async query(sql,args){
          if(closed||broken)throw Error('数据库连接已关闭');
          const command=sql.trim().replace(/;$/,'').toUpperCase();
          if(command==='BEGIN'){
            if(inTransaction)throw Error('不支持嵌套事务');
            return begin();
          }
          if(command==='COMMIT'||command==='ROLLBACK'){
            if(inTransaction)return finish(command);
            if(command==='COMMIT')throw Error('事务未开启');
            return;
          }
          if(/^(BEGIN|COMMIT|ROLLBACK|END|START TRANSACTION)\b/.test(command))throw Error('不支持的事务控制');
          const run=async()=>{
            const result=await client.query(sql,args);
            if(!readOnly&&result?.rows)for(const row of result.rows)delete row.workspace_id;
            return result;
          };
          if(inTransaction)return run();
          try{
            await begin();
            const result=await run();
            await finish('COMMIT');
            return result;
          }catch(error){
            if(inTransaction)await finish('ROLLBACK').catch(()=>{});
            throw error;
          }
        },
        release(){
          if(closed)return;
          closed=true;
          client.release(inTransaction||broken?Error('未安全结束事务，丢弃连接'):undefined);
        }
      };
    },
    async query(...args){
      const client=await this.connect();
      try{return await client.query(...args);}finally{client.release();}
    }
  };
}
