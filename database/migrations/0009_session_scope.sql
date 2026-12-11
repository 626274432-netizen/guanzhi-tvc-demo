-- Existing sessions remain valid in the creator frontend only.
ALTER TABLE sessions ADD COLUMN scope text NOT NULL DEFAULT 'front' CHECK(scope IN ('front','admin'));
CREATE INDEX sessions_user_scope ON sessions(user_id,scope);
