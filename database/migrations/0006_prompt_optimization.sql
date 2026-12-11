CREATE TABLE prompt_optimizations (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES users(id),
 request_key text NOT NULL,
 request_hash text NOT NULL,
 model text NOT NULL,
 skill_version text NOT NULL,
 state text NOT NULL CHECK (state IN ('running','succeeded','failed')),
 result jsonb,
 usage jsonb,
 estimated_cost_yuan numeric(14,8),
 error_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,request_key)
);
CREATE INDEX prompt_optimizations_owner_time ON prompt_optimizations(owner_id,created_at DESC);
