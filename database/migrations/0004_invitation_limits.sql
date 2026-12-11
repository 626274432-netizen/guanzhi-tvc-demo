ALTER TABLE users ADD COLUMN video_limit integer CHECK(video_limit>=0 AND video_limit<=1000000);
ALTER TABLE users ADD COLUMN real_generation_enabled boolean NOT NULL DEFAULT false;
UPDATE users SET real_generation_enabled=true WHERE is_owner;
CREATE TABLE invitation_settings (
 id integer PRIMARY KEY CHECK(id=1), max_accounts integer CHECK(max_accounts>=0 AND max_accounts<=1000000),
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO invitation_settings(id,max_accounts) VALUES(1,NULL);
