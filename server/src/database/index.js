/* SPDX-License-Identifier: GPL-3.0-or-later */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");
const config = require("../config");

const DB_PATH = config.paths.database;
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(config.paths.sessions, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode=WAL;");
db.exec("PRAGMA foreign_keys=ON;");
db.exec("PRAGMA busy_timeout=5000;");

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_preferences(
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  kids_mode INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_sessions(
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT,
  ua TEXT
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
CREATE TABLE IF NOT EXISTS history(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  kind TEXT,
  title TEXT,
  poster TEXT,
  magnet TEXT,
  progress REAL NOT NULL DEFAULT 0,
  duration REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, item_key)
);
CREATE INDEX IF NOT EXISTS idx_history_user ON history(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS favorites(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  kind TEXT,
  title TEXT,
  poster TEXT,
  magnet TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, item_key)
);
CREATE TABLE IF NOT EXISTS reactions(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  kind TEXT,
  value INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, item_key)
);
CREATE INDEX IF NOT EXISTS idx_reactions_item ON reactions(item_key, value);
CREATE TABLE IF NOT EXISTS watchlist(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  kind TEXT,
  title TEXT,
  poster TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, item_key)
);
CREATE INDEX IF NOT EXISTS idx_watchlist_user ON watchlist(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS watch_stats(
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total_seconds INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS friendships(
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  responded_at INTEGER,
  PRIMARY KEY(requester_id, addressee_id),
  CHECK(requester_id <> addressee_id)
);
CREATE INDEX IF NOT EXISTS idx_friendships_addressee ON friendships(addressee_id, status);
CREATE TABLE IF NOT EXISTS suggestions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  kind TEXT,
  title TEXT,
  poster TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  responded_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_suggestions_to ON suggestions(to_user, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_suggestions_from ON suggestions(from_user, created_at DESC);
CREATE TABLE IF NOT EXISTS party_invites(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key TEXT,
  custom_id TEXT,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  responded_at INTEGER,
  UNIQUE(code, to_user)
);
CREATE INDEX IF NOT EXISTS idx_party_invites_to ON party_invites(to_user, status, created_at DESC);
CREATE TABLE IF NOT EXISTS activity_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT,
  meta TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_log(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS totp_recovery(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_totp_recovery_user ON totp_recovery(user_id);
CREATE TABLE IF NOT EXISTS dmca_suppressions(
  match_text TEXT PRIMARY KEY,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS catalog_cache(
  key TEXT PRIMARY KEY,
  public_id TEXT,
  kind TEXT NOT NULL,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  year INTEGER,
  poster TEXT,
  overview TEXT,
  rating REAL,
  genres TEXT,
  meta TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_catalog_kind ON catalog_cache(kind, updated_at DESC);
CREATE TABLE IF NOT EXISTS parties(
  code TEXT PRIMARY KEY,
  host_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key TEXT,
  kind TEXT,
  title TEXT,
  poster TEXT,
  magnet TEXT,
  position REAL NOT NULL DEFAULT 0,
  playing INTEGER NOT NULL DEFAULT 0,
  rate REAL NOT NULL DEFAULT 1,
  updated_by INTEGER,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS party_members(
  code TEXT NOT NULL REFERENCES parties(code) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY(code, user_id)
);
CREATE TABLE IF NOT EXISTS party_messages(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL REFERENCES parties(code) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_party_messages ON party_messages(code, id);
-- Guests must be able to join a watch party without an account, so attendance
-- lives in its own table keyed by a participant id ('u:<id>' for registered
-- users, 'g:<token>' for guests) rather than the users-only party_members.
CREATE TABLE IF NOT EXISTS party_participants(
  code TEXT NOT NULL,
  pid TEXT NOT NULL,
  user_id INTEGER,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY(code, pid)
);
CREATE INDEX IF NOT EXISTS idx_party_participants ON party_participants(code);
CREATE TABLE IF NOT EXISTS party_chat(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  pid TEXT NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_party_chat ON party_chat(code, id);
CREATE TABLE IF NOT EXISTS stream_sessions(
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT,
  magnet_hash TEXT,
  item_key TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  position_seg INTEGER NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,
  duration REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
`);

// 2FA columns on users (TOTP secret + enabled flag). Recovery codes live in
// totp_recovery as hashes; plaintext codes are shown to the user exactly once.
try {
  const ucols = db.prepare("PRAGMA table_info(users)").all().map((r) => r.name);
  if (!ucols.includes("totp_secret")) db.exec("ALTER TABLE users ADD COLUMN totp_secret TEXT");
  if (!ucols.includes("totp_enabled")) db.exec("ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0");
} catch (_) {}

// Admin panel columns and tables: admin flag, account bans, IP blocks and
// the site-settings key/value store (maintenance mode, registrations,
// announcement banner). THEMPGUY (the operator) is the founding admin.
try {
  const acols = db.prepare("PRAGMA table_info(users)").all().map((r) => r.name);
  if (!acols.includes("is_admin")) db.exec("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0");
  if (!acols.includes("banned_until")) db.exec("ALTER TABLE users ADD COLUMN banned_until INTEGER");
  if (!acols.includes("ban_reason")) db.exec("ALTER TABLE users ADD COLUMN ban_reason TEXT");
  db.exec(`
CREATE TABLE IF NOT EXISTS ip_blocks(
  value TEXT PRIMARY KEY,
  reason TEXT,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS site_settings(
  key TEXT PRIMARY KEY,
  value TEXT
);
`);
  db.prepare("UPDATE users SET is_admin=1 WHERE lower(username)='thempguy'").run();
} catch (_) {}

// The originating catalogue item lets Kids Mode revoke already-open streams.
try {
  const cols = db.prepare("PRAGMA table_info(stream_sessions)").all().map((r) => r.name);
  if (!cols.includes("item_key")) db.exec("ALTER TABLE stream_sessions ADD COLUMN item_key TEXT");
} catch (_) {}

// Migrations for databases created before position/duration tracking existed.
try {
  const cols = db.prepare("PRAGMA table_info(stream_sessions)").all().map((r) => r.name);
  if (!cols.includes("position")) db.exec("ALTER TABLE stream_sessions ADD COLUMN position REAL NOT NULL DEFAULT 0");
  if (!cols.includes("duration")) db.exec("ALTER TABLE stream_sessions ADD COLUMN duration REAL NOT NULL DEFAULT 0");
} catch (_) {}

// Watch party columns added when guest joining, host hand-off and revisioned
// state sync were introduced. host_pid is the current controller ('u:<id>'),
// which can change when a registered member claims a party whose host left.
try {
  const cols = db.prepare("PRAGMA table_info(parties)").all().map((r) => r.name);
  if (!cols.includes("host_pid")) db.exec("ALTER TABLE parties ADD COLUMN host_pid TEXT");
  if (!cols.includes("host_seen")) db.exec("ALTER TABLE parties ADD COLUMN host_seen INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("state_version")) db.exec("ALTER TABLE parties ADD COLUMN state_version INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("status")) db.exec("ALTER TABLE parties ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  // source_id is the host's chosen source index ('src0'...); custom_id links a
  // party built from a pasted torrent to its ephemeral in-memory source.
  const pcols = db.prepare("PRAGMA table_info(parties)").all().map((r) => r.name);
  if (!pcols.includes("source_id")) db.exec("ALTER TABLE parties ADD COLUMN source_id TEXT");
  if (!pcols.includes("custom_id")) db.exec("ALTER TABLE parties ADD COLUMN custom_id TEXT");
} catch (_) {}

// Seed the watch-time leaderboard from history already on disk so existing
// accounts do not all start at zero. INSERT OR IGNORE makes this a one-time
// seed: rows created later by real accrual are never overwritten. History
// positions overstate true watch time a little (seeking), which only affects
// this starting baseline.
try {
  const now = Date.now();
  db.exec(`INSERT OR IGNORE INTO watch_stats(user_id,total_seconds,updated_at)
    SELECT user_id, CAST(COALESCE(SUM(progress),0) AS INTEGER), ${now} FROM history GROUP BY user_id`);
} catch (_) {}

// Public IDs: the browser must never see kind:source:source_id keys (they leak
// upstream names such as yts/anilist/eztv/nyaa in URLs). Mint an opaque random
// public_id per catalog row and resolve it server-side only.
try {
  const cols = db.prepare("PRAGMA table_info(catalog_cache)").all().map((r) => r.name);
  if (!cols.includes("public_id")) db.exec("ALTER TABLE catalog_cache ADD COLUMN public_id TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_public_id ON catalog_cache(public_id) WHERE public_id IS NOT NULL");
  const missing = db.prepare("SELECT key FROM catalog_cache WHERE public_id IS NULL OR public_id=''").all();
  const upd = db.prepare("UPDATE catalog_cache SET public_id=? WHERE key=?");
  const exists = db.prepare("SELECT 1 FROM catalog_cache WHERE public_id=?");
  for (const row of missing) {
    let pid = "";
    do { pid = crypto.randomBytes(18).toString("base64url"); } while (exists.get(pid));
    upd.run(pid, row.key);
  }
  // Rewrite any already-stored user rows that used the internal key format,
  // and any proxied poster URLs that embedded that key, to the public ID.
  const remap = (table, posterCol) => {
    let rows = [];
    try { rows = db.prepare(`SELECT rowid, item_key${posterCol ? ", poster" : ""} FROM ${table} WHERE item_key LIKE '%:%'`).all(); } catch (_) { return; }
    for (const r of rows) {
      const pub = db.prepare("SELECT public_id FROM catalog_cache WHERE key=?").get(r.item_key);
      if (!pub || !pub.public_id) continue;
      try {
        if (posterCol && r.poster && String(r.poster).includes("/api/image?key=")) {
          db.prepare(`UPDATE ${table} SET item_key=?, poster=? WHERE rowid=?`).run(pub.public_id, `/api/image?id=${encodeURIComponent(pub.public_id)}`, r.rowid);
        } else {
          db.prepare(`UPDATE ${table} SET item_key=? WHERE rowid=?`).run(pub.public_id, r.rowid);
        }
      } catch (_) {}
    }
  };
  remap("history", true);
  remap("favorites", true);
  remap("parties", true);
  // Source links are server-side only. Older builds copied the magnet into
  // each user's history/favourites row, which made every /api/history response
  // hand the client a working torrent link. Clear them; playback resolves the
  // source from the catalogue by item key instead.
  try { db.exec("UPDATE history SET magnet=NULL WHERE magnet IS NOT NULL"); } catch (_) {}
  try { db.exec("UPDATE favorites SET magnet=NULL WHERE magnet IS NOT NULL"); } catch (_) {}
} catch (_) {}

module.exports = { db, DB_PATH };
