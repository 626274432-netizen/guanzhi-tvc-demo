-- 新积分账户独立于历史测试额度，旧账不改写。内部单位为百万分之一积分。
ALTER TABLE users ADD COLUMN points_available bigint NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN points_reserved bigint NOT NULL DEFAULT 0 CHECK(points_reserved>=0);
ALTER TABLE quotes ADD COLUMN billing_snapshot jsonb;
ALTER TABLE generation_tasks ADD COLUMN billing_snapshot jsonb;
ALTER TABLE generation_tasks ADD COLUMN settled_point_units bigint;
ALTER TABLE generation_tasks ADD COLUMN settlement_detail jsonb;
CREATE TABLE point_ledger (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), task_id uuid REFERENCES generation_tasks(id),
 actor_id uuid REFERENCES users(id), event_type text NOT NULL CHECK(event_type IN ('grant','adjustment','reserve','settle','release')),
 units bigint NOT NULL, available_delta bigint NOT NULL, reserved_delta bigint NOT NULL,
 available_after bigint NOT NULL, reserved_after bigint NOT NULL,
 reason text NOT NULL, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(task_id,event_type)
);
CREATE INDEX point_ledger_owner_created ON point_ledger(owner_id,created_at DESC);
ALTER TABLE assets ADD COLUMN media_kind text NOT NULL DEFAULT 'image' CHECK(media_kind IN ('image','video','audio'));
ALTER TABLE assets ADD COLUMN duration_ms integer;
ALTER TABLE task_assets DROP CONSTRAINT task_assets_role_check;
ALTER TABLE task_assets ADD CONSTRAINT task_assets_role_check CHECK(role IN ('first_frame','last_frame','reference_image','reference_video','reference_audio'));
ALTER TABLE task_assets DROP CONSTRAINT task_assets_pkey;
ALTER TABLE task_assets ADD PRIMARY KEY(task_id,asset_id,role);
CREATE UNIQUE INDEX task_single_frame ON task_assets(task_id,role) WHERE role IN ('first_frame','last_frame');
-- 报价单位已更换，旧的未提交报价失效；受理中的旧任务依旧走原账本。
UPDATE quotes SET expires_at=LEAST(expires_at,now());
