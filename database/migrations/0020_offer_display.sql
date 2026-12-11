CREATE TABLE offer_display_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  revision integer NOT NULL DEFAULT 0,
  qr_image bytea,
  qr_mime text CHECK (qr_mime IN ('image/png','image/jpeg')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO offer_display_settings(id) VALUES (true);
