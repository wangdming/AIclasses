-- PostgreSQL 16. Class identity is a globally unique FK to organization_classes.

CREATE SCHEMA workspace;

CREATE FUNCTION workspace.scope() RETURNS uuid[] LANGUAGE sql STABLE PARALLEL SAFE
 SET search_path=pg_catalog AS $$
   SELECT string_to_array(nullif(current_setting('wswy.classes',true),''),',')::uuid[]
 $$;
CREATE FUNCTION workspace.single_class() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE
 SET search_path=pg_catalog AS $$
   SELECT CASE WHEN cardinality(ids)=1 THEN ids[1] END FROM (SELECT workspace.scope() ids) s
 $$;

CREATE TABLE workspace.annotations (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  page_id uuid NOT NULL,
  index integer NOT NULL,
  anchor jsonb NOT NULL,
  note text NOT NULL,
  quote text,
  suggestion text,
  category text NOT NULL,
  severity text NOT NULL,
  status text NOT NULL,
  source text NOT NULL,
  confidence real,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, page_id, index),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.chinese_grading_experience (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  edition text NOT NULL,
  topic text NOT NULL,
  outcome text NOT NULL,
  samples bigint NOT NULL,
  CHECK ((edition ~ '^(archive-v1|legacy|cn1-[0-9a-f]{16})$'::text)),
  CHECK ((outcome = ANY (ARRAY['match'::text, 'raised'::text, 'lowered'::text, 'missing'::text, 'confirmed'::text, 'observed'::text]))),
  PRIMARY KEY (workspace_id, edition, topic, outcome),
  CHECK ((samples > 0)),
  CHECK ((topic = ANY (ARRAY['editing'::text, 'essay'::text, 'choice'::text, 'continuation'::text, 'imitation'::text, 'rhetoric'::text, 'revision'::text, 'other'::text, 'identity'::text, 'location'::text, 'print'::text, 'coverage'::text])))
);

CREATE TABLE workspace.composition_annotations (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  composition_id uuid NOT NULL,
  photo_id uuid NOT NULL,
  page_order integer NOT NULL,
  note text NOT NULL,
  quote text,
  category text NOT NULL,
  anchor jsonb,
  source text NOT NULL DEFAULT 'ai'::text,
  teacher_note text,
  reviewed_at timestamp with time zone,
  deleted_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.composition_batches (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  grade_level text NOT NULL,
  class_name text NOT NULL,
  source_kind text NOT NULL DEFAULT 'photos'::text,
  source_name text,
  status text NOT NULL DEFAULT 'uploading'::text,
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  created_by uuid,
  PRIMARY KEY (workspace_id, id),
  CHECK ((source_kind = ANY (ARRAY['photos'::text, 'pdf'::text])))
);

CREATE TABLE workspace.composition_grading_jobs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  composition_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  attempts integer NOT NULL DEFAULT 0,
  error_message text,
  prompt_hash text,
  worker_version text,
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.composition_group_photos (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  composition_id uuid NOT NULL,
  photo_id uuid NOT NULL,
  page_order integer NOT NULL,
  UNIQUE (workspace_id, composition_id, page_order),
  PRIMARY KEY (workspace_id, composition_id, photo_id)
);

CREATE TABLE workspace.composition_import_jobs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  result jsonb,
  error_message text,
  attempts integer NOT NULL DEFAULT 0,
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  prompt_hash text,
  worker_version text,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.composition_photos (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  slot_no integer NOT NULL,
  source_fingerprint character(40) NOT NULL,
  image_file text,
  image_format text,
  width integer,
  height integer,
  upload_sha256 character(64),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  uploaded_at timestamp with time zone,
  UNIQUE (workspace_id, batch_id, slot_no),
  UNIQUE (workspace_id, batch_id, source_fingerprint),
  PRIMARY KEY (workspace_id, id),
  CHECK (((slot_no >= 1) AND (slot_no <= 150)))
);

CREATE TABLE workspace.compositions (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  title text NOT NULL,
  student_id uuid,
  student_name text,
  student_number numeric(40,0),
  detected_name text,
  detected_number text,
  identity_status text NOT NULL DEFAULT 'needs_identity'::text,
  identity_note text,
  completion text NOT NULL DEFAULT 'unknown'::text,
  source_photo_numbers integer[] NOT NULL,
  status text NOT NULL DEFAULT 'pending'::text,
  rubric_id text,
  rubric_version text,
  score jsonb,
  overall_comment text,
  teacher_score jsonb,
  teacher_comment text,
  reviewed_at timestamp with time zone,
  review_source text,
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  edit_version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, id),
  CHECK ((review_source = ANY (ARRAY['auto'::text, 'teacher'::text, 'system'::text])))
);

