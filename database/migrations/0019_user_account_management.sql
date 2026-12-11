ALTER TABLE users ADD COLUMN admin_note text NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN account_revision integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN last_login_at timestamptz;
ALTER TABLE users ADD COLUMN email_verification_method text CHECK(email_verification_method IN ('email','admin'));
UPDATE users SET email_verification_method='email' WHERE email_verified_at IS NOT NULL;
CREATE TABLE user_login_events (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id),
 username text NOT NULL,
 method text NOT NULL CHECK(method IN ('register','password')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_login_events_user_date ON user_login_events(user_id,created_at DESC,id);
CREATE INDEX admin_audit_target_date ON admin_audit(target_id,created_at DESC,id);
