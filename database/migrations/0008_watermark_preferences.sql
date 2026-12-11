ALTER TABLE users ADD COLUMN remove_visible_watermark boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN watermark_consent_id uuid;
ALTER TABLE quotes ADD COLUMN watermark_snapshot jsonb;
ALTER TABLE generation_tasks ADD COLUMN watermark_snapshot jsonb;
-- Independent of user/task deletion: required recipient records must survive ordinary cleanup.
CREATE TABLE watermark_events (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 subject_name text NOT NULL,
 event text NOT NULL CHECK(event IN ('enabled','disabled','task_requested','output_saved','file_served')),
 task_id uuid,
 policy_version text NOT NULL,
 details jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(),
 retain_until timestamptz NOT NULL DEFAULT now() + interval '6 months'
);
CREATE INDEX watermark_events_owner ON watermark_events(owner_id,created_at DESC);
CREATE INDEX watermark_events_created ON watermark_events(created_at DESC);
CREATE FUNCTION protect_watermark_events() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' OR OLD.retain_until > now() THEN
   RAISE EXCEPTION 'Watermark compliance logs are immutable and retained for at least six months';
 END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER watermark_events_retention BEFORE UPDATE OR DELETE ON watermark_events FOR EACH ROW EXECUTE FUNCTION protect_watermark_events();