CREATE TABLE workspace.essay_draft_events (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  draft_id uuid NOT NULL,
  job_id uuid,
  action text NOT NULL,
  changed_fields text[] NOT NULL DEFAULT '{}'::text[],
  before_state jsonb,
  after_state jsonb,
  actor_key text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.essay_draft_jobs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  draft_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  mode text NOT NULL,
  page_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_override text,
  original_text text,
  polished_text text,
  change_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  uncertainties jsonb NOT NULL DEFAULT '[]'::jsonb,
  teacher_original_text text,
  teacher_polished_text text,
  reviewed_at timestamp with time zone,
  error_message text,
  attempts integer NOT NULL DEFAULT 0,
  prompt_hash text,
  worker_version text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  review_source text,
  edit_version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, id),
  CHECK ((review_source = ANY (ARRAY['auto'::text, 'teacher'::text, 'system'::text])))
);

CREATE TABLE workspace.essay_draft_pages (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  draft_id uuid NOT NULL,
  image_file text NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  page_order integer NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, draft_id, page_order),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.essay_drafts (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  title text NOT NULL,
  grade_level text NOT NULL,
  assignment_prompt text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  kind text NOT NULL DEFAULT 'essay'::text,
  grouping_meta jsonb,
  class_name text,
  created_by uuid,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.essay_import_jobs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  page_ids jsonb NOT NULL,
  result jsonb,
  attempts integer NOT NULL DEFAULT 0,
  error_message text,
  prompt_hash text,
  worker_version text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.essay_import_slots (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL,
  slot_no integer NOT NULL,
  source_fingerprint character(64) NOT NULL,
  status text NOT NULL DEFAULT 'pending'::text,
  page_id uuid,
  upload_sha256 character(64),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  uploaded_at timestamp with time zone,
  UNIQUE (workspace_id, batch_id, source_fingerprint),
  PRIMARY KEY (workspace_id, batch_id, slot_no),
  CHECK (((slot_no >= 1) AND (slot_no <= 100))),
  CHECK ((status = ANY (ARRAY['pending'::text, 'uploaded'::text])))
);

CREATE TABLE workspace.grading_events (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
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
  changed_fields text[] NOT NULL DEFAULT '{}'::text[],
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.grading_jobs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  page_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  attempts integer NOT NULL DEFAULT 0,
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  prompt_hash text,
  worker_version text,
  ocr_lines jsonb,
  overall_comment text,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.homework_design_jobs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  design_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  error_message text,
  prompt_hash character(64),
  worker_version text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.homework_designs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  subject text NOT NULL,
  grade smallint NOT NULL,
  semester text NOT NULL,
  topic text NOT NULL,
  requirements text NOT NULL DEFAULT ''::text,
  item_count smallint NOT NULL,
  minutes smallint NOT NULL,
  resource_ids jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  content text NOT NULL DEFAULT ''::text,
  answer_key text NOT NULL DEFAULT ''::text,
  generation_notes text NOT NULL DEFAULT ''::text,
  error_message text,
  reviewed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  created_by uuid,
  question_mix jsonb,
  difficulty text,
  CHECK (((grade >= 1) AND (grade <= 6))),
  CHECK (((item_count >= 1) AND (item_count <= 12))),
  CHECK (((minutes >= 1) AND (minutes <= 60))),
  PRIMARY KEY (workspace_id, id),
  CHECK ((semester = ANY (ARRAY['上'::text, '下'::text])))
);

CREATE TABLE workspace.homeworks (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  title text NOT NULL,
  subject text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  grade_level text,
  task_type text,
  assignment_prompt text,
  rubric text,
  created_by uuid,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.page_marks (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  page_id uuid NOT NULL,
  kind text NOT NULL,
  geometry jsonb NOT NULL,
  color text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.pages (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  homework_id uuid NOT NULL,
  image_file text NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  status text NOT NULL DEFAULT 'processing'::text,
  overall_comment text,
  score jsonb,
  ocr_lines jsonb,
  error_message text,
  reviewed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CHECK ((height > 0)),
  PRIMARY KEY (workspace_id, id),
  CHECK ((width > 0))
);

CREATE TABLE workspace.quality_improvements (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  title text NOT NULL,
  hypothesis text NOT NULL,
  change_plan text NOT NULL,
  evaluation_plan text NOT NULL,
  outcome_note text,
  status text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  CHECK ((status = ANY (ARRAY['idea'::text, 'testing'::text, 'accepted'::text, 'rejected'::text])))
);

CREATE TABLE workspace.quality_review_history (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  review_id uuid NOT NULL,
  before_state jsonb,
  after_state jsonb NOT NULL,
  changed_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.quality_reviews (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  case_type text NOT NULL,
  case_id uuid NOT NULL,
  page_id uuid NOT NULL,
  verdict text NOT NULL,
  issue_type text NOT NULL,
  dataset_split text NOT NULL,
  note text,
  reviewer_key text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, case_type, case_id),
  CHECK ((case_type = ANY (ARRAY['suggestion'::text, 'legacy_suggestion'::text, 'teacher_addition'::text, 'empty_job'::text]))),
  CHECK ((dataset_split = ANY (ARRAY['development'::text, 'holdout'::text]))),
  PRIMARY KEY (workspace_id, id),
  CHECK ((verdict = ANY (ARRAY['correct'::text, 'partial'::text, 'incorrect'::text, 'uncertain'::text])))
);

CREATE TABLE workspace.student_identity_corrections (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  source_draft_id uuid,
  detected_name text NOT NULL DEFAULT ''::text,
  detected_number text NOT NULL DEFAULT ''::text,
  normalized_detected_name text NOT NULL DEFAULT ''::text,
  normalized_detected_number text NOT NULL DEFAULT ''::text,
  student_id uuid NOT NULL,
  correct_name text NOT NULL,
  correct_number text NOT NULL DEFAULT ''::text,
  actor_key text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  last_used_at timestamp with time zone,
  use_count integer NOT NULL DEFAULT 0,
  CHECK (((normalized_detected_name <> ''::text) OR (normalized_detected_number <> ''::text))),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.talk_changes (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  student_id uuid NOT NULL,
  note_id uuid NOT NULL,
  action text NOT NULL,
  actor_key text NOT NULL,
  changed_fields text[] NOT NULL DEFAULT '{}'::text[],
  changed_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.talk_metrics (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE CASCADE,
  key text NOT NULL,
  label text NOT NULL,
  low_anchor text NOT NULL,
  high_anchor text NOT NULL,
  builtin boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, key)
);

CREATE TABLE workspace.talk_notes (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  student_id uuid NOT NULL,
  occurred_at timestamp with time zone NOT NULL,
  scene text NOT NULL,
  topic text NOT NULL,
  facts text NOT NULL,
  student_view text,
  next_step text,
  followup_on date,
  scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  behaviors jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.talk_students (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  code text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.teacher_talk_rating_items (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  key text NOT NULL,
  created_by uuid NOT NULL,
  label text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  deleted boolean NOT NULL DEFAULT false,
  builtin boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CHECK (((char_length(label) >= 1) AND (char_length(label) <= 24))),
  PRIMARY KEY (workspace_id, created_by, key)
);

CREATE TABLE workspace.teacher_talk_records (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  student_id uuid NOT NULL,
  created_by uuid NOT NULL,
  occurred_on date NOT NULL,
  content text NOT NULL,
  ratings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  rating_notes jsonb NOT NULL DEFAULT '{}'::jsonb,
  CHECK (((char_length(content) >= 1) AND (char_length(content) <= 800))),
  PRIMARY KEY (workspace_id, id),
  CHECK ((jsonb_typeof(ratings) = 'object'::text))
);

CREATE TABLE workspace.timed_blank_template_jobs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  created_by uuid NOT NULL,
  source_file text NOT NULL,
  file_name text NOT NULL,
  input_type text NOT NULL,
  source_sha256 character(64) NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  decision text,
  reason text,
  placement jsonb,
  output_file text,
  agent_id text,
  prompt_hash character(64),
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  claim_lease_id uuid,
  CHECK ((decision = ANY (ARRAY['existing'::text, 'add'::text, 'uncertain'::text]))),
  CHECK ((input_type = ANY (ARRAY['pdf'::text, 'doc'::text, 'docx'::text]))),
  PRIMARY KEY (workspace_id, id),
  CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'done'::text, 'needs_review'::text, 'failed'::text])))
);

CREATE TABLE workspace.timed_homework_batches (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  created_by uuid NOT NULL,
  manifest jsonb NOT NULL,
  status text NOT NULL DEFAULT 'uploading'::text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  performance_trace_id uuid,
  grouping_mode text NOT NULL DEFAULT 'filename'::text,
  canonical_rubric jsonb,
  scale_notices jsonb NOT NULL DEFAULT '[]'::jsonb,
  requires_blank_paper boolean NOT NULL DEFAULT false,
  subject_code text NOT NULL DEFAULT 'chinese'::text,
  essay_submission text NOT NULL DEFAULT 'auto'::text,
  CHECK ((essay_submission = ANY (ARRAY['auto'::text, 'included'::text, 'none'::text, 'partial'::text]))),
  PRIMARY KEY (workspace_id, id),
  CHECK ((status = ANY (ARRAY['uploading'::text, 'queued'::text, 'processing'::text, 'ready'::text, 'failed'::text]))),
  CHECK ((subject_code = ANY (ARRAY['chinese'::text, 'english'::text])))
);

CREATE TABLE workspace.timed_homework_blank_papers (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  file_name text NOT NULL,
  source_file text NOT NULL,
  sha256 character(64) NOT NULL,
  byte_size integer NOT NULL,
  page_count integer NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  calibration jsonb,
  UNIQUE (workspace_id, batch_id),
  CHECK (((byte_size >= 50) AND (byte_size <= 20971520))),
  CHECK (((page_count >= 1) AND (page_count <= 40))),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.timed_homework_grouping_jobs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  prompt_hash character(64),
  worker_version text,
  claim_lease_id uuid,
  UNIQUE (workspace_id, batch_id),
  PRIMARY KEY (workspace_id, id),
  CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'done'::text, 'failed'::text])))
);

