-- src/database/migrations/004_bonus_pdf.sql

INSERT INTO settings (key, value) VALUES
  ('bonus_min', '5'),
  ('bonus_max', '500'),
  ('bonus_timeout_seconds', '80'),
  ('purchase_validity_days', '30')
ON CONFLICT (key) DO NOTHING;
