-- src/database/migrations/006_support.sql

INSERT INTO settings (key, value) VALUES
  ('support_url', 'https://wa.me/5500000000000'),
  ('support_phone', '5500000000000')
ON CONFLICT (key) DO NOTHING;