CREATE TABLE workspace.timed_homework_groups (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  group_no integer NOT NULL,
  analysis jsonb,
  edited_result jsonb,
  status text NOT NULL DEFAULT 'uploading'::text,
  student_id uuid,
  identity_decision jsonb,
  final_score numeric(7,2),
  score_basis text,
  reviewed_at timestamp with time zone,
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  paper_title text,
  "grouping" jsonb,
  review_source text,
  paper_analysis jsonb,
  edit_version integer NOT NULL DEFAULT 1,
  UNIQUE (workspace_id, batch_id, group_no),
  CHECK ((group_no > 0)),
  PRIMARY KEY (workspace_id, id),
  CHECK ((review_source = ANY (ARRAY['teacher'::text, 'system'::text]))),
  CHECK ((status = ANY (ARRAY['uploading'::text, 'queued'::text, 'processing'::text, 'ready'::text, 'failed'::text, 'reviewed'::text]))),
  UNIQUE (workspace_id, batch_id, id, group_no)
);

CREATE TABLE workspace.timed_homework_jobs (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  group_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  claim_lease_id uuid,
  prompt_hash character(64),
  identity_prompt_hash character(64),
  rubric_prompt_hash character(64),
  scoring_prompt_hash character(64),
  agent_id text,
  worker_version text,
  PRIMARY KEY (workspace_id, id),
  CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'done'::text, 'failed'::text])))
);

