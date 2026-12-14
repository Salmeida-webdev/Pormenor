PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','operator','observer')),
  role_label TEXT NOT NULL,
  initials TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket_hash TEXT PRIMARY KEY,
  window_started_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);

INSERT OR IGNORE INTO auth_users
(id,email,password_salt,password_hash,display_name,role,role_label,initials,created_at)
VALUES
('admin','admin@pormenor.test','fbaf1e1a59db65779319a917d4efa0c6','556277a37690df92c5345254033ff967ec86762cc3c2a588a0a9c32bc8ae732e','Marina Costa','admin','Administradora','MC',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('operator','operacao@pormenor.test','88490451bd166e2a7398be28ad3e1257','445d55d3a4636a1f523bb24eb744fca07d7e6257716b908f4e528901af85a435','Rafael Nunes','operator','Equipe de operação','RN',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('observer','observador@pormenor.test','4d8e15e0512a6ff80e43e9d1c042a2b0','061e78042cadd65c7279654eb819d3066b4bf5fb00f0eb8c95919431a8023399','Lia Martins','observer','Observadora','LM',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
