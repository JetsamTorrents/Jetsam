/* SPDX-License-Identifier: GPL-3.0-or-later */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import config from "../config/index.js";
import { Cache } from "./cache.js";
import { assertIdentifier, splitStatements, normalizeSql, mysqlSchema, postgresSchema } from "./dialects.js";


const provider = config.database.provider;
const DB_PATH = provider === "sqlite" ? config.paths.database : null;

class Database {
  constructor() {
    this.connection = null;
    this.pool = null;
    this.cacheClient = null;
    this.cache = new Cache();
    this.provider = provider;
  }

  async connectCache() {
    if (config.database.cache.provider !== "redis") return;
    const Redis = (await import("ioredis")).default;
    this.cacheClient = new Redis(config.database.cache.url, {
      lazyConnect: true,
      enableReadyCheck: true,
      maxRetriesPerRequest: 3,
      connectTimeout: 10000,
    });
    this.cacheClient.on("error", (error) => {
      console.error("Redis cache connection error:", error.message);
    });
    await this.cacheClient.connect();
    await this.cacheClient.ping();
    this.cache.setClient(this.cacheClient);
  }

  async connect() {
    if (provider === "sqlite") {
      fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
      fs.mkdirSync(config.paths.sessions, { recursive: true });
      this.connection = new DatabaseSync(DB_PATH);
      this.connection.exec("PRAGMA journal_mode=WAL;");
      this.connection.exec("PRAGMA foreign_keys=ON;");
      this.connection.exec("PRAGMA busy_timeout=5000;");
      await this.connectCache();
      return;
    }
    if (provider === "mysql" || provider === "mariadb") {
      const mysql = (await import("mysql2/promise")).default;
      const url = new URL(config.database.url);
      if (!["mysql:", "mariadb:"].includes(url.protocol)) throw new Error("JETSAM_DATABASE_URL must use mysql:// or mariadb://");
      this.pool = mysql.createPool({
        host: url.hostname,
        port: Number(url.port || 3306),
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        database: decodeURIComponent(url.pathname.replace(/^\//, "")),
        waitForConnections: true,
        connectionLimit: config.database.pool.max,
        // Bound queued work: an unreachable database must reject excess
        // requests instead of letting an unlimited FIFO grow forever.
        queueLimit: config.database.pool.queueLimit,
        connectTimeout: 5000,
        enableKeepAlive: true,
        charset: "utf8mb4_unicode_ci",
        ssl: config.database.ssl ? { rejectUnauthorized: true } : undefined,
      });
      await this.pool.query("SELECT 1");
      await this.connectCache();
      return;
    }
    if (provider === "postgres") {
      const { Pool } = await import("pg");
      this.pool = new Pool({
        connectionString: config.database.url,
        min: config.database.pool.min,
        max: config.database.pool.max,
        ssl: config.database.ssl ? { rejectUnauthorized: true } : undefined,
        application_name: "jetsam",
      });
      await this.pool.query("SELECT 1");
      await this.connectCache();
      return;
    }
    if (provider === "mongodb") {
      throw new Error("MongoDB is not available: Jetsam uses relational SQL queries and requires a document-repository implementation before MongoDB can be enabled");
    }
    throw new Error("Unsupported database provider: " + provider);
  }

  prepare(sql) {
    const normalized = normalizeSql(sql, provider);
    if (provider === "sqlite") {
      const statement = this.connection.prepare(normalized);
      return {
        get: async (...params) => statement.get(...params),
        all: async (...params) => statement.all(...params),
        run: async (...params) => statement.run(...params),
      };
    }
    return {
      get: async (...params) => {
        const result = await this.query(normalized, params);
        return result.rows[0] ?? undefined;
      },
      all: async (...params) => {
        const result = await this.query(normalized, params);
        return result.rows;
      },
      run: async (...params) => {
        const result = await this.query(normalized, params);
        return { changes: result.rowCount, lastInsertRowid: result.lastInsertRowid ?? null };
      },
    };
  }

  async query(sql, params = []) {
    if (provider === "mysql" || provider === "mariadb") {
      const [rows] = await this.pool.execute(sql, params);
      if (Array.isArray(rows)) return { rows, rowCount: rows.length, lastInsertRowid: null };
      return { rows: [], rowCount: Number(rows.affectedRows || 0), lastInsertRowid: rows.insertId || null };
    }
    const result = await this.pool.query(sql, params);
    return {
      rows: result.rows || [],
      rowCount: Number(result.rowCount || 0),
      lastInsertRowid: result.rows?.[0]?.id ?? null,
    };
  }

  async exec(sql) {
    if (provider === "sqlite") {
      this.connection.exec(sql);
      return;
    }
    for (const statement of splitStatements(sql)) {
      let normalized = normalizeSql(statement, provider);
      if ((provider === "mysql" || provider === "mariadb") &&
          (/^CREATE\s+TABLE\b/i.test(normalized) || /^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(normalized))) {
        normalized = mysqlSchema(normalized).join("\n");
      } else if (provider === "postgres") {
        normalized = postgresSchema(normalized).join("\n");
      }
      try {
        await this.pool.query(normalized);
      } catch (error) {
        if ((provider === "mysql" || provider === "mariadb") &&
            (error.code === "ER_DUP_KEYNAME" || error.code === "ER_DUP_INDEX" || error.code === "ER_TABLE_EXISTS_ERROR")) continue;
        throw error;
      }
    }
  }

  async columns(table) {
    assertIdentifier(table);
    if (provider === "sqlite") {
      return (await this.prepare("PRAGMA table_info(" + table + ")").all()).map((row) => row.name);
    }
    if (provider === "mysql" || provider === "mariadb") {
      return (await this.query("SHOW COLUMNS FROM \x60" + table + "\x60")).rows.map((row) => row.Field);
    }
    return (await this.prepare("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=?").all(table))
      .map((row) => row.column_name);
  }

  async quickCheck() {
    if (provider === "sqlite") {
      const result = await this.prepare("PRAGMA quick_check").get();
      return String(Object.values(result || {})[0] || "unknown");
    }
    await this.prepare("SELECT 1 AS quick_check").get();
    return "ok";
  }

  async vacuum() {
    if (provider === "sqlite" || provider === "postgres") {
      await this.exec("VACUUM");
      return;
    }
    for (const table of [
      "users", "auth_sessions", "history", "favorites", "reactions", "watchlist",
      "watch_stats", "friendships", "suggestions", "party_invites", "activity_log",
      "totp_recovery", "dmca_suppressions", "catalog_cache", "parties",
      "party_members", "party_messages", "party_participants", "party_chat",
      "stream_sessions", "ip_blocks", "site_settings",
    ]) await this.exec("OPTIMIZE TABLE " + table);
  }

  async close() {
    if (this.connection) this.connection.close();
    if (this.pool) await this.pool.end();
    if (this.cacheClient) {
      try { await this.cacheClient.quit(); } catch (_) { this.cacheClient.disconnect(); }
      this.cache.setClient(null);
    }
  }
}

const db = new Database();
const BASE_SCHEMA = fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8");

async function ensureColumn(table, column, definition) {
  const columns = await db.columns(table);
  if (columns.includes(column)) return;
  await db.exec("ALTER TABLE " + assertIdentifier(table) + " ADD COLUMN " + assertIdentifier(column) + " " + definition);
}

async function ensureTotpRecoveryId() {
  const columns = await db.columns("totp_recovery");
  if (columns.includes("id")) return;
  if (provider === "sqlite") {
    await db.exec(
      "CREATE TABLE totp_recovery_new(" +
      "id INTEGER PRIMARY KEY AUTOINCREMENT," +
      "user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE," +
      "code_hash TEXT NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL);" +
      "INSERT INTO totp_recovery_new(user_id,code_hash,used_at,created_at) " +
      "SELECT user_id,code_hash,used_at,created_at FROM totp_recovery;" +
      "DROP TABLE totp_recovery;" +
      "ALTER TABLE totp_recovery_new RENAME TO totp_recovery;"
    );
  } else if (provider === "postgres") {
    await db.exec("ALTER TABLE totp_recovery ADD COLUMN id BIGSERIAL; ALTER TABLE totp_recovery ADD PRIMARY KEY (id)");
  } else {
    await db.exec("ALTER TABLE totp_recovery ADD COLUMN id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY FIRST");
  }
  await db.exec("CREATE INDEX IF NOT EXISTS idx_totp_recovery_user ON totp_recovery(user_id)");
}

async function migratePublicIds() {
  await ensureColumn("catalog_cache", "public_id", provider === "mysql" || provider === "mariadb" ? "VARCHAR(191)" : "TEXT");
  await db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_public_id ON catalog_cache(public_id) WHERE public_id IS NOT NULL");
  const missing = await db.prepare("SELECT key FROM catalog_cache WHERE public_id IS NULL OR public_id=''").all();
  const update = db.prepare("UPDATE catalog_cache SET public_id=? WHERE key=?");
  const exists = db.prepare("SELECT 1 FROM catalog_cache WHERE public_id=?");
  for (const row of missing) {
    let publicId = "";
    do { publicId = crypto.randomBytes(18).toString("base64url"); } while (await exists.get(publicId));
    await update.run(publicId, row.key);
  }

  const remap = async (table, ownerColumn, hasPoster) => {
    const owner = ownerColumn ? ownerColumn + "," : "";
    const poster = hasPoster ? ",poster" : "";
    const rows = await db.prepare("SELECT " + owner + (table === "parties" ? "code," : "") + "item_key" + poster + " FROM " + assertIdentifier(table) + " WHERE item_key LIKE '%:%'").all();
    for (const row of rows) {
      const catalogRow = await db.prepare("SELECT public_id FROM catalog_cache WHERE key=?").get(row.item_key);
      if (!catalogRow?.public_id) continue;
      const image = hasPoster && row.poster && String(row.poster).includes("/api/image?key=")
        ? "/api/image?id=" + encodeURIComponent(catalogRow.public_id)
        : row.poster;
      if (ownerColumn) {
        if (hasPoster) {
          await db.prepare("UPDATE " + table + " SET item_key=?, poster=? WHERE " + ownerColumn + "=? AND item_key=?")
            .run(catalogRow.public_id, image, row[ownerColumn], row.item_key);
        } else {
          await db.prepare("UPDATE " + table + " SET item_key=? WHERE " + ownerColumn + "=? AND item_key=?")
            .run(catalogRow.public_id, row[ownerColumn], row.item_key);
        }
      } else {
        if (hasPoster) {
          await db.prepare("UPDATE " + table + " SET item_key=?, poster=? WHERE code=? AND item_key=?")
            .run(catalogRow.public_id, image, row.code, row.item_key);
        } else {
          await db.prepare("UPDATE " + table + " SET item_key=? WHERE code=? AND item_key=?")
            .run(catalogRow.public_id, row.code, row.item_key);
        }
      }
    }
  };
  await remap("history", "user_id", true);
  await remap("favorites", "user_id", true);
  await remap("parties", null, true);
  await db.exec("UPDATE history SET magnet=NULL WHERE magnet IS NOT NULL");
  await db.exec("UPDATE favorites SET magnet=NULL WHERE magnet IS NOT NULL");
}

async function initialize() {
  await db.connect();
  const schema = provider === "mysql" || provider === "mariadb"
    ? mysqlSchema(BASE_SCHEMA)
    : provider === "postgres" ? postgresSchema(BASE_SCHEMA) : splitStatements(BASE_SCHEMA);
  for (const statement of schema) await db.exec(statement);

  await ensureTotpRecoveryId();
  await ensureColumn("users", "totp_secret", provider === "mysql" || provider === "mariadb" ? "LONGTEXT" : "TEXT");
  await ensureColumn("users", "totp_enabled", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "is_admin", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "banned_until", "INTEGER");
  await ensureColumn("users", "ban_reason", provider === "mysql" || provider === "mariadb" ? "LONGTEXT" : "TEXT");

  await db.exec(
    "CREATE TABLE IF NOT EXISTS ip_blocks(" +
    "value TEXT PRIMARY KEY, reason TEXT, created_by INTEGER, created_at INTEGER NOT NULL, expires_at INTEGER);" +
    "CREATE TABLE IF NOT EXISTS site_settings(key TEXT PRIMARY KEY, value TEXT);"
  );
  await db.prepare("UPDATE users SET is_admin=1 WHERE lower(username)='thempguy'").run();

  await ensureColumn("stream_sessions", "position", "REAL NOT NULL DEFAULT 0");
  await ensureColumn("stream_sessions", "duration", "REAL NOT NULL DEFAULT 0");
  await ensureColumn("stream_sessions", "item_key", provider === "mysql" || provider === "mariadb" ? "VARCHAR(191)" : "TEXT");

  await ensureColumn("parties", "host_pid", provider === "mysql" || provider === "mariadb" ? "VARCHAR(191)" : "TEXT");
  await ensureColumn("parties", "host_seen", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("parties", "state_version", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("parties", "status", provider === "mysql" || provider === "mariadb" ? "VARCHAR(64) NOT NULL DEFAULT 'active'" : "TEXT NOT NULL DEFAULT 'active'");
  await ensureColumn("parties", "source_id", provider === "mysql" || provider === "mariadb" ? "VARCHAR(191)" : "TEXT");
  await ensureColumn("parties", "custom_id", provider === "mysql" || provider === "mariadb" ? "VARCHAR(191)" : "TEXT");

  await db.exec(
    "INSERT OR IGNORE INTO watch_stats(user_id,total_seconds,updated_at) " +
    "SELECT h.user_id, CAST(COALESCE(SUM(h.progress),0) AS INTEGER), " + Date.now() +
    " FROM history h WHERE NOT EXISTS (SELECT 1 FROM watch_stats w WHERE w.user_id=h.user_id) GROUP BY h.user_id"
  );

  await migratePublicIds();

  if (provider === "postgres") {
    await db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users(LOWER(username)); CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email))");
  }
}

const ready = initialize().catch(async (error) => {
  try { await db.close(); } catch (_) {}
  throw error;
});

export { db, DB_PATH, ready, provider };