CREATE TABLE workspace.timed_homework_performance_events (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  trace_id uuid,
  batch_id uuid,
  job_id uuid,
  group_id uuid,
  call_id uuid,
  actor_id uuid,
  source text NOT NULL,
  stage text NOT NULL,
  phase text NOT NULL,
  status text,
  task_key text,
  attempt_no integer,
  page_no integer,
  question_no text,
  file_index integer,
  item_count integer,
  byte_count bigint,
  rss_bytes bigint,
  available_bytes bigint,
  inflight_calls integer,
  queue_depth integer,
  duration_ms bigint,
  error_code text,
  release_hash text,
  input_sha256 character(64),
  client_at timestamp with time zone,
  client_finished_at timestamp with time zone,
  recorded_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CHECK ((attempt_no > 0)),
  CHECK ((available_bytes >= 0)),
  CHECK ((byte_count >= 0)),
  CHECK ((duration_ms >= 0)),
  CHECK ((file_index > 0)),
  CHECK ((inflight_calls >= 0)),
  CHECK ((item_count >= 0)),
  CHECK ((page_no > 0)),
  CHECK ((phase = ANY (ARRAY['start'::text, 'end'::text, 'instant'::text]))),
  PRIMARY KEY (workspace_id, id),
  CHECK ((queue_depth >= 0)),
  CHECK ((rss_bytes >= 0)),
  CHECK ((source = ANY (ARRAY['browser'::text, 'api'::text, 'worker'::text]))),
  CHECK ((stage ~ '^[a-z][a-z0-9_]{1,63}$'::text)),
  CHECK ((status = ANY (ARRAY['ok'::text, 'failed'::text, 'cancelled'::text, 'skipped'::text, 'incomplete'::text])))
);

