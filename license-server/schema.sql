CREATE TABLE IF NOT EXISTS activation_codes (
  code_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('trial', 'paid')),
  days INTEGER NOT NULL CHECK (days > 0),
  created_at TEXT NOT NULL,
  claimed_install_id TEXT,
  claimed_license_id TEXT
);

CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  install_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('trial', 'paid')),
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS licenses_install_id_idx ON licenses (install_id);
