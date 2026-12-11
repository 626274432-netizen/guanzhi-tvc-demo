ALTER TABLE entitlement_grants DROP CONSTRAINT entitlement_grants_kind_check;
ALTER TABLE entitlement_grants ADD CONSTRAINT entitlement_grants_kind_check CHECK(kind IN ('signup','bonus','package'));
ALTER TABLE entitlement_grants ADD CONSTRAINT video_bonus_only CHECK(kind<>'bonus' OR (expires_at IS NULL AND image_total IS NOT NULL AND image_total=0 AND video_total>0));