CREATE TABLE workspace.timed_homework_photos (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  group_id uuid NOT NULL,
  file_name text NOT NULL,
  group_no integer NOT NULL,
  sequence_no integer NOT NULL,
  image_file text NOT NULL,
  mime_type text NOT NULL,
  sha256 character(64) NOT NULL,
  byte_size integer NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, batch_id, group_no, sequence_no),
  CHECK (((byte_size >= 1) AND (byte_size <= 26214400))),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE workspace.timed_homework_question_scores (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  group_id uuid NOT NULL,
  sequence_no integer NOT NULL,
  question_index integer NOT NULL,
  question_number text NOT NULL,
  student_answer text NOT NULL DEFAULT ''::text,
  reference_answer text NOT NULL DEFAULT ''::text,
  score_basis text NOT NULL DEFAULT ''::text,
  max_score numeric(7,2),
  awarded_score numeric(7,2),
  is_composition boolean NOT NULL DEFAULT false,
  marginal_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  needs_review boolean NOT NULL DEFAULT true,
  source_type text NOT NULL,
  answer_anchor jsonb,
  UNIQUE (workspace_id, group_id, sequence_no, question_index),
  PRIMARY KEY (workspace_id, id),
  CHECK ((source_type = ANY (ARRAY['uploaded_reference'::text, 'model_inference'::text])))
);

