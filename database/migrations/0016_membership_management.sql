ALTER TABLE membership_plans ADD COLUMN duration_days integer;
UPDATE membership_plans SET duration_days=months*30;
ALTER TABLE membership_plans ALTER COLUMN duration_days SET NOT NULL;
ALTER TABLE membership_plans ADD CONSTRAINT membership_days_range CHECK(duration_days BETWEEN 1 AND 3650);
-- Existing grants retain their original dates and snapshots.
ALTER TABLE membership_plans ALTER COLUMN months DROP NOT NULL;
ALTER TABLE membership_plans ADD COLUMN deleted_at timestamptz;
ALTER TABLE entitlement_grants ADD COLUMN revision integer NOT NULL DEFAULT 0;
