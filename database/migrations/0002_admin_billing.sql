ALTER TABLE users ADD COLUMN is_owner boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX one_bootstrap_owner ON users(is_owner) WHERE is_owner;
ALTER TABLE users ADD CONSTRAINT user_status CHECK(status IN ('active','suspended'));
CREATE TABLE pricing_versions (
 id bigserial PRIMARY KEY, rate_768 integer NOT NULL CHECK(rate_768 BETWEEN 1 AND 1000),
 rate_2k integer NOT NULL CHECK(rate_2k BETWEEN 1 AND 1000),
 reason text NOT NULL, actor_id uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO pricing_versions(rate_768,rate_2k,reason) VALUES(1,1,'M1 测试规则迁移：每秒 1 额度');
ALTER TABLE quotes ADD COLUMN pricing_version bigint NOT NULL DEFAULT 1 REFERENCES pricing_versions(id);
ALTER TABLE generation_tasks ADD COLUMN pricing_version bigint NOT NULL DEFAULT 1 REFERENCES pricing_versions(id);
CREATE TABLE credit_adjustments (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), actor_id uuid REFERENCES users(id),
 delta integer NOT NULL, available_after integer NOT NULL, reason text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('opening','adjustment')), created_at timestamptz NOT NULL DEFAULT now()
);
-- 历史余额基线：余额 + 冻结 + 既往结算，确保迁移前后全账期可核对。
INSERT INTO credit_adjustments(id,owner_id,delta,available_after,reason,kind)
 SELECT id,id,available+reserved+COALESCE((SELECT sum(units)::int FROM usage_ledger WHERE owner_id=u.id AND event_type='settle'),0),available,'M1 历史初始额度（迁移基线）','opening' FROM users u;
CREATE TABLE admin_audit (
 id uuid PRIMARY KEY, actor_id uuid NOT NULL REFERENCES users(id), target_id uuid REFERENCES users(id),
 action text NOT NULL, details jsonb NOT NULL, request_key text NOT NULL,
 fingerprint text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(actor_id,request_key)
);
CREATE INDEX adjustments_owner_date ON credit_adjustments(owner_id,created_at DESC);
CREATE INDEX ledger_owner_date ON usage_ledger(owner_id,created_at DESC);
