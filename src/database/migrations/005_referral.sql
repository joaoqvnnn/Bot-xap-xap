-- src/database/migrations/005_referral.sql

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS referred_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pending_referral_code VARCHAR(50);

CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by);

INSERT INTO settings (key, value) VALUES
  ('commission_percentage', '10'),
  ('commission_min', '5'),
  ('commission_max', '500'),
  ('commission_timeout_seconds', '80')
ON CONFLICT (key) DO NOTHING;
