CREATE TABLE IF NOT EXISTS user_roles (
  telegram_id TEXT NOT NULL,
  role TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'admin',
  granted_at INTEGER NOT NULL,
  expires_at INTEGER,
  PRIMARY KEY (telegram_id, role)
);
CREATE INDEX IF NOT EXISTS user_roles_role ON user_roles(role);
CREATE TABLE IF NOT EXISTS bans (
  telegram_id TEXT PRIMARY KEY NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  banned_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS purchases (
  invoice_payload TEXT PRIMARY KEY NOT NULL,
  telegram_id TEXT NOT NULL,
  role TEXT NOT NULL,
  stars INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  charge_id TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS purchases_user ON purchases(telegram_id, created_at);
CREATE TABLE IF NOT EXISTS admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT,
  details TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_settings (
  setting_key TEXT PRIMARY KEY NOT NULL,
  setting_value TEXT NOT NULL
);
INSERT OR IGNORE INTO bot_settings (setting_key, setting_value) VALUES
  ('price_sponsor', '0'),
  ('price_donater', '0'),
  ('sales_enabled', '0');
