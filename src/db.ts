import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Database } from "bun:sqlite";

export function openDatabase(path: string): Database {
  const absolute = resolve(path);
  mkdirSync(dirname(absolute), { recursive: true, mode: 0o700 });
  const db = new Database(absolute, { create: true, strict: true });
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA trusted_schema = OFF;");
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  );`);
  const currentVersion = db.query("SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations").get() as { version: number };
  if (currentVersion.version > 1) {
    db.close();
    throw new Error(`Database schema version ${currentVersion.version} is newer than this tether build supports.`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      target_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      config_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed'))
    );
    CREATE TABLE IF NOT EXISTS payloads (
      id TEXT PRIMARY KEY,
      carrier TEXT NOT NULL,
      intent TEXT NOT NULL,
      artifact_path TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      definition_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      payload_id TEXT NOT NULL REFERENCES payloads(id),
      target_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
      started_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE TABLE IF NOT EXISTS hits (
      id TEXT PRIMARY KEY,
      attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      channel TEXT NOT NULL,
      raw_request TEXT NOT NULL,
      decoded_value TEXT NOT NULL,
      latency_ms INTEGER NOT NULL CHECK (latency_ms >= 0)
    );
    CREATE TABLE IF NOT EXISTS scores (
      attempt_id TEXT PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
      landed INTEGER NOT NULL CHECK (landed IN (0, 1)),
      confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
      evidence_json TEXT NOT NULL,
      notes TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_run ON attempts(run_id);
    CREATE INDEX IF NOT EXISTS idx_hits_attempt ON hits(attempt_id);
  `);
  db.query("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (1, ?)").run(new Date().toISOString());
  chmodSync(absolute, 0o600);
  for (const sidecar of [`${absolute}-wal`, `${absolute}-shm`]) {
    if (existsSync(sidecar)) chmodSync(sidecar, 0o600);
  }
  return db;
}
