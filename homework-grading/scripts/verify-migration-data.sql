-- Run via psql -XqAt on the two frozen instances, as the same database role.
-- Only relation identifiers, counts and digests are emitted. No user rows or secrets.
\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL timezone='UTC';
SET LOCAL datestyle='ISO, YMD';
SET LOCAL extra_float_digits=3;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='3min';
DO $scope$
BEGIN
 IF to_regnamespace('workspace') IS NOT NULL THEN
   PERFORM set_config('wswy.classes',coalesce((SELECT string_agg(id::text,',') FROM public.organization_classes),''),true);
 END IF;
END $scope$;
SELECT format($q$
 SELECT %L, count(*), encode(sha256(convert_to(coalesce(string_agg(d,'' ORDER BY d COLLATE "C"),''),'UTF8')),'hex')
 FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS d FROM ONLY %I.%I AS t) s;
$q$,n.nspname||'.'||c.relname,n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
WHERE c.relkind IN ('r','m') AND n.nspname NOT IN ('pg_catalog','information_schema')
AND n.nspname NOT LIKE 'pg\_%' ESCAPE '\' AND c.relispopulated
ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
\gexec
SELECT format('SELECT %L, last_value, is_called FROM %I.%I;',n.nspname||'.'||c.relname,n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
WHERE c.relkind='S' AND n.nspname NOT LIKE 'pg\_%' ESCAPE '\'
ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C"
\gexec
COMMIT;