CREATE TABLE workspace.timed_homework_references (
  workspace_id uuid NOT NULL DEFAULT workspace.single_class() REFERENCES public.organization_classes(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  source_file text NOT NULL,
  sha256 character(64) NOT NULL,
  byte_size integer NOT NULL,
  page_count integer,
  extracted_text text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  essay_only boolean NOT NULL DEFAULT false,
  UNIQUE (workspace_id, batch_id, sha256),
  PRIMARY KEY (workspace_id, id)
);

ALTER TABLE workspace.annotations ADD FOREIGN KEY (workspace_id, page_id) REFERENCES workspace.pages(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.composition_annotations ADD FOREIGN KEY (workspace_id, composition_id) REFERENCES workspace.compositions(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.composition_annotations ADD FOREIGN KEY (workspace_id, photo_id) REFERENCES workspace.composition_photos(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.composition_grading_jobs ADD FOREIGN KEY (workspace_id, composition_id) REFERENCES workspace.compositions(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.composition_group_photos ADD FOREIGN KEY (workspace_id, composition_id) REFERENCES workspace.compositions(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.composition_group_photos ADD FOREIGN KEY (workspace_id, photo_id) REFERENCES workspace.composition_photos(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.composition_import_jobs ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.composition_batches(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.composition_photos ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.composition_batches(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.compositions ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.composition_batches(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.essay_draft_events ADD FOREIGN KEY (workspace_id, draft_id) REFERENCES workspace.essay_drafts(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.essay_draft_jobs ADD FOREIGN KEY (workspace_id, draft_id) REFERENCES workspace.essay_drafts(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.essay_draft_pages ADD FOREIGN KEY (workspace_id, draft_id) REFERENCES workspace.essay_drafts(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.essay_import_jobs ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.essay_drafts(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.essay_import_slots ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.essay_drafts(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.essay_import_slots ADD FOREIGN KEY (workspace_id, page_id) REFERENCES workspace.essay_draft_pages(workspace_id, id) ON DELETE SET NULL (page_id);
ALTER TABLE workspace.grading_jobs ADD FOREIGN KEY (workspace_id, page_id) REFERENCES workspace.pages(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.homework_design_jobs ADD FOREIGN KEY (workspace_id, design_id) REFERENCES workspace.homework_designs(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.page_marks ADD FOREIGN KEY (workspace_id, page_id) REFERENCES workspace.pages(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.pages ADD FOREIGN KEY (workspace_id, homework_id) REFERENCES workspace.homeworks(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.quality_review_history ADD FOREIGN KEY (workspace_id, review_id) REFERENCES workspace.quality_reviews(workspace_id, id);
ALTER TABLE workspace.student_identity_corrections ADD FOREIGN KEY (workspace_id, source_draft_id) REFERENCES workspace.essay_drafts(workspace_id, id) ON DELETE SET NULL (source_draft_id);
ALTER TABLE workspace.talk_changes ADD FOREIGN KEY (workspace_id, student_id) REFERENCES workspace.talk_students(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.talk_notes ADD FOREIGN KEY (workspace_id, student_id) REFERENCES workspace.talk_students(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_blank_papers ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.timed_homework_batches(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_grouping_jobs ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.timed_homework_batches(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_groups ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.timed_homework_batches(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_jobs ADD FOREIGN KEY (workspace_id, group_id) REFERENCES workspace.timed_homework_groups(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_performance_events ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.timed_homework_batches(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_photos ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.timed_homework_batches(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_photos ADD FOREIGN KEY (workspace_id, group_id) REFERENCES workspace.timed_homework_groups(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_question_scores ADD FOREIGN KEY (workspace_id, group_id) REFERENCES workspace.timed_homework_groups(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_references ADD FOREIGN KEY (workspace_id, batch_id) REFERENCES workspace.timed_homework_batches(workspace_id, id) ON DELETE CASCADE;
ALTER TABLE workspace.timed_homework_photos ADD FOREIGN KEY (workspace_id,batch_id,group_id,group_no) REFERENCES workspace.timed_homework_groups(workspace_id,batch_id,id,group_no) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX composition_annotations_case_idx ON workspace.composition_annotations USING btree (workspace_id, composition_id, page_order);
CREATE INDEX composition_batches_created_idx ON workspace.composition_batches USING btree (workspace_id, created_at DESC);
CREATE INDEX composition_grading_jobs_queue_idx ON workspace.composition_grading_jobs USING btree (workspace_id, status, created_at);
CREATE INDEX composition_import_jobs_queue_idx ON workspace.composition_import_jobs USING btree (workspace_id, status, created_at);
CREATE INDEX compositions_batch_idx ON workspace.compositions USING btree (workspace_id, batch_id);
CREATE INDEX compositions_created_idx ON workspace.compositions USING btree (workspace_id, created_at DESC);
CREATE INDEX essay_draft_events_draft_idx ON workspace.essay_draft_events USING btree (workspace_id, draft_id, created_at);
CREATE INDEX essay_draft_jobs_draft_idx ON workspace.essay_draft_jobs USING btree (workspace_id, draft_id, created_at DESC);
CREATE INDEX essay_draft_jobs_queue_idx ON workspace.essay_draft_jobs USING btree (workspace_id, status, created_at);
CREATE INDEX essay_drafts_kind_created_idx ON workspace.essay_drafts USING btree (workspace_id, kind, created_at DESC);
CREATE INDEX essay_import_jobs_batch_idx ON workspace.essay_import_jobs USING btree (workspace_id, batch_id, created_at DESC);
CREATE INDEX essay_import_jobs_queue_idx ON workspace.essay_import_jobs USING btree (workspace_id, status, created_at);
CREATE INDEX grading_events_page_time_idx ON workspace.grading_events USING btree (workspace_id, page_id, created_at);
CREATE INDEX grading_events_time_action_idx ON workspace.grading_events USING btree (workspace_id, created_at, action);
CREATE INDEX grading_jobs_status_idx ON workspace.grading_jobs USING btree (workspace_id, status, created_at);
CREATE INDEX homework_design_jobs_queue_idx ON workspace.homework_design_jobs USING btree (workspace_id, status, created_at);
CREATE INDEX homework_designs_created_idx ON workspace.homework_designs USING btree (workspace_id, created_at DESC);
CREATE INDEX page_marks_page_idx ON workspace.page_marks USING btree (workspace_id, page_id, created_at);
CREATE INDEX pages_homework_idx ON workspace.pages USING btree (workspace_id, homework_id);
CREATE INDEX quality_reviews_page_idx ON workspace.quality_reviews USING btree (workspace_id, page_id);
CREATE INDEX student_identity_corrections_name_idx ON workspace.student_identity_corrections USING btree (workspace_id, normalized_detected_name) WHERE (normalized_detected_name <> ''::text);
CREATE INDEX student_identity_corrections_number_idx ON workspace.student_identity_corrections USING btree (workspace_id, normalized_detected_number) WHERE (normalized_detected_number <> ''::text);
CREATE INDEX talk_changes_student_time_idx ON workspace.talk_changes USING btree (workspace_id, student_id, changed_at DESC);
CREATE INDEX talk_notes_student_time_idx ON workspace.talk_notes USING btree (workspace_id, student_id, occurred_at DESC);
CREATE INDEX talk_notes_time_idx ON workspace.talk_notes USING btree (workspace_id, occurred_at DESC);
CREATE INDEX teacher_talk_rating_items_owner_idx ON workspace.teacher_talk_rating_items USING btree (workspace_id, created_by, sort_order, created_at);
CREATE INDEX teacher_talk_records_owner_time_idx ON workspace.teacher_talk_records USING btree (workspace_id, created_by, occurred_on DESC, created_at DESC);
CREATE INDEX teacher_talk_records_student_time_idx ON workspace.teacher_talk_records USING btree (workspace_id, student_id, occurred_on DESC);
CREATE INDEX timed_blank_template_jobs_queue_idx ON workspace.timed_blank_template_jobs USING btree (workspace_id, status, created_at);
CREATE INDEX timed_homework_grouping_jobs_queue_idx ON workspace.timed_homework_grouping_jobs USING btree (workspace_id, status, created_at);
CREATE INDEX timed_homework_jobs_queue_idx ON workspace.timed_homework_jobs USING btree (workspace_id, status, created_at);
CREATE INDEX timed_homework_performance_batch_idx ON workspace.timed_homework_performance_events USING btree (workspace_id, batch_id, recorded_at);
CREATE INDEX timed_homework_performance_job_idx ON workspace.timed_homework_performance_events USING btree (workspace_id, job_id, recorded_at);
CREATE INDEX timed_homework_performance_trace_idx ON workspace.timed_homework_performance_events USING btree (workspace_id, trace_id, recorded_at);
CREATE UNIQUE INDEX timed_one_essay_reference ON workspace.timed_homework_references USING btree (workspace_id, batch_id) WHERE essay_only;
CREATE INDEX timed_group_photos_idx ON workspace.timed_homework_photos(workspace_id,group_id,sequence_no);

CREATE TRIGGER bump_edit_version BEFORE UPDATE ON workspace.compositions FOR EACH ROW EXECUTE FUNCTION public.bump_compositions_version();
CREATE TRIGGER bump_edit_version BEFORE UPDATE ON workspace.essay_draft_jobs FOR EACH ROW EXECUTE FUNCTION public.bump_essay_draft_jobs_version();
CREATE TRIGGER bump_edit_version BEFORE UPDATE OF analysis, edited_result, student_id, identity_decision, reviewed_at, review_source, status, score_basis, final_score ON workspace.timed_homework_groups FOR EACH ROW EXECUTE FUNCTION public.bump_timed_homework_groups_version();

CREATE INDEX evidence_compositions_idx ON workspace.compositions(student_id,workspace_id)
  WHERE identity_status='matched' AND status IN ('done','reviewed');
CREATE INDEX evidence_groups_idx ON workspace.timed_homework_groups(student_id,workspace_id,batch_id)
  WHERE identity_decision IS NOT NULL AND status IN ('ready','reviewed');
CREATE INDEX evidence_talks_idx ON workspace.teacher_talk_records(student_id,workspace_id,occurred_on DESC);

-- No session context means no rows. Multi-class contexts are strictly read only.
DO $scope$
DECLARE rel regclass;
BEGIN
 FOR rel IN SELECT oid::regclass FROM pg_class WHERE relnamespace='workspace'::regnamespace AND relkind='r' LOOP
   EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',rel);
   EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',rel);
   EXECUTE format('CREATE POLICY visible ON %s FOR SELECT USING (workspace_id = ANY ((SELECT workspace.scope())::uuid[]))',rel);
   EXECUTE format('CREATE POLICY add_row ON %s FOR INSERT WITH CHECK (workspace_id = (SELECT workspace.single_class()))',rel);
   EXECUTE format('CREATE POLICY modify ON %s FOR UPDATE USING (workspace_id = (SELECT workspace.single_class())) WITH CHECK (workspace_id = (SELECT workspace.single_class()))',rel);
   EXECUTE format('CREATE POLICY remove_row ON %s FOR DELETE USING (workspace_id = (SELECT workspace.single_class()))',rel);
 END LOOP;
END $scope$;
CREATE FUNCTION workspace.seed_metrics() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $seed$
DECLARE prior text := current_setting('wswy.classes',true);
BEGIN
 PERFORM set_config('wswy.classes',NEW.id::text,true);
 INSERT INTO workspace.talk_metrics (key,label,low_anchor,high_anchor,builtin)
 SELECT key,label,low_anchor,high_anchor,builtin FROM public.talk_metrics WHERE builtin;
 PERFORM set_config('wswy.classes',coalesce(prior,''),true);
 RETURN NEW;
END $seed$;
CREATE TRIGGER workspace_new_class AFTER INSERT ON public.organization_classes FOR EACH ROW EXECUTE FUNCTION workspace.seed_metrics();
