-- src/database/migrations/008_channel.sql

INSERT INTO settings (key, value) VALUES
  ('channel_purchase_url', 'https://wa.me/5500000000000'),
  ('stock_validity_days', '30')
ON CONFLICT (key) DO NOTHING;
