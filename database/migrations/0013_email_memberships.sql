ALTER TABLE users ADD COLUMN email text UNIQUE;
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
CREATE TABLE membership_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), registration_enabled boolean NOT NULL DEFAULT true,
 gift_video integer NOT NULL DEFAULT 3 CHECK(gift_video BETWEEN 0 AND 1000),
 gift_image integer NOT NULL DEFAULT 10 CHECK(gift_image BETWEEN 0 AND 1000)
);
INSERT INTO membership_settings(id) VALUES(true);
CREATE TABLE membership_plans (
 id uuid PRIMARY KEY, name text NOT NULL, price_fen integer NOT NULL CHECK(price_fen>=0),
 months integer NOT NULL CHECK(months BETWEEN 1 AND 36), videos integer NOT NULL CHECK(videos BETWEEN 1 AND 100000),
 image_unlimited boolean NOT NULL DEFAULT true, active boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO membership_plans(id,name,price_fen,months,videos) VALUES
 ('aa000000-0000-4000-8000-000000000001','入门套餐',9900,1,12),
 ('aa000000-0000-4000-8000-000000000002','季度套餐',158800,3,280),
 ('aa000000-0000-4000-8000-000000000003','半年套餐',288800,6,560);
CREATE TABLE entitlement_grants (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL CHECK(kind IN ('signup','package')),
 plan_id uuid REFERENCES membership_plans(id), snapshot jsonb NOT NULL, title text NOT NULL,
 video_total integer NOT NULL CHECK(video_total>=0), video_used integer NOT NULL DEFAULT 0 CHECK(video_used>=0),
 video_reserved integer NOT NULL DEFAULT 0 CHECK(video_reserved>=0),
 image_total integer CHECK(image_total>=0), image_used integer NOT NULL DEFAULT 0 CHECK(image_used>=0),
 image_reserved integer NOT NULL DEFAULT 0 CHECK(image_reserved>=0),
 starts_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(video_used+video_reserved<=video_total),
 CHECK(image_total IS NULL OR image_used+image_reserved<=image_total),
 CHECK(kind<>'signup' OR (expires_at IS NULL AND image_total IS NOT NULL)),
 CHECK(expires_at IS NULL OR expires_at>starts_at)
);
CREATE UNIQUE INDEX signup_once ON entitlement_grants(owner_id) WHERE kind='signup';
CREATE INDEX entitlement_owner ON entitlement_grants(owner_id);
CREATE TABLE entitlement_reservations (
 task_id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), grant_id uuid NOT NULL REFERENCES entitlement_grants(id),
 media text NOT NULL CHECK(media IN ('video','image')), state text NOT NULL CHECK(state IN ('reserved','settled','released')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE email_challenges (
 id uuid PRIMARY KEY, email text NOT NULL, purpose text NOT NULL CHECK(purpose IN ('register','login')),
 digest text NOT NULL, attempts integer NOT NULL DEFAULT 0, state text NOT NULL CHECK(state IN ('pending','sent','failed','consumed')),
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_rate ON email_challenges(email,created_at DESC);
CREATE TABLE email_verify_limits (bucket text PRIMARY KEY, count integer NOT NULL, window_at timestamptz NOT NULL);
