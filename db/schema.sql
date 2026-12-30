PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'player',
  coins INTEGER NOT NULL DEFAULT 100,
  rubies INTEGER NOT NULL DEFAULT 250,
  grind_tokens INTEGER NOT NULL DEFAULT 0,
  total_rolls INTEGER NOT NULL DEFAULT 0,
  luck_level INTEGER NOT NULL DEFAULT 1,
  equip_slots INTEGER NOT NULL DEFAULT 3,
  inventory_capacity INTEGER NOT NULL DEFAULT 50,
  multi_roll_unlocked INTEGER NOT NULL DEFAULT 0,
  auto_roll_unlocked INTEGER NOT NULL DEFAULT 0,
  best_rarity_rank INTEGER NOT NULL DEFAULT 0,
  best_pet_id TEXT DEFAULT NULL,
  unlocked_worlds TEXT NOT NULL DEFAULT '["starter_plaza","trading_plaza"]',
  settings_json TEXT NOT NULL DEFAULT '{}',
  is_banned INTEGER NOT NULL DEFAULT 0,
  suspended_until INTEGER DEFAULT NULL,
  trade_suspended INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_pets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL,
  pet_id TEXT NOT NULL,
  variant TEXT NOT NULL DEFAULT 'Normal',
  rarity TEXT NOT NULL,
  power INTEGER NOT NULL,
  is_equipped INTEGER NOT NULL DEFAULT 0,
  is_locked INTEGER NOT NULL DEFAULT 0,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  obtained_via TEXT NOT NULL DEFAULT 'roll',
  obtained_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_pets_owner ON user_pets(owner_id);

CREATE TABLE IF NOT EXISTS collection_index (
  user_id INTEGER NOT NULL,
  pet_id TEXT NOT NULL,
  first_discovered_at INTEGER NOT NULL,
  variants_discovered TEXT NOT NULL DEFAULT '["Normal"]',
  times_obtained INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, pet_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS roll_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  pet_id TEXT NOT NULL,
  rarity TEXT NOT NULL,
  variant TEXT NOT NULL,
  odds_denominator INTEGER NOT NULL,
  rolled_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS token_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS quest_claims (
  user_id INTEGER NOT NULL,
  quest_id TEXT NOT NULL,
  period_key TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, quest_id, period_key),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS minigame_runs (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  minigame_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  score INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  completed_at INTEGER DEFAULT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS trade_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trade_uuid TEXT NOT NULL UNIQUE,
  player_a_id INTEGER NOT NULL,
  player_b_id INTEGER NOT NULL,
  player_a_pet_ids TEXT NOT NULL,
  player_b_pet_ids TEXT NOT NULL,
  player_a_rubies INTEGER NOT NULL DEFAULT 0,
  player_b_rubies INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS booth_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL,
  pet_instance_id INTEGER NOT NULL UNIQUE,
  price_rubies INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (pet_instance_id) REFERENCES user_pets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rap_values (
  pet_id TEXT NOT NULL,
  variant TEXT NOT NULL,
  rap INTEGER NOT NULL DEFAULT 0,
  sales_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (pet_id, variant)
);

CREATE TABLE IF NOT EXISTS rap_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pet_id TEXT NOT NULL,
  variant TEXT NOT NULL,
  ruby_value INTEGER NOT NULL,
  source TEXT NOT NULL,
  recorded_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS game_config (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS update_proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at INTEGER NOT NULL,
  published_at INTEGER DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL,
  command TEXT NOT NULL,
  details_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
