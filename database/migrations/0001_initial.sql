CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS users (
 id uuid PRIMARY KEY, name text NOT NULL, role text NOT NULL CHECK(role IN ('admin','user')),
 invite_hash text NOT NULL UNIQUE, status text NOT NULL DEFAULT 'active',
 available integer NOT NULL DEFAULT 100 CHECK(available>=0), reserved integer NOT NULL DEFAULT 0 CHECK(reserved>=0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), expires_at timestamptz NOT NULL,
 policy_version text NOT NULL, consent_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS login_attempts (bucket text PRIMARY KEY, count integer NOT NULL, window_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS assets (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), name text NOT NULL,
 storage_key text NOT NULL, mime text NOT NULL, bytes integer NOT NULL, width integer NOT NULL,height integer NOT NULL,
 policy_version text NOT NULL, rights_confirmed_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS quotes (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), request_hash text NOT NULL,
 units integer NOT NULL CHECK(units>0), expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS generation_tasks (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), batch_id uuid NOT NULL,
 provider text NOT NULL CHECK(provider='mock'), provider_task_id text, idempotency_key text NOT NULL,
 request_hash text NOT NULL, request jsonb NOT NULL, state text NOT NULL,
 units integer NOT NULL, message text, output_key text, output_sha256 text, output_bytes integer,
 starred boolean NOT NULL DEFAULT false, deleted_at timestamptz,
 policy_version text NOT NULL, rights_confirmed_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS tasks_owner_created ON generation_tasks(owner_id,created_at DESC);
CREATE TABLE IF NOT EXISTS task_assets (
 task_id uuid NOT NULL REFERENCES generation_tasks(id), asset_id uuid NOT NULL REFERENCES assets(id),
 role text NOT NULL CHECK(role IN ('first_frame','last_frame')), PRIMARY KEY(task_id,role)
);
CREATE TABLE IF NOT EXISTS task_events (
 id bigserial PRIMARY KEY, task_id uuid NOT NULL REFERENCES generation_tasks(id), state text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS usage_ledger (
 id bigserial PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), task_id uuid NOT NULL REFERENCES generation_tasks(id),
 event_type text NOT NULL CHECK(event_type IN ('reserve','settle','release')),units integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(task_id,event_type)
);
CREATE TABLE IF NOT EXISTS outbox_events (
 id uuid PRIMARY KEY, task_id uuid NOT NULL REFERENCES generation_tasks(id),
 available_at timestamptz NOT NULL DEFAULT now(), dispatched_at timestamptz
);
CREATE TABLE IF NOT EXISTS reports (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL CHECK(kind IN ('feedback','deletion')),
 message text NOT NULL, status text NOT NULL DEFAULT 'received', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS worker_health (id text PRIMARY KEY, heartbeat_at timestamptz NOT NULL);
