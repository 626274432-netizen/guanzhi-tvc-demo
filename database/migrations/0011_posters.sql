CREATE TABLE poster_tasks (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), model text NOT NULL,
 idempotency_key text NOT NULL, request_hash text NOT NULL, request jsonb NOT NULL,
 state text NOT NULL CHECK(state IN ('accepted','generating','saving','succeeded','failed','submission_unknown','save_failed','billing_pending')),
 price_snapshot jsonb NOT NULL, reserved_units bigint NOT NULL CHECK(reserved_units>0), settled_units bigint,
 upstream_request_id text, receipt jsonb, message text, started_at timestamptz,
 starred boolean NOT NULL DEFAULT false, deleted_at timestamptz, policy_version text NOT NULL,
 rights_confirmed_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,idempotency_key)
);
CREATE INDEX poster_owner_time ON poster_tasks(owner_id,created_at DESC);
CREATE TABLE poster_images (
 id uuid PRIMARY KEY, task_id uuid NOT NULL REFERENCES poster_tasks(id), owner_id uuid NOT NULL REFERENCES users(id),
 position integer NOT NULL, original_key text NOT NULL, output_key text NOT NULL, width integer NOT NULL, height integer NOT NULL,
 bytes integer NOT NULL, sha256 text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(task_id,position)
);
CREATE TABLE poster_events (
 id bigserial PRIMARY KEY, task_id uuid NOT NULL REFERENCES poster_tasks(id), state text NOT NULL, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE point_ledger ADD COLUMN poster_task_id uuid REFERENCES poster_tasks(id);
CREATE UNIQUE INDEX point_ledger_poster_event ON point_ledger(poster_task_id,event_type) WHERE poster_task_id IS NOT NULL;
ALTER TABLE point_ledger ADD CONSTRAINT ledger_single_task CHECK(task_id IS NULL OR poster_task_id IS NULL);
