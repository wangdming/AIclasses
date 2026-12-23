CREATE TABLE IF NOT EXISTS homeworks (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE homeworks ADD COLUMN IF NOT EXISTS grade_level text;
ALTER TABLE homeworks ADD COLUMN IF NOT EXISTS task_type text;
ALTER TABLE homeworks ADD COLUMN IF NOT EXISTS assignment_prompt text;
ALTER TABLE homeworks ADD COLUMN IF NOT EXISTS rubric text;
ALTER TABLE homeworks ADD COLUMN IF NOT EXISTS created_by uuid;
CREATE TABLE IF NOT EXISTS pages (
  id uuid PRIMARY KEY,
  homework_id uuid NOT NULL REFERENCES homeworks(id) ON DELETE CASCADE,
  image_file text NOT NULL,
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  status text NOT NULL DEFAULT 'processing',
  overall_comment text,
  score jsonb,
  ocr_lines jsonb,
  error_message text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pages_homework_idx ON pages(homework_id);
CREATE TABLE IF NOT EXISTS annotations (
  id uuid PRIMARY KEY,
  page_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  "index" integer NOT NULL,
  anchor jsonb NOT NULL,
  note text NOT NULL,
  quote text,
  suggestion text,
  category text NOT NULL,
  severity text NOT NULL,
  status text NOT NULL,
  source text NOT NULL,
  confidence real,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(page_id, "index")
);
CREATE INDEX IF NOT EXISTS annotations_page_idx ON annotations(page_id, "index");
CREATE TABLE IF NOT EXISTS page_marks (
  id uuid PRIMARY KEY,
  page_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  kind text NOT NULL,
  geometry jsonb NOT NULL,
  color text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS page_marks_page_idx ON page_marks(page_id, created_at);
CREATE TABLE IF NOT EXISTS grading_jobs (
  id uuid PRIMARY KEY,
  page_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS grading_jobs_status_idx ON grading_jobs(status,created_at);
ALTER TABLE grading_jobs ADD COLUMN IF NOT EXISTS prompt_hash text;
ALTER TABLE grading_jobs ADD COLUMN IF NOT EXISTS worker_version text;
ALTER TABLE grading_jobs ADD COLUMN IF NOT EXISTS ocr_lines jsonb;
ALTER TABLE grading_jobs ADD COLUMN IF NOT EXISTS overall_comment text;
CREATE TABLE IF NOT EXISTS grading_events (
  id uuid PRIMARY KEY,
  page_id uuid NOT NULL,
  target_type text NOT NULL,
  target_id uuid,
  job_id uuid,
  actor_type text NOT NULL,
  client_type text NOT NULL,
  actor_key text NOT NULL,
  action text NOT NULL,
  reason_code text,
  reason_note text,
  before_state jsonb,
  after_state jsonb,
  changed_fields text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS grading_events_page_time_idx ON grading_events(page_id,created_at);
CREATE INDEX IF NOT EXISTS grading_events_time_action_idx ON grading_events(created_at,action);
CREATE TABLE IF NOT EXISTS quality_reviews (
  id uuid PRIMARY KEY,
  case_type text NOT NULL CHECK (case_type IN ('suggestion','legacy_suggestion','teacher_addition','empty_job')),
  case_id uuid NOT NULL,
  page_id uuid NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('correct','partial','incorrect','uncertain')),
  issue_type text NOT NULL,
  dataset_split text NOT NULL CHECK (dataset_split IN ('development','holdout')),
  note text,
  reviewer_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(case_type,case_id)
);
CREATE INDEX IF NOT EXISTS quality_reviews_page_idx ON quality_reviews(page_id);
CREATE TABLE IF NOT EXISTS quality_review_history (
  id uuid PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES quality_reviews(id),
  before_state jsonb,
  after_state jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS quality_improvements (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  hypothesis text NOT NULL,
  change_plan text NOT NULL,
  evaluation_plan text NOT NULL,
  outcome_note text,
  status text NOT NULL CHECK (status IN ('idea','testing','accepted','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 学生随记：仅保存代号，不建立姓名、照片或录音字段。
CREATE TABLE IF NOT EXISTS talk_students (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS talk_metrics (
  key text PRIMARY KEY,
  label text NOT NULL,
  low_anchor text NOT NULL,
  high_anchor text NOT NULL,
  builtin boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO talk_metrics(key,label,low_anchor,high_anchor,builtin) VALUES
  ('task_engagement','任务投入','在本次任务中多次离开任务，尚需支持','在本次任务中持续参与并完成关键步骤',true),
  ('class_participation','课堂参与','本次有参与机会但未能进入活动，需支持','本次主动参与提问、讨论或展示',true),
  ('work_habits','作业习惯','本次未按已说明要求检查或完成作业','本次能按要求完成并自主检查',true),
  ('agreed_rules','遵守约定','本次经提醒仍难以遵守已说明的约定','本次能自主遵守已说明的约定',true),
  ('peer_cooperation','同伴合作','本次合作中需较多引导才能参与或倾听','本次能倾听、承担任务并完成交接',true),
  ('help_seeking','主动求助','本次遇到困难时尚难说明需要的帮助','本次能描述困难并寻求适当支持',true),
  ('self_management','自我管理','本次需多次提醒才能准备或转换任务','本次能按情境自主准备和转换任务',true),
  ('feedback_action','反馈后行动','本次收到反馈后尚未尝试可行的改进','本次能根据反馈尝试并说明调整',true)
ON CONFLICT(key) DO NOTHING;
CREATE TABLE IF NOT EXISTS talk_notes (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES talk_students(id) ON DELETE CASCADE,
  occurred_at timestamptz NOT NULL,
  scene text NOT NULL,
  topic text NOT NULL,
  facts text NOT NULL,
  student_view text,
  next_step text,
  followup_on date,
  scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  behaviors jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS talk_notes_student_time_idx ON talk_notes(student_id,occurred_at DESC);
CREATE INDEX IF NOT EXISTS talk_notes_time_idx ON talk_notes(occurred_at DESC);
CREATE TABLE IF NOT EXISTS talk_changes (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES talk_students(id) ON DELETE CASCADE,
  note_id uuid NOT NULL,
  action text NOT NULL,
  actor_key text NOT NULL,
  changed_fields text[] NOT NULL DEFAULT '{}',
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS talk_changes_student_time_idx ON talk_changes(student_id,changed_at DESC);

-- 教师谈话记录：按班级 schema 隔离；学生 ID 来自组织名册，创建者用于教师本人记录隔离。
CREATE TABLE IF NOT EXISTS teacher_talk_records (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL,
  created_by uuid NOT NULL,
  occurred_on date NOT NULL,
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 800),
  ratings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(ratings)='object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE teacher_talk_records ADD COLUMN IF NOT EXISTS rating_notes jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE teacher_talk_records DROP CONSTRAINT IF EXISTS teacher_talk_records_content_check;
ALTER TABLE teacher_talk_records ADD CONSTRAINT teacher_talk_records_content_check CHECK (char_length(content) BETWEEN 1 AND 800);
CREATE TABLE IF NOT EXISTS teacher_talk_rating_items (
  key text NOT NULL,
  created_by uuid NOT NULL,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 24),
  active boolean NOT NULL DEFAULT true,
  deleted boolean NOT NULL DEFAULT false,
  builtin boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(created_by,key)
);
ALTER TABLE teacher_talk_rating_items ADD COLUMN IF NOT EXISTS deleted boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS teacher_talk_rating_items_owner_idx ON teacher_talk_rating_items(created_by,sort_order,created_at);
CREATE INDEX IF NOT EXISTS teacher_talk_records_owner_time_idx ON teacher_talk_records(created_by,occurred_on DESC,created_at DESC);
CREATE INDEX IF NOT EXISTS teacher_talk_records_student_time_idx ON teacher_talk_records(student_id,occurred_on DESC);

-- 作文草稿与作文本分别管理；草稿保留每次 AI 输出和教师审定记录。
CREATE TABLE IF NOT EXISTS essay_drafts (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  grade_level text NOT NULL,
  assignment_prompt text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE essay_drafts ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'essay';
ALTER TABLE essay_drafts ADD COLUMN IF NOT EXISTS grouping_meta jsonb;
ALTER TABLE essay_drafts ADD COLUMN IF NOT EXISTS class_name text;
ALTER TABLE essay_drafts ADD COLUMN IF NOT EXISTS created_by uuid;
CREATE INDEX IF NOT EXISTS essay_drafts_kind_created_idx ON essay_drafts(kind,created_at DESC);
CREATE TABLE IF NOT EXISTS essay_draft_pages (
  id uuid PRIMARY KEY,
  draft_id uuid NOT NULL REFERENCES essay_drafts(id) ON DELETE CASCADE,
  image_file text NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  page_order integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(draft_id,page_order)
);
CREATE TABLE IF NOT EXISTS essay_draft_jobs (
  id uuid PRIMARY KEY,
  draft_id uuid NOT NULL REFERENCES essay_drafts(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued',
  mode text NOT NULL,
  page_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_override text,
  original_text text,
  polished_text text,
  change_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  uncertainties jsonb NOT NULL DEFAULT '[]'::jsonb,
  teacher_original_text text,
  teacher_polished_text text,
  reviewed_at timestamptz,
  error_message text,
  attempts integer NOT NULL DEFAULT 0,
  prompt_hash text,
  worker_version text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS essay_draft_jobs_queue_idx ON essay_draft_jobs(status,created_at);
CREATE INDEX IF NOT EXISTS essay_draft_jobs_draft_idx ON essay_draft_jobs(draft_id,created_at DESC);
ALTER TABLE essay_draft_jobs ADD COLUMN IF NOT EXISTS review_source text;
ALTER TABLE essay_draft_jobs DROP CONSTRAINT IF EXISTS essay_draft_jobs_review_source_check;
ALTER TABLE essay_draft_jobs ADD CONSTRAINT essay_draft_jobs_review_source_check CHECK (review_source IN ('auto','teacher','system'));
CREATE TABLE IF NOT EXISTS essay_draft_events (
  id uuid PRIMARY KEY,
  draft_id uuid NOT NULL REFERENCES essay_drafts(id) ON DELETE CASCADE,
  job_id uuid,
  action text NOT NULL,
  changed_fields text[] NOT NULL DEFAULT '{}',
  before_state jsonb,
  after_state jsonb,
  actor_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE essay_draft_events ADD COLUMN IF NOT EXISTS before_state jsonb;
ALTER TABLE essay_draft_events ADD COLUMN IF NOT EXISTS after_state jsonb;
CREATE INDEX IF NOT EXISTS essay_draft_events_draft_idx ON essay_draft_events(draft_id,created_at);

-- 教师确认的 OCR 身份纠正，按班级工作空间隔离；来源草稿删除后仍可复用。
CREATE TABLE IF NOT EXISTS student_identity_corrections (
  id uuid PRIMARY KEY,
  source_draft_id uuid REFERENCES essay_drafts(id) ON DELETE SET NULL,
  detected_name text NOT NULL DEFAULT '',
  detected_number text NOT NULL DEFAULT '',
  normalized_detected_name text NOT NULL DEFAULT '',
  normalized_detected_number text NOT NULL DEFAULT '',
  student_id uuid NOT NULL,
  correct_name text NOT NULL,
  correct_number text NOT NULL DEFAULT '',
  actor_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  use_count integer NOT NULL DEFAULT 0,
  CHECK (normalized_detected_name <> '' OR normalized_detected_number <> '')
);
ALTER TABLE student_identity_corrections ALTER COLUMN source_draft_id DROP NOT NULL;
ALTER TABLE student_identity_corrections DROP CONSTRAINT IF EXISTS student_identity_corrections_source_draft_id_fkey;
ALTER TABLE student_identity_corrections ADD CONSTRAINT student_identity_corrections_source_draft_id_fkey FOREIGN KEY(source_draft_id) REFERENCES essay_drafts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS student_identity_corrections_name_idx ON student_identity_corrections(normalized_detected_name) WHERE normalized_detected_name <> '';
CREATE INDEX IF NOT EXISTS student_identity_corrections_number_idx ON student_identity_corrections(normalized_detected_number) WHERE normalized_detected_number <> '';

CREATE TABLE IF NOT EXISTS essay_import_jobs (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES essay_drafts(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued',
  page_ids jsonb NOT NULL,
  result jsonb,
  attempts integer NOT NULL DEFAULT 0,
  error_message text,
  prompt_hash text,
  worker_version text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS essay_import_jobs_queue_idx ON essay_import_jobs(status,created_at);
CREATE INDEX IF NOT EXISTS essay_import_jobs_batch_idx ON essay_import_jobs(batch_id,created_at DESC);

-- 作文旁批与润色草稿分开保存。照片保持上传原始字节；评分须有适用年级的标准。
CREATE TABLE IF NOT EXISTS composition_batches (
  id uuid PRIMARY KEY,
  grade_level text NOT NULL,
  class_name text NOT NULL,
  source_kind text NOT NULL DEFAULT 'photos' CHECK (source_kind IN ('photos','pdf')),
  source_name text,
  status text NOT NULL DEFAULT 'uploading',
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE composition_batches ADD COLUMN IF NOT EXISTS source_kind text NOT NULL DEFAULT 'photos';
ALTER TABLE composition_batches ADD COLUMN IF NOT EXISTS source_name text;
ALTER TABLE composition_batches ADD COLUMN IF NOT EXISTS created_by uuid;
CREATE INDEX IF NOT EXISTS composition_batches_created_idx ON composition_batches(created_at DESC);
CREATE TABLE IF NOT EXISTS composition_photos (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES composition_batches(id) ON DELETE CASCADE,
  slot_no integer NOT NULL CHECK(slot_no BETWEEN 1 AND 150),
  source_fingerprint char(40) NOT NULL,
  image_file text,
  image_format text,
  width integer,
  height integer,
  upload_sha256 char(64),
  created_at timestamptz NOT NULL DEFAULT now(),
  uploaded_at timestamptz,
  UNIQUE(batch_id,slot_no),UNIQUE(batch_id,source_fingerprint)
);
-- 既有数据库仍可能保留 100 页的校验约束。
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='composition_photos'::regclass
      AND conname='composition_photos_slot_no_check'
      AND pg_get_constraintdef(oid) NOT LIKE '%150%'
  ) THEN
    ALTER TABLE composition_photos DROP CONSTRAINT composition_photos_slot_no_check;
    ALTER TABLE composition_photos ADD CONSTRAINT composition_photos_slot_no_check
      CHECK (slot_no BETWEEN 1 AND 150);
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS composition_import_jobs (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES composition_batches(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued',
  result jsonb,
  error_message text,
  attempts integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE composition_import_jobs ADD COLUMN IF NOT EXISTS prompt_hash text;
ALTER TABLE composition_import_jobs ADD COLUMN IF NOT EXISTS worker_version text;
CREATE INDEX IF NOT EXISTS composition_import_jobs_queue_idx ON composition_import_jobs(status,created_at);
CREATE TABLE IF NOT EXISTS compositions (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES composition_batches(id) ON DELETE CASCADE,
  title text NOT NULL,
  student_id uuid,
  student_name text,
  student_number numeric(40,0),
  detected_name text,
  detected_number text,
  identity_status text NOT NULL DEFAULT 'needs_identity',
  identity_note text,
  completion text NOT NULL DEFAULT 'unknown',
  source_photo_numbers integer[] NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  rubric_id text,
  rubric_version text,
  score jsonb,
  overall_comment text,
  teacher_score jsonb,
  teacher_comment text,
  reviewed_at timestamptz,
  review_source text CHECK (review_source IN ('auto','teacher','system')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS compositions_created_idx ON compositions(created_at DESC);
ALTER TABLE compositions ADD COLUMN IF NOT EXISTS review_source text;
ALTER TABLE compositions DROP CONSTRAINT IF EXISTS compositions_review_source_check;
ALTER TABLE compositions ADD CONSTRAINT compositions_review_source_check CHECK (review_source IN ('auto','teacher','system'));
CREATE INDEX IF NOT EXISTS compositions_batch_idx ON compositions(batch_id);
DO $$ BEGIN
  IF (SELECT format_type(atttypid,atttypmod) FROM pg_attribute WHERE attrelid='compositions'::regclass AND attname='student_number' AND NOT attisdropped) <> 'numeric(40,0)' THEN
    IF EXISTS (SELECT 1 FROM compositions WHERE student_number IS NOT NULL AND student_number::text !~ '^(0|[1-9][0-9]{0,39})$') THEN
      RAISE EXCEPTION 'compositions.student_number contains values that cannot be converted without changing student identifiers';
    END IF;
    ALTER TABLE compositions ALTER COLUMN student_number TYPE numeric(40,0) USING student_number::numeric(40,0);
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS composition_group_photos (
  composition_id uuid NOT NULL REFERENCES compositions(id) ON DELETE CASCADE,
  photo_id uuid NOT NULL REFERENCES composition_photos(id) ON DELETE CASCADE,
  page_order integer NOT NULL,
  PRIMARY KEY(composition_id,photo_id),UNIQUE(composition_id,page_order)
);
CREATE TABLE IF NOT EXISTS composition_grading_jobs (
  id uuid PRIMARY KEY,
  composition_id uuid NOT NULL REFERENCES compositions(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0,
  error_message text,
  prompt_hash text,
  worker_version text,
  claimed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS composition_grading_jobs_queue_idx ON composition_grading_jobs(status,created_at);
CREATE TABLE IF NOT EXISTS composition_annotations (
  id uuid PRIMARY KEY,
  composition_id uuid NOT NULL REFERENCES compositions(id) ON DELETE CASCADE,
  photo_id uuid NOT NULL REFERENCES composition_photos(id) ON DELETE CASCADE,
  page_order integer NOT NULL,
  note text NOT NULL,
  quote text,
  category text NOT NULL,
  anchor jsonb,
  source text NOT NULL DEFAULT 'ai',
  teacher_note text,
  reviewed_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE composition_annotations ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE INDEX IF NOT EXISTS composition_annotations_case_idx ON composition_annotations(composition_id,page_order);

-- 导入批次的固定照片位置；服务器状态用于中断后的对账与幂等重试。
CREATE TABLE IF NOT EXISTS essay_import_slots (
  batch_id uuid NOT NULL REFERENCES essay_drafts(id) ON DELETE CASCADE,
  slot_no integer NOT NULL CHECK (slot_no BETWEEN 1 AND 100),
  source_fingerprint char(64) NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','uploaded')),
  page_id uuid REFERENCES essay_draft_pages(id) ON DELETE SET NULL,
  upload_sha256 char(64),
  created_at timestamptz NOT NULL DEFAULT now(),
  uploaded_at timestamptz,
  PRIMARY KEY (batch_id,slot_no),
  UNIQUE (batch_id,source_fingerprint)
);
-- 旧部署的 CREATE TABLE IF NOT EXISTS 不会更新已有的 20 张校验。
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='essay_import_slots'::regclass
      AND conname='essay_import_slots_slot_no_check'
      AND pg_get_constraintdef(oid) NOT LIKE '%100%'
  ) THEN
    ALTER TABLE essay_import_slots DROP CONSTRAINT essay_import_slots_slot_no_check;
    ALTER TABLE essay_import_slots ADD CONSTRAINT essay_import_slots_slot_no_check
      CHECK (slot_no BETWEEN 1 AND 100);
  END IF;
END $$;


ALTER TABLE essay_draft_jobs ADD COLUMN IF NOT EXISTS edit_version integer NOT NULL DEFAULT 1;
CREATE OR REPLACE FUNCTION bump_essay_draft_jobs_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.edit_version := OLD.edit_version + 1;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS bump_edit_version ON essay_draft_jobs;
CREATE TRIGGER bump_edit_version BEFORE UPDATE ON essay_draft_jobs
  FOR EACH ROW EXECUTE FUNCTION bump_essay_draft_jobs_version();

ALTER TABLE compositions ADD COLUMN IF NOT EXISTS edit_version integer NOT NULL DEFAULT 1;
CREATE OR REPLACE FUNCTION bump_compositions_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.edit_version := OLD.edit_version + 1;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS bump_edit_version ON compositions;
CREATE TRIGGER bump_edit_version BEFORE UPDATE ON compositions
  FOR EACH ROW EXECUTE FUNCTION bump_compositions_version();

-- 组织与账号：管理员先创建组织，再创建学段、班级和成员。
CREATE TABLE IF NOT EXISTS platform_subjects (
  code text PRIMARY KEY,
  name text NOT NULL,
  sort_order integer NOT NULL,
  available boolean NOT NULL DEFAULT false
);
INSERT INTO platform_subjects(code,name,sort_order,available) VALUES
  ('chinese','语文',1,true),('math','数学',2,false),('english','英语',3,false)
ON CONFLICT (code) DO NOTHING;
UPDATE platform_subjects SET available=true WHERE code='english';
CREATE TABLE IF NOT EXISTS platform_subject_features (
  subject_code text NOT NULL REFERENCES platform_subjects(code),
  permission_key text NOT NULL,
  available boolean NOT NULL DEFAULT false,
  PRIMARY KEY(subject_code,permission_key)
);
INSERT INTO platform_subject_features(subject_code,permission_key,available) VALUES
  ('chinese','teaching.cycle.use',true),('chinese','grading.use',true),
  ('chinese','drafts.use',true),('chinese','talks.use',true),('chinese','homework.design.use',false)
ON CONFLICT (subject_code,permission_key) DO NOTHING;
INSERT INTO platform_subject_features(subject_code,permission_key,available)
VALUES('chinese','homework.assign.use',true)
ON CONFLICT (subject_code,permission_key) DO NOTHING;
INSERT INTO platform_subject_features(subject_code,permission_key,available)
VALUES('chinese','timed_homework.use',true)
ON CONFLICT (subject_code,permission_key) DO NOTHING;
INSERT INTO platform_subject_features(subject_code,permission_key,available)
VALUES('english','timed_homework.use',true)
ON CONFLICT (subject_code,permission_key) DO UPDATE SET available=true;
INSERT INTO platform_subject_features(subject_code,permission_key,available)
VALUES('chinese','student.profile.use',true),('chinese','student.practice.use',true)
ON CONFLICT (subject_code,permission_key) DO NOTHING;
CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9-]{4,24}$'),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('school','organization','enterprise')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS organization_worker_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  max_concurrent integer NOT NULL CHECK (max_concurrent BETWEEN 1 AND 100),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS organization_grades (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id), UNIQUE (organization_id,name)
);
CREATE TABLE IF NOT EXISTS organization_classes (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  grade_id uuid NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id), UNIQUE (grade_id,name),
  FOREIGN KEY (organization_id,grade_id) REFERENCES organization_grades(organization_id,id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS worker_school_leases (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  class_id uuid NOT NULL REFERENCES organization_classes(id) ON DELETE CASCADE,
  worker_key text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS worker_school_leases_active_idx ON worker_school_leases(organization_id,expires_at);
CREATE TABLE IF NOT EXISTS organization_users (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  class_id uuid,
  login_name text NOT NULL CHECK (login_name ~ '^[a-z0-9._-]{3,32}$'),
  phone text,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('leader','teacher','student')),
  student_number numeric(40,0),
  password_hash text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,login_name),
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id) ON DELETE RESTRICT,
  CHECK ((role='student' AND class_id IS NOT NULL) OR (role<>'student' AND class_id IS NULL))
);
DO $$ BEGIN
  IF (SELECT format_type(atttypid,atttypmod) FROM pg_attribute WHERE attrelid='organization_users'::regclass AND attname='student_number' AND NOT attisdropped) <> 'numeric(40,0)' THEN
    IF EXISTS (SELECT 1 FROM organization_users WHERE student_number IS NOT NULL AND student_number::text !~ '^(0|[1-9][0-9]{0,39})$') THEN
      RAISE EXCEPTION 'organization_users.student_number contains values that cannot be converted without changing student identifiers';
    END IF;
    ALTER TABLE organization_users ALTER COLUMN student_number TYPE numeric(40,0) USING student_number::numeric(40,0);
  END IF;
END $$;
ALTER TABLE organization_users ADD COLUMN IF NOT EXISTS phone text;
DROP INDEX IF EXISTS organization_users_phone_unique_idx;
CREATE TABLE IF NOT EXISTS login_accounts (
  id uuid PRIMARY KEY,
  phone text NOT NULL UNIQUE CHECK (phone ~ '^1[3-9][0-9]{9}$'),
  password_hash text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT true,
  is_platform_admin boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE organization_users ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES login_accounts(id) ON DELETE RESTRICT;
ALTER TABLE organization_users ADD COLUMN IF NOT EXISTS teacher_subjects text[] NOT NULL DEFAULT '{}';
ALTER TABLE organization_users DROP CONSTRAINT IF EXISTS organization_users_teacher_subjects_check;
ALTER TABLE organization_users ADD CONSTRAINT organization_users_teacher_subjects_check
  CHECK (teacher_subjects <@ ARRAY['chinese','math','english']::text[] AND (role='teacher' OR cardinality(teacher_subjects)=0));
CREATE UNIQUE INDEX IF NOT EXISTS organization_users_account_role_idx ON organization_users(organization_id,account_id,role) WHERE account_id IS NOT NULL;
ALTER TABLE organization_users DROP CONSTRAINT IF EXISTS organization_users_phone_format_check;
ALTER TABLE organization_users ADD CONSTRAINT organization_users_phone_format_check CHECK (phone IS NULL OR phone ~ '^1[3-9][0-9]{9}$');
ALTER TABLE organization_users DROP CONSTRAINT IF EXISTS organization_users_role_check;
ALTER TABLE organization_users ADD CONSTRAINT organization_users_role_check CHECK (role IN ('school_admin','leader','teacher','student'));
CREATE UNIQUE INDEX IF NOT EXISTS organization_students_number_idx ON organization_users(organization_id,class_id,student_number)
  WHERE role='student' AND student_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS organization_users_lookup_idx ON organization_users(organization_id,role,status);
CREATE UNIQUE INDEX IF NOT EXISTS organization_users_tenant_id_idx ON organization_users(organization_id,id);
CREATE TABLE IF NOT EXISTS organization_permissions (
  key text PRIMARY KEY,
  title text NOT NULL,
  description text NOT NULL,
  implemented boolean NOT NULL DEFAULT true
);
INSERT INTO organization_permissions(key,title,description,implemented) VALUES
  ('portal.view','个人门户','登录后查看本人和所属组织',true),
  ('profile.change_password','修改密码','首次登录或管理员重置后设置新密码',true),
  ('school.structure.view','查看年级班级','查看本人所属组织的年级和班级名称',true),
  ('school.directory.view','查看组织成员','查看本组织成员及学生班级信息',true),
  ('school.members.manage','维护本校教师','学校管理员维护本校教师和任教关系；学校管理员账号由平台维护',true),
  ('school.roster.manage','维护本校名册','学校管理员维护本校年级、班级和学生名册',true),
  ('school.roster.import','导入负责班级名册','教师仅向本人负责的已有班级导入学生名册',true),
  ('school.roster.view','查看本人班级名册','教师只读查看本人负责班级的学生名册',true),
  ('teaching.cycle.use','教学改进记录','记录已核对的错误证据、下一课调整与复核结果',true),
  ('grading.use','作业旁批','按负责班级隔离的照片、旁批和审核',true),
  ('drafts.use','作文草稿润色','按负责班级隔离的草稿、批量导入和 Word 导出',true),
  ('talks.use','谈话随记','按负责班级隔离的随记和趋势',true),
  ('homework.design.use','作业设计','需求重新设计期间暂停开放',false),
  ('homework.assign.use','布置与收取作业','教师给负责班级布置照片作业并查看提交',true),
  ('timed_homework.use','限时作业批改','按负责班级识别限时作业并由教师审定',true),
  ('student.profile.use','长期学情','教师按本人班级核对并发布学生长期学情；班级开关默认关闭',true),
  ('student.practice.use','逐人练习','教师依据已发布学情和本人原创资源核对并发放逐人练习；班级开关默认关闭',true),
  ('student.homework.view','学生课业','学生端功能尚未设计',false)
ON CONFLICT (key) DO UPDATE SET title=EXCLUDED.title,description=EXCLUDED.description,implemented=EXCLUDED.implemented;
CREATE TABLE IF NOT EXISTS organization_role_permissions (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('leader','teacher','student')),
  permission_key text NOT NULL REFERENCES organization_permissions(key),
  allowed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id,role,permission_key)
);
ALTER TABLE organization_role_permissions DROP CONSTRAINT IF EXISTS organization_role_permissions_role_check;
ALTER TABLE organization_role_permissions ADD CONSTRAINT organization_role_permissions_role_check CHECK (role IN ('school_admin','leader','teacher','student'));
CREATE TABLE IF NOT EXISTS organization_teacher_classes (
  organization_id uuid NOT NULL,
  teacher_id uuid NOT NULL,
  class_id uuid NOT NULL,
  is_homeroom boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (teacher_id,class_id),
  FOREIGN KEY (organization_id,teacher_id) REFERENCES organization_users(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS organization_one_homeroom_teacher_per_class
  ON organization_teacher_classes(class_id) WHERE is_homeroom;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT id,'teacher','teaching.cycle.use',true FROM organizations
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT o.id,'teacher',p.key,true FROM organizations o CROSS JOIN organization_permissions p
WHERE p.key IN ('grading.use','drafts.use','talks.use','homework.design.use')
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT o.id,'teacher','homework.assign.use',true FROM organizations o
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT o.id,'teacher','timed_homework.use',true FROM organizations o
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT o.id,'teacher','student.profile.use',true FROM organizations o
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT o.id,'teacher','student.practice.use',true FROM organizations o
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT o.id,'school_admin',p.key,true FROM organizations o CROSS JOIN organization_permissions p
WHERE p.key IN ('portal.view','profile.change_password','school.structure.view','school.directory.view','school.members.manage','school.roster.manage')
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT o.id,'teacher','school.roster.manage',true FROM organizations o
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT o.id,'teacher','school.roster.view',true FROM organizations o
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
SELECT o.id,'teacher','school.roster.import',true FROM organizations o
ON CONFLICT (organization_id,role,permission_key) DO NOTHING;
CREATE TABLE IF NOT EXISTS organization_user_permissions (
  user_id uuid NOT NULL REFERENCES organization_users(id) ON DELETE CASCADE,
  permission_key text NOT NULL REFERENCES organization_permissions(key),
  allowed boolean NOT NULL,
  PRIMARY KEY (user_id,permission_key)
);
CREATE TABLE IF NOT EXISTS organization_sessions (
  token_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES organization_users(id) ON DELETE CASCADE,
  client_type text NOT NULL CHECK (client_type IN ('web','mini')),
  expires_at timestamptz NOT NULL,
  login_ip inet,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE organization_sessions ALTER COLUMN expires_at DROP NOT NULL;
ALTER TABLE organization_sessions ADD COLUMN IF NOT EXISTS login_ip inet;
CREATE TABLE IF NOT EXISTS organization_login_events (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES organization_users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  login_ip inet NOT NULL,
  client_type text NOT NULL CHECK (client_type IN ('web','mini')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS organization_login_events_user_time_idx ON organization_login_events(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS organization_sessions_user_idx ON organization_sessions(user_id);

CREATE TABLE IF NOT EXISTS account_sessions (
  token_hash char(64) PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES login_accounts(id) ON DELETE CASCADE,
  selected_user_id uuid REFERENCES organization_users(id) ON DELETE SET NULL,
  selected_role text CHECK (selected_role IN ('platform_admin','school_admin','leader','teacher','student')),
  client_type text NOT NULL CHECK (client_type IN ('web','mini')),
  login_ip inet NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  parent_token_hash char(64) REFERENCES account_sessions(token_hash) ON DELETE CASCADE,
  elevated_until timestamptz,
  CHECK ((selected_role='platform_admin' AND selected_user_id IS NULL) OR (selected_role IS DISTINCT FROM 'platform_admin'))
);
ALTER TABLE account_sessions ADD COLUMN IF NOT EXISTS parent_token_hash char(64) REFERENCES account_sessions(token_hash) ON DELETE CASCADE;
ALTER TABLE account_sessions ADD COLUMN IF NOT EXISTS elevated_until timestamptz;
CREATE INDEX IF NOT EXISTS account_sessions_account_idx ON account_sessions(account_id);
CREATE INDEX IF NOT EXISTS account_sessions_parent_idx ON account_sessions(parent_token_hash);
CREATE TABLE IF NOT EXISTS account_role_events (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES login_accounts(id) ON DELETE CASCADE,
  membership_id uuid REFERENCES organization_users(id) ON DELETE SET NULL,
  role text NOT NULL,
  login_ip inet NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_role_events_account_time_idx ON account_role_events(account_id,created_at DESC);
CREATE TABLE IF NOT EXISTS account_login_events (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES login_accounts(id) ON DELETE CASCADE,
  login_ip inet NOT NULL,
  client_type text NOT NULL CHECK (client_type IN ('web','mini')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_login_events_account_time_idx ON account_login_events(account_id,created_at DESC);

CREATE TABLE IF NOT EXISTS platform_admin_sessions (
  token_hash char(64) PRIMARY KEY,
  login_ip inet NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS platform_admin_login_events (
  id uuid PRIMARY KEY,
  login_ip inet NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_admin_login_events_time_idx ON platform_admin_login_events(created_at DESC);

CREATE TABLE IF NOT EXISTS teaching_cycles (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  class_id uuid NOT NULL,
  created_by uuid NOT NULL,
  subject text NOT NULL CHECK (subject IN ('语文','数学','英语','其他')),
  topic text NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('课堂作业','家庭作业','随堂练习','课堂观察')),
  sample_size integer CHECK (sample_size BETWEEN 1 AND 1000),
  affected_count integer CHECK (affected_count BETWEEN 0 AND 1000),
  finding text NOT NULL,
  evidence_note text NOT NULL,
  planned_change text NOT NULL,
  check_task text NOT NULL,
  check_result text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','implemented','rechecked')),
  version integer NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id),
  FOREIGN KEY (organization_id,created_by) REFERENCES organization_users(organization_id,id),
  CHECK ((sample_size IS NULL AND affected_count IS NULL) OR (sample_size IS NOT NULL AND affected_count IS NOT NULL AND affected_count<=sample_size))
);
CREATE INDEX IF NOT EXISTS teaching_cycles_owner_idx ON teaching_cycles(organization_id,created_by,updated_at DESC);
CREATE TABLE IF NOT EXISTS teaching_cycle_events (
  id uuid PRIMARY KEY,
  cycle_id uuid NOT NULL REFERENCES teaching_cycles(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES organization_users(id) ON DELETE RESTRICT,
  action text NOT NULL,
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS organization_account_audit (
  id uuid PRIMARY KEY,
  organization_id uuid,
  user_id uuid,
  action text NOT NULL,
  actor_kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS student_evidence_access_events (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  source_kind text NOT NULL,
  source_class_id uuid,
  source_record_id uuid,
  action text NOT NULL CHECK (action IN ('timeline_viewed','original_viewed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY (organization_id,actor_id) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS student_evidence_access_student_time_idx
  ON student_evidence_access_events(organization_id,student_id,created_at DESC);
CREATE TABLE IF NOT EXISTS student_profile_class_settings (
  organization_id uuid NOT NULL,
  class_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,class_id),
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id),
  FOREIGN KEY (organization_id,updated_by) REFERENCES organization_users(organization_id,id)
);
CREATE TABLE IF NOT EXISTS student_profile_versions (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  student_id uuid NOT NULL,
  class_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','rejected','published','superseded','stale')),
  evidence_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence_snapshot)='array'),
  claims jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(claims)='array'),
  caveats jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(caveats)='array'),
  model_id text,
  prompt_version text,
  parent_version_id uuid REFERENCES student_profile_versions(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id),
  FOREIGN KEY (organization_id,created_by) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY (organization_id,reviewed_by) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS student_profile_versions_student_time_idx
  ON student_profile_versions(organization_id,student_id,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS student_profile_one_published_idx
  ON student_profile_versions(organization_id,student_id) WHERE status='published';
CREATE TABLE IF NOT EXISTS student_profile_events (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  student_id uuid NOT NULL,
  version_id uuid NOT NULL REFERENCES student_profile_versions(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('draft_saved','draft_rejected','profile_published')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY (organization_id,actor_id) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS student_profile_events_student_time_idx
  ON student_profile_events(organization_id,student_id,created_at DESC);
CREATE TABLE IF NOT EXISTS student_profile_jobs (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  class_id uuid NOT NULL,
  student_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  evidence_snapshot jsonb NOT NULL CHECK (jsonb_typeof(evidence_snapshot)='array'),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','failed')),
  draft_version_id uuid REFERENCES student_profile_versions(id) ON DELETE RESTRICT,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz,
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id),
  FOREIGN KEY (organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY (organization_id,requested_by) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS student_profile_jobs_queue_idx
  ON student_profile_jobs(class_id,status,created_at);
-- 平台 AI 模型目录、配置与用量只属于全局 schema，不进入班级私有工作区。
CREATE TABLE IF NOT EXISTS ai_model_catalog (
  id text PRIMARY KEY,
  owned_by text NOT NULL,
  api_created_at bigint,
  available boolean NOT NULL DEFAULT true,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz
);
CREATE TABLE IF NOT EXISTS ai_model_sync_runs (
  id uuid PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('ok','failed')),
  item_count integer NOT NULL DEFAULT 0 CHECK (item_count >= 0),
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_runtime_config (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id=1),
  model_id text NOT NULL,
  reasoning_effort text NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES login_accounts(id) ON DELETE SET NULL
);
INSERT INTO ai_runtime_config(id,model_id,reasoning_effort) VALUES(1,'gpt-6-sol','medium') ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS ai_model_validation_jobs (
  id uuid PRIMARY KEY,
  model_id text NOT NULL,
  reasoning_effort text NOT NULL,
  requested_by uuid REFERENCES login_accounts(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','failed')),
  claimed_at timestamptz,
  completed_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_model_validation_one_pending_idx ON ai_model_validation_jobs ((true))
  WHERE status IN ('queued','processing');
CREATE TABLE IF NOT EXISTS ai_runtime_config_events (
  id uuid PRIMARY KEY,
  validation_job_id uuid NOT NULL REFERENCES ai_model_validation_jobs(id) ON DELETE RESTRICT,
  old_model_id text NOT NULL,
  new_model_id text NOT NULL,
  old_reasoning_effort text NOT NULL,
  new_reasoning_effort text NOT NULL,
  requested_by uuid REFERENCES login_accounts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_usage_records (
  id uuid PRIMARY KEY,
  job_kind text NOT NULL,
  job_id uuid,
  class_id uuid,
  user_id uuid,
  model_id text NOT NULL,
  agent_id text,
  reasoning_effort text NOT NULL,
  status text NOT NULL CHECK (status IN ('completed','failed')),
  input_tokens integer CHECK (input_tokens >= 0),
  cached_input_tokens integer CHECK (cached_input_tokens >= 0),
  output_tokens integer CHECK (output_tokens >= 0),
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_usage_records_time_idx ON ai_usage_records(created_at DESC);
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS agent_id text;
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS user_id uuid;
CREATE INDEX IF NOT EXISTS ai_usage_records_model_kind_idx ON ai_usage_records(model_id,job_kind,created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_records_class_time_idx ON ai_usage_records(class_id,created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_records_user_kind_time_idx ON ai_usage_records(user_id,job_kind,created_at DESC);
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS task_key text;
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS attempt_no integer;
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS prompt_hash char(64);
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS worker_version text;
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS request_started_at timestamptz;
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS response_finished_at timestamptz;
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS image_count integer;
ALTER TABLE ai_usage_records ADD COLUMN IF NOT EXISTS image_bytes bigint;
CREATE INDEX IF NOT EXISTS ai_usage_records_job_task_idx ON ai_usage_records(class_id,job_id,task_key,request_started_at);

-- Prompt text is immutable per task/version. Runtime bindings can change without
-- rewriting the history, and validation status is independent from activation.
CREATE TABLE IF NOT EXISTS ai_prompt_versions (
  id uuid PRIMARY KEY,
  task_key text NOT NULL CHECK (task_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  version integer NOT NULL CHECK (version > 0),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  prompt_text text NOT NULL CHECK (length(prompt_text) BETWEEN 1 AND 100000),
  sha256 char(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  validation_status text NOT NULL DEFAULT 'candidate'
    CHECK (validation_status IN ('candidate','tested','approved','retired')),
  source_note text NOT NULL DEFAULT '',
  output_contract jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES login_accounts(id) ON DELETE SET NULL,
  UNIQUE (task_key,version),
  UNIQUE (task_key,sha256),
  UNIQUE (id,task_key)
);
CREATE INDEX IF NOT EXISTS ai_prompt_versions_task_idx ON ai_prompt_versions(task_key,version DESC);
CREATE TABLE IF NOT EXISTS ai_prompt_bindings (
  task_key text PRIMARY KEY,
  prompt_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES login_accounts(id) ON DELETE SET NULL,
  FOREIGN KEY (prompt_id,task_key) REFERENCES ai_prompt_versions(id,task_key) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS ai_prompt_binding_events (
  id uuid PRIMARY KEY,
  task_key text NOT NULL,
  old_prompt_id uuid REFERENCES ai_prompt_versions(id) ON DELETE RESTRICT,
  new_prompt_id uuid NOT NULL REFERENCES ai_prompt_versions(id) ON DELETE RESTRICT,
  reason text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  changed_by uuid REFERENCES login_accounts(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS ai_prompt_binding_events_time_idx ON ai_prompt_binding_events(changed_at DESC);

-- Domestic inference agents are configured separately from the legacy Codex
-- model setting so the live Mac worker is unaffected during migration.
CREATE TABLE IF NOT EXISTS ai_agent_catalog (
  agent_id text PRIMARY KEY CHECK (agent_id ~ '^[a-z][a-z0-9_]{1,63}$'),
  display_name text NOT NULL,
  provider text NOT NULL,
  model_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO ai_agent_catalog(agent_id,display_name,provider,model_id) VALUES
  ('doubao_seed_evolving','豆包 Seed Evolving','volcengine','doubao-seed-evolving'),
  ('qwen4_max','千问 Qwen4-Max（阿里云官方）','alibaba','qwen4-max'),
  ('tencent_hy4','腾讯混元 Hy4','tencent','hy4'),
  ('deepseek_flash','DeepSeek Flash','deepseek','deepseek-flash')
ON CONFLICT(agent_id) DO NOTHING;
CREATE TABLE IF NOT EXISTS ai_agent_runtime_config (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id=1),
  agent_id text NOT NULL REFERENCES ai_agent_catalog(agent_id) ON DELETE RESTRICT,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  activated_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES login_accounts(id) ON DELETE SET NULL
);
INSERT INTO ai_agent_runtime_config(id,agent_id) VALUES(1,'doubao_seed_evolving') ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS ai_agent_validation_jobs (
  id uuid PRIMARY KEY,
  agent_id text NOT NULL REFERENCES ai_agent_catalog(agent_id) ON DELETE RESTRICT,
  requested_by uuid REFERENCES login_accounts(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','failed')),
  claimed_at timestamptz,
  completed_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_agent_validation_one_pending_idx ON ai_agent_validation_jobs ((true))
  WHERE status IN ('queued','processing');
CREATE TABLE IF NOT EXISTS ai_agent_runtime_events (
  id uuid PRIMARY KEY,
  validation_job_id uuid NOT NULL REFERENCES ai_agent_validation_jobs(id) ON DELETE RESTRICT,
  old_agent_id text REFERENCES ai_agent_catalog(agent_id) ON DELETE RESTRICT,
  new_agent_id text NOT NULL REFERENCES ai_agent_catalog(agent_id) ON DELETE RESTRICT,
  requested_by uuid REFERENCES login_accounts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_agent_worker_heartbeat (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id=1),
  agent_id text NOT NULL REFERENCES ai_agent_catalog(agent_id) ON DELETE RESTRICT,
  seen_at timestamptz NOT NULL DEFAULT now()
);

-- Operational limits are global, versioned and independent of student data.
CREATE TABLE IF NOT EXISTS performance_runtime_config (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id=1),
  upload_global_limit integer NOT NULL DEFAULT 2 CHECK (upload_global_limit BETWEEN 1 AND 4),
  upload_per_teacher_limit integer NOT NULL DEFAULT 1 CHECK (upload_per_teacher_limit BETWEEN 1 AND 2),
  db_pool_max integer NOT NULL DEFAULT 50 CHECK (db_pool_max BETWEEN 1 AND 50),
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (upload_per_teacher_limit <= upload_global_limit)
);
ALTER TABLE performance_runtime_config ADD COLUMN IF NOT EXISTS db_pool_max integer NOT NULL DEFAULT 50 CHECK (db_pool_max BETWEEN 1 AND 50);
ALTER TABLE performance_runtime_config ADD COLUMN IF NOT EXISTS worker_lanes integer CHECK (worker_lanes BETWEEN 1 AND 100);
CREATE TABLE IF NOT EXISTS worker_memory_samples (
  recorded_at timestamptz PRIMARY KEY DEFAULT clock_timestamp(),
  active integer NOT NULL, lanes integer NOT NULL, total integer NOT NULL,
  available integer NOT NULL, rss integer NOT NULL, reserve integer NOT NULL
);
CREATE TABLE IF NOT EXISTS performance_config_events (
  id uuid PRIMARY KEY,
  actor_id uuid REFERENCES login_accounts(id) ON DELETE SET NULL,
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Private Xuzhou resource guided homework design. Original files stay outside the web root.
CREATE TABLE IF NOT EXISTS homework_designs (
  id uuid PRIMARY KEY,
  subject text NOT NULL,
  grade smallint NOT NULL CHECK (grade BETWEEN 1 AND 6),
  semester text NOT NULL CHECK (semester IN ('上','下')),
  topic text NOT NULL,
  requirements text NOT NULL DEFAULT '',
  item_count smallint NOT NULL CHECK (item_count BETWEEN 1 AND 12),
  minutes smallint NOT NULL CHECK (minutes BETWEEN 1 AND 60),
  resource_ids jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  content text NOT NULL DEFAULT '',
  answer_key text NOT NULL DEFAULT '',
  generation_notes text NOT NULL DEFAULT '',
  error_message text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS homework_designs_created_idx ON homework_designs(created_at DESC);
ALTER TABLE homework_designs ADD COLUMN IF NOT EXISTS created_by uuid;
CREATE TABLE IF NOT EXISTS homework_design_jobs (
  id uuid PRIMARY KEY,
  design_id uuid NOT NULL REFERENCES homework_designs(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued',
  error_message text,
  prompt_hash char(64),
  worker_version text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS homework_design_jobs_queue_idx ON homework_design_jobs(status,created_at);
ALTER TABLE homework_design_jobs ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

-- Later requests can specify a question mix. Older designs keep NULL and use the original prompt.
ALTER TABLE homework_designs ADD COLUMN IF NOT EXISTS question_mix jsonb;
ALTER TABLE homework_designs ADD COLUMN IF NOT EXISTS difficulty text;

-- 家长端作业独立于教师私有的批改、作文和旧作业设计工作区。
CREATE TABLE IF NOT EXISTS parent_devices (
  token_hash char(64) PRIMARY KEY,
  organization_id uuid NOT NULL,
  student_id uuid NOT NULL,
  login_ip inet,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,student_id) REFERENCES organization_users(organization_id,id) ON DELETE CASCADE
);
ALTER TABLE parent_devices ADD COLUMN IF NOT EXISTS login_ip inet;
ALTER TABLE parent_devices ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE parent_devices ADD COLUMN IF NOT EXISTS guardian_consent_at timestamptz;
ALTER TABLE parent_devices ADD COLUMN IF NOT EXISTS binding_method text NOT NULL DEFAULT 'teacher_code';
ALTER TABLE parent_devices ADD COLUMN IF NOT EXISTS guardian_relation text;
ALTER TABLE parent_devices DROP CONSTRAINT IF EXISTS parent_devices_guardian_relation_check;
ALTER TABLE parent_devices ADD CONSTRAINT parent_devices_guardian_relation_check
  CHECK (guardian_relation IS NULL OR guardian_relation IN ('爸爸','妈妈','祖父','祖母','外祖父','外祖母','其他监护人'));
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS parent_homework_upload_approved boolean NOT NULL DEFAULT false;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS parent_homework_upload_approved_at timestamptz;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS parent_homework_upload_approved_by uuid;
CREATE TABLE IF NOT EXISTS public.organization_composition_rubrics (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  grade_id uuid NOT NULL,
  source_name text NOT NULL,
  source_sha256 char(64) NOT NULL,
  rubric_text text NOT NULL,
  updated_by uuid REFERENCES public.organization_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,grade_id),
  FOREIGN KEY (organization_id,grade_id)
    REFERENCES public.organization_grades(organization_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS parent_devices_student_idx ON parent_devices(student_id) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS parent_homework_bind_codes (
  code_hash char(64) PRIMARY KEY,
  organization_id uuid NOT NULL,
  class_id uuid NOT NULL,
  student_id uuid NOT NULL,
  created_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY(organization_id,created_by) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS parent_homework_bind_codes_student_idx ON parent_homework_bind_codes(student_id,expires_at) WHERE used_at IS NULL;
CREATE TABLE IF NOT EXISTS parent_homeworks (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  class_id uuid NOT NULL,
  teacher_id uuid NOT NULL,
  subject_code text NOT NULL REFERENCES platform_subjects(code),
  title text NOT NULL,
  instructions text NOT NULL DEFAULT '',
  mode text NOT NULL CHECK (mode IN ('photo','electronic')),
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published','closed')),
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id),
  FOREIGN KEY (organization_id,teacher_id) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS parent_homeworks_class_idx ON parent_homeworks(class_id,created_at DESC);
ALTER TABLE parent_homeworks ADD COLUMN IF NOT EXISTS assigned_on date;
ALTER TABLE parent_homeworks ADD COLUMN IF NOT EXISTS estimated_minutes integer;
ALTER TABLE parent_homeworks ADD COLUMN IF NOT EXISTS task_type text NOT NULL DEFAULT 'paper';
ALTER TABLE parent_homeworks ADD COLUMN IF NOT EXISTS rubric text NOT NULL DEFAULT '';
ALTER TABLE parent_homeworks ADD COLUMN IF NOT EXISTS parent_upload_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE parent_homeworks ADD COLUMN IF NOT EXISTS auto_grade_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE parent_homeworks ADD COLUMN IF NOT EXISTS grading_content_type text NOT NULL DEFAULT 'other'
  CHECK (grading_content_type IN ('other','composition'));
UPDATE parent_homeworks SET assigned_on=(created_at AT TIME ZONE 'Asia/Shanghai')::date WHERE assigned_on IS NULL;
CREATE INDEX IF NOT EXISTS parent_homeworks_assigned_idx ON parent_homeworks(class_id,assigned_on,created_at);
CREATE TABLE IF NOT EXISTS parent_homework_targets (
  homework_id uuid NOT NULL REFERENCES parent_homeworks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  exempt_at timestamptz,
  exempt_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(homework_id,student_id),
  FOREIGN KEY(organization_id,student_id) REFERENCES organization_users(organization_id,id)
);
INSERT INTO parent_homework_targets(homework_id,student_id,organization_id)
  SELECT h.id,u.id,h.organization_id FROM parent_homeworks h JOIN organization_users u
    ON u.organization_id=h.organization_id AND u.class_id=h.class_id AND u.role='student'
  ON CONFLICT(homework_id,student_id) DO NOTHING;
CREATE TABLE IF NOT EXISTS parent_homework_submissions (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  homework_id uuid NOT NULL REFERENCES parent_homeworks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  device_hash char(64) NOT NULL REFERENCES parent_devices(token_hash),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted')),
  submitted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (homework_id,student_id,device_hash),
  FOREIGN KEY (organization_id,student_id) REFERENCES organization_users(organization_id,id)
);
CREATE TABLE IF NOT EXISTS parent_homework_photos (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES parent_homework_submissions(id) ON DELETE CASCADE,
  mime_type text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 26214400),
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS parent_homework_photos_submission_idx ON parent_homework_photos(submission_id,position);
ALTER TABLE parent_homework_photos ADD COLUMN IF NOT EXISTS content_sha256 char(64);
ALTER TABLE parent_homework_submissions ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS parent_homework_teacher_submissions (
  id uuid PRIMARY KEY,
  homework_id uuid NOT NULL REFERENCES parent_homeworks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  teacher_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted')),
  revision integer NOT NULL DEFAULT 0,
  submitted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(homework_id,student_id),
  FOREIGN KEY(organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY(organization_id,teacher_id) REFERENCES organization_users(organization_id,id)
);
CREATE TABLE IF NOT EXISTS parent_homework_teacher_photos (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES parent_homework_teacher_submissions(id) ON DELETE CASCADE,
  mime_type text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 26214400),
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS parent_homework_teacher_photos_submission_idx ON parent_homework_teacher_photos(submission_id,position);
ALTER TABLE parent_homework_teacher_photos ADD COLUMN IF NOT EXISTS content_sha256 char(64);
CREATE TABLE IF NOT EXISTS parent_homework_archived_photos (
  id uuid PRIMARY KEY,
  homework_id uuid NOT NULL REFERENCES parent_homeworks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('parent','teacher')),
  mime_type text NOT NULL,
  byte_size integer NOT NULL,
  content_sha256 char(64),
  archived_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(organization_id,student_id) REFERENCES organization_users(organization_id,id)
);
CREATE TABLE IF NOT EXISTS parent_homework_receipts (
  homework_id uuid NOT NULL REFERENCES parent_homeworks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  paper_received_at timestamptz,
  parent_submission_id uuid REFERENCES parent_homework_submissions(id),
  teacher_submission_id uuid REFERENCES parent_homework_teacher_submissions(id),
  effective_source text CHECK (effective_source IN ('parent','teacher')),
  conflict boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(homework_id,student_id),
  FOREIGN KEY(homework_id,student_id) REFERENCES parent_homework_targets(homework_id,student_id),
  FOREIGN KEY(organization_id,student_id) REFERENCES organization_users(organization_id,id)
);
ALTER TABLE parent_homework_receipts ADD COLUMN IF NOT EXISTS effective_photo_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE parent_homework_receipts ADD COLUMN IF NOT EXISTS effective_revision integer;
ALTER TABLE parent_homework_receipts ADD COLUMN IF NOT EXISTS effective_submitted_at timestamptz;
INSERT INTO parent_homework_receipts(homework_id,student_id,organization_id,parent_submission_id,effective_source)
  SELECT DISTINCT ON (s.homework_id,s.student_id) s.homework_id,s.student_id,s.organization_id,s.id,'parent'
  FROM parent_homework_submissions s JOIN parent_homework_targets t
    ON t.homework_id=s.homework_id AND t.student_id=s.student_id
  WHERE s.status='submitted' ORDER BY s.homework_id,s.student_id,s.submitted_at DESC NULLS LAST,s.id
  ON CONFLICT(homework_id,student_id) DO NOTHING;
UPDATE parent_homework_receipts r SET
  effective_photo_ids=COALESCE((SELECT jsonb_agg(p.id ORDER BY p.position,p.created_at)
    FROM parent_homework_photos p WHERE p.submission_id=r.parent_submission_id),'[]'::jsonb),
  effective_revision=s.revision,effective_submitted_at=s.submitted_at
  FROM parent_homework_submissions s WHERE r.effective_source='parent' AND r.parent_submission_id=s.id
    AND r.effective_revision IS NULL;
CREATE TABLE IF NOT EXISTS parent_homework_collection_events (
  id uuid PRIMARY KEY,
  homework_id uuid NOT NULL REFERENCES parent_homeworks(id) ON DELETE CASCADE,
  student_id uuid,
  actor_id uuid,
  action text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS parent_homework_collection_events_idx ON parent_homework_collection_events(homework_id,student_id,created_at);
CREATE TABLE IF NOT EXISTS parent_homework_grading_runs (
  id uuid PRIMARY KEY,
  homework_id uuid NOT NULL REFERENCES parent_homeworks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('parent','teacher')),
  source_submission_id uuid NOT NULL,
  source_revision integer NOT NULL,
  class_homework_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','ready','failed')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(homework_id,student_id,source,source_submission_id,source_revision),
  FOREIGN KEY(homework_id,student_id) REFERENCES parent_homework_targets(homework_id,student_id)
);
CREATE INDEX IF NOT EXISTS parent_homework_grading_runs_student_idx ON parent_homework_grading_runs(homework_id,student_id,created_at DESC);

CREATE TABLE IF NOT EXISTS student_practice_class_settings (
  organization_id uuid NOT NULL,
  class_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,class_id),
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id),
  FOREIGN KEY (organization_id,updated_by) REFERENCES organization_users(organization_id,id)
);
CREATE TABLE IF NOT EXISTS student_practice_resources (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  class_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  source_text text NOT NULL CHECK (length(source_text) BETWEEN 1 AND 8000),
  answer_key text NOT NULL CHECK (length(answer_key) BETWEEN 1 AND 4000),
  rights_basis text NOT NULL CHECK (rights_basis='teacher_original'),
  created_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id),
  FOREIGN KEY (organization_id,created_by) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS student_practice_resources_class_idx
  ON student_practice_resources(organization_id,class_id,created_at DESC);
CREATE TABLE IF NOT EXISTS student_practice_versions (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  class_id uuid NOT NULL,
  student_id uuid NOT NULL,
  profile_version_id uuid NOT NULL REFERENCES student_profile_versions(id) ON DELETE RESTRICT,
  resource_id uuid NOT NULL REFERENCES student_practice_resources(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('draft','rejected','approved','published','superseded')),
  items jsonb NOT NULL CHECK (jsonb_typeof(items)='array'),
  difficulty text NOT NULL CHECK (difficulty IN ('基础','适中','进阶')),
  rationale text NOT NULL,
  model_id text,
  prompt_version text,
  parent_version_id uuid REFERENCES student_practice_versions(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz,
  published_homework_id uuid REFERENCES parent_homeworks(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id),
  FOREIGN KEY (organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY (organization_id,created_by) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY (organization_id,reviewed_by) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS student_practice_versions_student_idx
  ON student_practice_versions(organization_id,student_id,created_at DESC);
CREATE TABLE IF NOT EXISTS student_practice_jobs (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  class_id uuid NOT NULL,
  student_id uuid NOT NULL,
  profile_version_id uuid NOT NULL REFERENCES student_profile_versions(id) ON DELETE RESTRICT,
  resource_id uuid NOT NULL REFERENCES student_practice_resources(id) ON DELETE RESTRICT,
  requested_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','failed')),
  draft_version_id uuid REFERENCES student_practice_versions(id) ON DELETE RESTRICT,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz,
  FOREIGN KEY (organization_id,class_id) REFERENCES organization_classes(organization_id,id),
  FOREIGN KEY (organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY (organization_id,requested_by) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS student_practice_jobs_queue_idx
  ON student_practice_jobs(class_id,status,created_at);
CREATE TABLE IF NOT EXISTS student_practice_events (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  student_id uuid NOT NULL,
  version_id uuid NOT NULL REFERENCES student_practice_versions(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('draft_saved','draft_rejected','draft_approved','practice_published')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY (organization_id,actor_id) REFERENCES organization_users(organization_id,id)
);

CREATE TABLE IF NOT EXISTS student_practice_followups (
  version_id uuid NOT NULL REFERENCES student_practice_versions(id) ON DELETE RESTRICT,
  item_index integer NOT NULL CHECK (item_index BETWEEN 0 AND 4),
  organization_id uuid NOT NULL,
  student_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('reviewed','retracted')),
  response_hash char(64) NOT NULL,
  comparable boolean NOT NULL,
  comparison_reason text NOT NULL,
  new_observation text NOT NULL,
  judgement text NOT NULL CHECK (judgement IN ('improved','unchanged','worse','insufficient')),
  uncertainty text NOT NULL,
  next_step text NOT NULL,
  reviewed_by uuid NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(version_id,item_index),
  FOREIGN KEY(organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY(organization_id,reviewed_by) REFERENCES organization_users(organization_id,id)
);
CREATE TABLE IF NOT EXISTS student_practice_followup_events (
  id uuid PRIMARY KEY,
  version_id uuid NOT NULL REFERENCES student_practice_versions(id) ON DELETE RESTRICT,
  item_index integer NOT NULL,
  organization_id uuid NOT NULL,
  student_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('review_saved','review_retracted')),
  detail jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(organization_id,student_id) REFERENCES organization_users(organization_id,id),
  FOREIGN KEY(organization_id,actor_id) REFERENCES organization_users(organization_id,id)
);
CREATE INDEX IF NOT EXISTS student_practice_followup_events_version_idx
  ON student_practice_followup_events(version_id,item_index,created_at DESC);


-- 限时作业私有工作区：每个班级在独立 schema 中拥有自己的批次、原图和审定记录。
CREATE TABLE IF NOT EXISTS timed_homework_batches (
  id uuid PRIMARY KEY,
  created_by uuid NOT NULL,
  manifest jsonb NOT NULL,
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','queued','processing','ready','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE timed_homework_batches ADD COLUMN IF NOT EXISTS performance_trace_id uuid;
CREATE TABLE IF NOT EXISTS timed_homework_performance_events (
  id uuid PRIMARY KEY,
  trace_id uuid,
  batch_id uuid REFERENCES timed_homework_batches(id) ON DELETE CASCADE,
  job_id uuid,
  group_id uuid,
  call_id uuid,
  actor_id uuid,
  source text NOT NULL CHECK (source IN ('browser','api','worker')),
  stage text NOT NULL CHECK (stage ~ '^[a-z][a-z0-9_]{1,63}$'),
  phase text NOT NULL CHECK (phase IN ('start','end','instant')),
  status text CHECK (status IN ('ok','failed','cancelled','skipped','incomplete')),
  task_key text,
  attempt_no integer CHECK (attempt_no > 0),
  page_no integer CHECK (page_no > 0),
  question_no text,
  file_index integer CHECK (file_index > 0),
  item_count integer CHECK (item_count >= 0),
  byte_count bigint CHECK (byte_count >= 0),
  rss_bytes bigint CHECK (rss_bytes >= 0),
  available_bytes bigint CHECK (available_bytes >= 0),
  inflight_calls integer CHECK (inflight_calls >= 0),
  queue_depth integer CHECK (queue_depth >= 0),
  duration_ms bigint CHECK (duration_ms >= 0),
  error_code text,
  release_hash text,
  input_sha256 char(64),
  client_at timestamptz,
  client_finished_at timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS timed_homework_performance_trace_idx
  ON timed_homework_performance_events(trace_id,recorded_at);
CREATE INDEX IF NOT EXISTS timed_homework_performance_batch_idx
  ON timed_homework_performance_events(batch_id,recorded_at);
CREATE INDEX IF NOT EXISTS timed_homework_performance_job_idx
  ON timed_homework_performance_events(job_id,recorded_at);
ALTER TABLE timed_homework_batches ADD COLUMN IF NOT EXISTS grouping_mode text NOT NULL DEFAULT 'filename';
ALTER TABLE timed_homework_batches ADD COLUMN IF NOT EXISTS canonical_rubric jsonb;
ALTER TABLE timed_homework_batches ADD COLUMN IF NOT EXISTS scale_notices jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE timed_homework_batches ADD COLUMN IF NOT EXISTS requires_blank_paper boolean NOT NULL DEFAULT false;
ALTER TABLE timed_homework_batches ADD COLUMN IF NOT EXISTS subject_code text NOT NULL DEFAULT 'chinese'
  CHECK (subject_code IN ('chinese','english'));
CREATE TABLE IF NOT EXISTS timed_homework_groups (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES timed_homework_batches(id) ON DELETE CASCADE,
  group_no integer NOT NULL CHECK (group_no>0),
  analysis jsonb,
  edited_result jsonb,
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','queued','processing','ready','failed','reviewed')),
  student_id uuid,
  identity_decision jsonb,
  final_score numeric(7,2),
  score_basis text,
  reviewed_at timestamptz,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(batch_id,group_no)
);
ALTER TABLE timed_homework_groups ADD COLUMN IF NOT EXISTS paper_title text;
ALTER TABLE timed_homework_groups ADD COLUMN IF NOT EXISTS grouping jsonb;
ALTER TABLE timed_homework_groups ADD COLUMN IF NOT EXISTS review_source text CHECK (review_source IN ('teacher','system'));
ALTER TABLE timed_homework_groups ADD COLUMN IF NOT EXISTS paper_analysis jsonb;
CREATE TABLE IF NOT EXISTS timed_homework_photos (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES timed_homework_batches(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES timed_homework_groups(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  group_no integer NOT NULL,
  sequence_no integer NOT NULL,
  image_file text NOT NULL,
  mime_type text NOT NULL,
  sha256 char(64) NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 26214400),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(batch_id,group_no,sequence_no)
);
CREATE TABLE IF NOT EXISTS timed_homework_references (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES timed_homework_batches(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  source_file text NOT NULL,
  sha256 char(64) NOT NULL,
  byte_size integer NOT NULL,
  page_count integer,
  extracted_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(batch_id,sha256)
);
ALTER TABLE timed_homework_references ADD COLUMN IF NOT EXISTS essay_only boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS timed_one_essay_reference ON timed_homework_references(batch_id) WHERE essay_only;
CREATE TABLE IF NOT EXISTS timed_homework_blank_papers (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL UNIQUE REFERENCES timed_homework_batches(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  source_file text NOT NULL,
  sha256 char(64) NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 50 AND 20971520),
  page_count integer NOT NULL CHECK (page_count BETWEEN 1 AND 40),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE timed_homework_blank_papers ADD COLUMN IF NOT EXISTS calibration jsonb;
CREATE TABLE IF NOT EXISTS timed_homework_question_scores (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES timed_homework_groups(id) ON DELETE CASCADE,
  sequence_no integer NOT NULL,
  question_index integer NOT NULL,
  question_number text NOT NULL,
  student_answer text NOT NULL DEFAULT '',
  reference_answer text NOT NULL DEFAULT '',
  score_basis text NOT NULL DEFAULT '',
  max_score numeric(7,2),
  awarded_score numeric(7,2),
  is_composition boolean NOT NULL DEFAULT false,
  marginal_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  needs_review boolean NOT NULL DEFAULT true,
  source_type text NOT NULL CHECK(source_type IN ('uploaded_reference','model_inference')),
  UNIQUE(group_id,sequence_no,question_index)
);
ALTER TABLE timed_homework_question_scores ADD COLUMN IF NOT EXISTS marginal_notes jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE timed_homework_question_scores ADD COLUMN IF NOT EXISTS answer_anchor jsonb;
CREATE TABLE IF NOT EXISTS timed_homework_jobs (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES timed_homework_groups(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','failed')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz
);
ALTER TABLE timed_homework_jobs ADD COLUMN IF NOT EXISTS claim_lease_id uuid;
CREATE TABLE IF NOT EXISTS timed_homework_grouping_jobs (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL UNIQUE REFERENCES timed_homework_batches(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','failed')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz,
  prompt_hash char(64),
  worker_version text
);
ALTER TABLE timed_homework_grouping_jobs ADD COLUMN IF NOT EXISTS claim_lease_id uuid;
CREATE INDEX IF NOT EXISTS timed_homework_grouping_jobs_queue_idx ON timed_homework_grouping_jobs(status,created_at);
ALTER TABLE timed_homework_jobs ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
ALTER TABLE timed_homework_jobs ADD COLUMN IF NOT EXISTS prompt_hash char(64);
ALTER TABLE timed_homework_jobs ADD COLUMN IF NOT EXISTS identity_prompt_hash char(64);
ALTER TABLE timed_homework_jobs ADD COLUMN IF NOT EXISTS rubric_prompt_hash char(64);
ALTER TABLE timed_homework_jobs ADD COLUMN IF NOT EXISTS scoring_prompt_hash char(64);
ALTER TABLE timed_homework_jobs ADD COLUMN IF NOT EXISTS agent_id text;
ALTER TABLE timed_homework_jobs ADD COLUMN IF NOT EXISTS worker_version text;
CREATE INDEX IF NOT EXISTS timed_homework_jobs_queue_idx ON timed_homework_jobs(status,created_at);
CREATE TABLE IF NOT EXISTS timed_blank_template_jobs (
  id uuid PRIMARY KEY,
  created_by uuid NOT NULL,
  source_file text NOT NULL,
  file_name text NOT NULL,
  input_type text NOT NULL CHECK (input_type IN ('pdf','doc','docx')),
  source_sha256 char(64) NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','needs_review','failed')),
  decision text CHECK (decision IN ('existing','add','uncertain')),
  reason text,
  placement jsonb,
  output_file text,
  agent_id text,
  prompt_hash char(64),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz
);
ALTER TABLE timed_blank_template_jobs ADD COLUMN IF NOT EXISTS claim_lease_id uuid;
CREATE INDEX IF NOT EXISTS timed_blank_template_jobs_queue_idx ON timed_blank_template_jobs(status,created_at);

ALTER TABLE timed_homework_groups ADD COLUMN IF NOT EXISTS edit_version integer NOT NULL DEFAULT 1;
CREATE OR REPLACE FUNCTION bump_timed_homework_groups_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.edit_version := OLD.edit_version + 1;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS bump_edit_version ON timed_homework_groups;
CREATE TRIGGER bump_edit_version BEFORE UPDATE OF analysis,edited_result,student_id,identity_decision,reviewed_at,review_source,status,score_basis,final_score ON timed_homework_groups
  FOR EACH ROW EXECUTE FUNCTION bump_timed_homework_groups_version();

-- Anonymous Chinese grading experience is independent of the batch lifecycle.
CREATE TABLE IF NOT EXISTS chinese_grading_experience (
  edition text NOT NULL CHECK (edition ~ '^(archive-v1|legacy|cn1-[0-9a-f]{16})$'),
  topic text NOT NULL CHECK (topic IN ('editing','essay','choice','continuation','imitation','rhetoric','revision','other','identity','location','print','coverage')),
  outcome text NOT NULL CHECK (outcome IN ('match','raised','lowered','missing','confirmed','observed')),
  samples bigint NOT NULL CHECK (samples > 0),
  PRIMARY KEY (edition,topic,outcome)
);

ALTER TABLE timed_homework_batches ADD COLUMN IF NOT EXISTS essay_submission text NOT NULL DEFAULT 'auto'
  CHECK (essay_submission IN ('auto','included','none','partial'));
