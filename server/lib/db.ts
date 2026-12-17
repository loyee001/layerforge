import { mkdirSync, openSync, closeSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";

const schema = `
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT NOT NULL PRIMARY KEY,
    mode TEXT NOT NULL CHECK(mode IN ('web', 'dev', 'wechat', 'owner')),
    identity_hash TEXT NOT NULL UNIQUE
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT NOT NULL PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS failed_logins (attempted_at INTEGER NOT NULL);

  CREATE TABLE IF NOT EXISTS accounts (
    user_id TEXT PRIMARY KEY REFERENCES users(id),
    username TEXT NOT NULL,
    name_key TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    recovery_hash TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS account_access (
    user_id TEXT PRIMARY KEY REFERENCES accounts(user_id),
    role TEXT NOT NULL CHECK(role IN ('admin','child')),
    parent_id TEXT REFERENCES accounts(user_id),
    disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1)),
    CHECK((role='admin' AND parent_id IS NULL) OR (role='child' AND parent_id IS NOT NULL))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_administrator ON account_access(role) WHERE role='admin';
  CREATE INDEX IF NOT EXISTS account_children ON account_access(parent_id);
  CREATE TABLE IF NOT EXISTS account_attempts (
    bucket TEXT NOT NULL,
    attempted_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS attempts_bucket ON account_attempts(bucket,attempted_at);
  CREATE INDEX IF NOT EXISTS attempts_expiry ON account_attempts(attempted_at);
  CREATE TABLE IF NOT EXISTS browser_imports (
    visitor_id TEXT PRIMARY KEY REFERENCES users(id),
    account_id TEXT NOT NULL REFERENCES accounts(user_id),
    imported_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS imports_owner ON browser_imports(account_id);
  CREATE TABLE IF NOT EXISTS account_links (
    app_user_id TEXT PRIMARY KEY REFERENCES users(id),
    account_id TEXT UNIQUE NOT NULL REFERENCES accounts(user_id),
    linked_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS link_requests (
    app_user_id TEXT PRIMARY KEY REFERENCES users(id),
    nonce TEXT NOT NULL UNIQUE,
    code_hash TEXT UNIQUE,
    account_id TEXT UNIQUE REFERENCES accounts(user_id),
    expires INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS wechat_payers (
    user_id TEXT NOT NULL PRIMARY KEY REFERENCES users(id),
    openid_sealed TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS print_requests (
    id TEXT NOT NULL PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    speed INTEGER NOT NULL CHECK(speed IN (66, 100, 124, 166)),
    created_at TEXT NOT NULL,
    rules_version TEXT NOT NULL,
    quality_confirmed INTEGER NOT NULL CHECK(speed <= 100 OR quality_confirmed = 1)
  );
  CREATE INDEX IF NOT EXISTS requests_inbox ON print_requests(created_at, id);
  CREATE INDEX IF NOT EXISTS requests_user ON print_requests(user_id, created_at, id);
  CREATE TABLE IF NOT EXISTS native_submissions (
    request_id TEXT PRIMARY KEY REFERENCES print_requests(id)
  );
  CREATE TABLE IF NOT EXISTS daily_checkins (
    user_id TEXT NOT NULL REFERENCES users(id),
    day TEXT NOT NULL,
    points INTEGER NOT NULL CHECK(points BETWEEN 4 AND 15),
    created_at INTEGER NOT NULL,
    PRIMARY KEY(user_id,day)
  );
  CREATE TABLE IF NOT EXISTS growth_spending (
    request_id TEXT NOT NULL REFERENCES print_requests(id),
    user_id TEXT NOT NULL REFERENCES users(id),
    points INTEGER NOT NULL CHECK(points BETWEEN 1 AND 5),
    created_at INTEGER NOT NULL,
    PRIMARY KEY(request_id,user_id)
  );
  CREATE INDEX IF NOT EXISTS spending_user ON growth_spending(user_id, created_at);

  CREATE TABLE IF NOT EXISTS review_events (
    request_id TEXT NOT NULL REFERENCES print_requests(id),
    revision INTEGER NOT NULL CHECK(revision > 0),
    action_id TEXT NOT NULL UNIQUE,
    actor_id TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL CHECK(status IN ('approved', 'rejected', 'appealed')),
    note TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY(request_id, revision)
  );

  CREATE TABLE IF NOT EXISTS payment_orders (
    request_id TEXT NOT NULL PRIMARY KEY REFERENCES print_requests(id),
    order_id TEXT NOT NULL UNIQUE,
    amount_fen INTEGER NOT NULL CHECK(amount_fen BETWEEN 1 AND 99999999),
    mode TEXT NOT NULL CHECK(mode IN ('demo', 'wechat')),
    status TEXT NOT NULL CHECK(status IN ('unpaid', 'paid', 'closed', 'refunded', 'partial_refund')),
    provider_key TEXT,
    provider_order_id TEXT UNIQUE,
    transaction_id TEXT UNIQUE,
    refunded_fen INTEGER NOT NULL DEFAULT 0 CHECK(refunded_fen BETWEEN 0 AND amount_fen),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS payment_events (
    event_id TEXT NOT NULL PRIMARY KEY,
    request_id TEXT NOT NULL REFERENCES payment_orders(request_id),
    body_hash TEXT NOT NULL,
    received_at TEXT NOT NULL
  );
`;

let connection: DatabaseSync | undefined;
const isolated = new AsyncLocalStorage<DatabaseSync>();

// A local phone trial never points at an installation's account database.
// AsyncLocalStorage also keeps concurrent ordinary requests out of the trial.
export function inIsolatedDatabase<T>(database: DatabaseSync, run: () => T) {
  return isolated.run(database,run);
}

export function db() {
  const scoped = isolated.getStore();
  if (scoped) return scoped;
  if (connection) return connection;
  // The SQLite file is runtime data and must never be traced into a Next build.
  const path = resolve(/* turbopackIgnore: true */ process.env.DAYIN_DB_PATH?.trim() || "data/print.sqlite");
  return connection = openDatabase(path);
}

export function openDatabase(path:string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // SQLite uses the database file's permissions for its WAL and shared-memory files.
  closeSync(openSync(/* turbopackIgnore: true */ path, "a", 0o600));
  const database = new DatabaseSync(path);
  try {
    database.exec(schema);
    // Keep pre-catalog orders untouched, including unknown filament types.
    database.exec("BEGIN IMMEDIATE");
    if(!database.prepare("SELECT 1 FROM pragma_table_info('print_requests') WHERE name='material'").get()) {
      database.exec("ALTER TABLE print_requests ADD COLUMN material TEXT CHECK(material IS NULL OR material='PLA')");
    }
    database.exec("COMMIT");
  } catch (err) {
    database.close();
    throw err;
  }
  return database;
}

// All operations inside a transaction are synchronous. Never hold a write
// lock across a network request or an await.
export function transaction<T>(mode: "read" | "write", run: (sql: DatabaseSync) => T): T {
  const sql = db();
  sql.exec(mode === "write" ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const value = run(sql);
    sql.exec("COMMIT");
    return value;
  } catch (error) {
    sql.exec("ROLLBACK");
    throw error;
  }
}
