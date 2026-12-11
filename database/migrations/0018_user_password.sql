ALTER TABLE users ADD COLUMN username text UNIQUE;
ALTER TABLE users ADD COLUMN password_hash text;
-- Existing verified email accounts set their first password through email recovery.
-- Their identity and all entitlements remain unchanged.
UPDATE users SET username='user_'||substr(replace(id::text,'-',''),1,24) WHERE role='user' AND email IS NOT NULL;
ALTER TABLE email_challenges DROP CONSTRAINT email_challenges_purpose_check;
ALTER TABLE email_challenges ADD CONSTRAINT email_challenges_purpose_check CHECK(purpose IN ('register','login','reset'));
UPDATE email_challenges SET state='consumed' WHERE state IN ('sent','pending');
DELETE FROM sessions WHERE scope='front';
