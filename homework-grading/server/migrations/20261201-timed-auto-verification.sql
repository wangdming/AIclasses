-- 既有识别结果改为自动核实展示；保留原始疑点、逐题评分及教师历史操作。
DO $$
DECLARE class_schema text;
BEGIN
  FOR class_schema IN
    SELECT schemaname FROM pg_tables WHERE tablename='timed_homework_groups'
      AND schemaname LIKE 'teacher_class_%'
  LOOP
    EXECUTE format($sql$
      UPDATE %I.timed_homework_groups
      SET analysis=jsonb_set(analysis,'{verification}',
            '{"status":"auto_passed","source":"system"}'::jsonb,true),
          final_score=COALESCE(final_score,CASE
            WHEN jsonb_typeof(analysis->'scoring'->'provisionalScore')='number'
            THEN (analysis #>> '{scoring,provisionalScore}')::numeric
            ELSE NULL END)
      WHERE analysis IS NOT NULL AND status IN ('ready','reviewed')
        AND analysis->'verification' IS NULL
    $sql$,class_schema);
  END LOOP;
END $$;
