ALTER TABLE users ADD COLUMN avatar_image bytea;
ALTER TABLE users ADD CONSTRAINT avatar_image_size CHECK (avatar_image IS NULL OR octet_length(avatar_image)<=524288);
CREATE TABLE self_account_events (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id),
 action text NOT NULL CHECK(action IN ('profile','password')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX self_account_events_user_date ON self_account_events(user_id,created_at DESC);
