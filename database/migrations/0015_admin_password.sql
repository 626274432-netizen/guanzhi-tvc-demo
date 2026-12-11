CREATE TABLE admin_credentials (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,64}$'),
  password_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- The login mechanism changes for both scopes; revoke sessions issued under the old mechanism.
DELETE FROM sessions;
