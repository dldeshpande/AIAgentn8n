-- Pathwise MVP schema (slice 1).
-- Runs as the schema owner. The application connects as `pathwise_app`, which is NOT the
-- table owner, so Row-Level Security applies to every query it makes.
-- Every user-owned table carries user_id and a policy bound to the session variable
-- app.user_id, which src/lib/db.ts sets per transaction (withUser).

CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE app_status AS ENUM (
  'saved','applied','screening','interviewing','offer',
  'accepted','declined','rejected','withdrawn','ghosted');

-- ── Identity (accessed only by the auth module; no RLS) ─────────────────────────────
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext UNIQUE NOT NULL,
  name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE login_tokens (
  token_hash bytea PRIMARY KEY,
  email citext NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE TABLE sessions (
  id_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ── User-owned data ───────────────────────────────────────────────────────────────
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  timezone text NOT NULL DEFAULT 'UTC',
  target_roles text[] NOT NULL DEFAULT '{}',
  follow_up_days int NOT NULL DEFAULT 7 CHECK (follow_up_days BETWEEN 1 AND 60),
  stale_days int NOT NULL DEFAULT 21 CHECK (stale_days BETWEEN 3 AND 120),
  ghost_days int NOT NULL DEFAULT 14 CHECK (ghost_days BETWEEN 3 AND 120),
  max_notifications_per_day int NOT NULL DEFAULT 5
);

CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  name text NOT NULL,
  normalized_name text NOT NULL,
  website text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, normalized_name)
);

CREATE TABLE applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies ON DELETE RESTRICT,
  title text NOT NULL,
  normalized_title text NOT NULL,
  status app_status NOT NULL DEFAULT 'saved',
  stage_order double precision NOT NULL DEFAULT 0,
  location text,
  remote_type text CHECK (remote_type IN ('onsite','hybrid','remote')),
  salary_min numeric,
  salary_max numeric,
  salary_currency char(3),
  salary_period text CHECK (salary_period IN ('year','month','day','hour')),
  source text,
  source_url text,
  source_url_hash text,
  application_url text,
  job_description text,
  jd_summary text,
  skills_required text[] NOT NULL DEFAULT '{}',
  skills_nice text[] NOT NULL DEFAULT '{}',
  saved_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz,
  deadline_at timestamptz,
  closed_at timestamptz,
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  priority smallint NOT NULL DEFAULT 0,
  tags text[] NOT NULL DEFAULT '{}',
  archived boolean NOT NULL DEFAULT false,
  extraction_meta jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1,
  CHECK (salary_min IS NULL OR salary_max IS NULL OR salary_min <= salary_max)
);
CREATE UNIQUE INDEX applications_url_uniq ON applications (user_id, source_url_hash)
  WHERE source_url_hash IS NOT NULL AND NOT archived;
CREATE INDEX applications_status_idx ON applications (user_id, status, last_activity_at);
CREATE INDEX applications_company_idx ON applications (user_id, company_id);

CREATE TABLE status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications ON DELETE CASCADE,
  from_status app_status,
  to_status app_status NOT NULL,
  changed_by text NOT NULL CHECK (changed_by IN ('user','agent_approved','import','system')),
  suggestion_id uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX status_history_app_idx ON status_history (application_id, changed_at);

CREATE TABLE contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  company_id uuid REFERENCES companies ON DELETE SET NULL,
  name text NOT NULL,
  email citext,
  phone text,
  linkedin_url text,
  title text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE application_contacts (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'recruiter'
    CHECK (role IN ('recruiter','hiring_manager','referrer','interviewer','other')),
  PRIMARY KEY (application_id, contact_id)
);

CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('interview','assessment','deadline','other')),
  title text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  location text,
  meeting_url text,
  confirmed boolean NOT NULL DEFAULT false,   -- only ever set true by the user
  prep_notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_upcoming_idx ON events (user_id, starts_at);

CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  application_id uuid REFERENCES applications ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  reason text,
  due_at timestamptz NOT NULL,
  snoozed_until timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','dismissed','resolved')),
  created_by text NOT NULL DEFAULT 'user' CHECK (created_by IN ('user','rules','agent')),
  rule_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, rule_key)
);
CREATE INDEX tasks_open_idx ON tasks (user_id, status, due_at);

CREATE TABLE notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications ON DELETE CASCADE,
  body text NOT NULL,
  created_by text NOT NULL DEFAULT 'user' CHECK (created_by IN ('user','agent')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE communications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  application_id uuid REFERENCES applications ON DELETE CASCADE,
  contact_id uuid REFERENCES contacts ON DELETE SET NULL,
  direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
  channel text NOT NULL DEFAULT 'email',
  subject text,
  body_text text,
  summary text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  logged_by text NOT NULL DEFAULT 'user' CHECK (logged_by IN ('user','agent_approved','sync'))
);
CREATE INDEX communications_app_idx ON communications (application_id, occurred_at);

-- ── Agent: suggestions (suggest / approval tiers) and immutable action audit ─────────
CREATE TABLE agent_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('status_change','follow_up','field_update','merge_duplicate')),
  application_id uuid REFERENCES applications ON DELETE CASCADE,
  payload jsonb NOT NULL,
  payload_hash text NOT NULL,
  rationale text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '[]',
  confidence real,
  source text NOT NULL CHECK (source IN ('rules','llm','user')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','expired','executed','failed')),
  dedupe_key text,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '14 days',
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX agent_suggestions_pending_idx ON agent_suggestions (user_id, status, created_at);

CREATE TABLE agent_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  suggestion_id uuid REFERENCES agent_suggestions ON DELETE SET NULL,
  tool text NOT NULL,
  input jsonb NOT NULL,
  result jsonb,
  status text NOT NULL CHECK (status IN ('executed','failed')),
  approved_by_user boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ── Row-Level Security ─────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles','companies','applications','status_history','contacts',
    'application_contacts','events','tasks','notes','communications','agent_suggestions','agent_actions']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY owner_only ON %I
      USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
      WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

-- agent_actions is append-only for the application role.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pathwise_app;
REVOKE UPDATE, DELETE ON agent_actions FROM pathwise_app;
