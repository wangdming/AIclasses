-- Run with psql -v ON_ERROR_STOP=1 against production immediately before deploy.
-- The check includes class workspaces; looking only at public misses teacher jobs.
DO $$
DECLARE prior text := current_setting('wswy.classes',true); row record; active_count bigint; active_total bigint := 0; checked_tables int := 0;
BEGIN
  IF to_regnamespace('workspace') IS NOT NULL THEN
    PERFORM set_config('wswy.classes',coalesce((SELECT string_agg(id::text,',') FROM public.organization_classes),''),true);
    IF (SELECT count(*) FROM pg_class WHERE relnamespace=to_regnamespace('workspace')
        AND relkind='r' AND relname LIKE '%\_jobs' ESCAPE '\') <> 9 THEN
      RAISE EXCEPTION 'release blocked: missing workspace queues';
    END IF;
  END IF;
  FOR row IN
    SELECT n.nspname AS schema_name,c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='status' AND NOT a.attisdropped
    WHERE c.relkind IN ('r','p') AND c.relname LIKE '%\_jobs' ESCAPE '\'
      AND (n.nspname IN ('public','workspace') OR n.nspname LIKE 'teacher\_class\_%' ESCAPE '\')
    ORDER BY n.nspname,c.relname
  LOOP
    checked_tables:=checked_tables+1;
    EXECUTE format('SELECT count(*) FROM %I.%I WHERE status IN (''claimed'',''processing'',''running'')',row.schema_name,row.table_name)
      INTO active_count;
    IF active_count>0 THEN
      RAISE NOTICE 'active jobs: %.% = %',row.schema_name,row.table_name,active_count;
      active_total:=active_total+active_count;
    END IF;
  END LOOP;
  PERFORM set_config('wswy.classes',coalesce(prior,''),true);
  IF checked_tables=0 THEN
    RAISE EXCEPTION 'release blocked: no job tables found; database or schema selection is wrong';
  END IF;
  IF active_total>0 THEN
    RAISE EXCEPTION 'release blocked: % job(s) currently executing',active_total;
  END IF;
  RAISE NOTICE 'release gate passed: checked % job tables; no executing jobs',checked_tables;
END $$;
