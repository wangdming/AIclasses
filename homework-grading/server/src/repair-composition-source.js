// A narrow offline migration, separate from table consolidation. The legacy
// ALTER TABLE ... ADD COLUMN did not install the CHECK used by CREATE TABLE.
export async function repairCompositionSource(client,gate,{rehearse=false}={}){
  await client.query("BEGIN; SET LOCAL lock_timeout='4s'; SET LOCAL statement_timeout='45s'; SET LOCAL search_path=public");
  try{
    await client.query("SELECT pg_advisory_xact_lock(hashtext('grading-schema:consolidate'))");
    await client.query(gate);
    // Ask this server to deparse the target expression; no dependence on
    // PostgreSQL version-specific whitespace, constraint names or cast syntax.
    await client.query(`CREATE TEMP TABLE source_kind_example(
      source_kind text NOT NULL CHECK(source_kind IN ('photos','pdf'))) ON COMMIT DROP`);
    const {rows}=await client.query(`WITH expected AS (
      SELECT pg_get_expr(conbin,conrelid) AS expr FROM pg_constraint
        WHERE conrelid='pg_temp.source_kind_example'::regclass AND contype='c')
      SELECT n.nspname AS ns, a.attnotnull AND a.atttypid='text'::regtype AS compatible,
        EXISTS (SELECT 1 FROM pg_constraint ck,expected WHERE ck.conrelid=c.oid
          AND ck.contype='c' AND ck.convalidated AND pg_get_expr(ck.conbin,ck.conrelid)=expected.expr) AS present
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='source_kind' AND NOT a.attisdropped
      WHERE c.relname='composition_batches' AND c.relkind='r' AND
        (n.nspname IN ('public','workspace') OR n.nspname ~ '^teacher_class_[0-9a-f]{32}$')
      ORDER BY n.nspname`);
    if(!rows.some(r=>r.ns==='public'))throw Error('缺少作文来源表');
    let added=0;
    for(const {ns,compatible,present} of rows){
      if(!compatible||!/^(?:public|workspace|teacher_class_[0-9a-f]{32})$/.test(ns))
        throw Error('作文来源结构不兼容');
      if(present)continue;
      // Validate all existing rows, without editing them. Any discrepancy rolls back every schema.
      await client.query(`ALTER TABLE "${ns}".composition_batches
        ADD CONSTRAINT composition_source_kind_guard CHECK (source_kind IN ('photos','pdf'))`);
      added++;
    }
    await client.query(gate);
    await client.query(rehearse?'ROLLBACK':'COMMIT');
    return {tables:rows.length,added,rehearse};
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    throw error;
  }
}
