import Database from "better-sqlite3";
import { ensureRuntimeDirs, config } from "./config";
import { getDurableStorage, type DurableStorage, type SqlValue } from "./durable-runtime";

interface AppDatabase {
  prepare(query: string): {
    run(...bindings: SqlValue[]): { changes: number };
    get(...bindings: SqlValue[]): unknown;
    all(...bindings: SqlValue[]): unknown[];
  };
  transaction<T>(callback: () => T): () => T;
  exec(query: string): unknown;
  close(): void;
}

type GlobalWithDb = typeof globalThis & { __melodayDb?: AppDatabase };

const migrations: Array<{ version: number; sql: string }> = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        display_name TEXT NOT NULL,
        agent_name TEXT NOT NULL DEFAULT 'Melody',
        avatar_asset_id TEXT,
        password_hash TEXT NOT NULL,
        diary_limit INTEGER NOT NULL DEFAULT 30 CHECK (diary_limit >= 0),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_token ON auth_sessions(token_hash);

      CREATE TABLE IF NOT EXISTS active_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('active', 'generating', 'completed', 'abandoned', 'expired')),
        state_json TEXT NOT NULL,
        stable_text TEXT NOT NULL DEFAULT '',
        recent_text TEXT NOT NULL DEFAULT '',
        user_turn_count INTEGER NOT NULL DEFAULT 0,
        turns_since_organization INTEGER NOT NULL DEFAULT 0,
        weather_json TEXT,
        created_at TEXT NOT NULL,
        last_activity_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_active_sessions_user ON active_sessions(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_active_sessions_expiry ON active_sessions(expires_at);

      CREATE TABLE IF NOT EXISTS session_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES active_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'agent')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_session_messages_session ON session_messages(session_id, created_at);

      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('audio', 'cover', 'avatar')),
        storage_path TEXT NOT NULL UNIQUE,
        mime_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_media_assets_owner ON media_assets(owner_user_id);

      CREATE TABLE IF NOT EXISTS generation_jobs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES active_sessions(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        parent_generation_id TEXT REFERENCES generation_jobs(id),
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
        stage TEXT NOT NULL CHECK (stage IN ('finalizing', 'music', 'cover', 'complete')),
        feedback TEXT,
        title TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        music_direction_json TEXT NOT NULL,
        audio_asset_id TEXT REFERENCES media_assets(id),
        cover_asset_id TEXT REFERENCES media_assets(id),
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_generation_jobs_user ON generation_jobs(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_generation_jobs_status ON generation_jobs(status, updated_at);

      CREATE TABLE IF NOT EXISTS diary_entries (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        generation_id TEXT NOT NULL UNIQUE REFERENCES generation_jobs(id),
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        body TEXT NOT NULL,
        music_direction_json TEXT NOT NULL,
        audio_asset_id TEXT REFERENCES media_assets(id),
        cover_asset_id TEXT REFERENCES media_assets(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_diary_entries_user ON diary_entries(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS community_posts (
        entry_id TEXT PRIMARY KEY REFERENCES diary_entries(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        published_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_community_posts_published ON community_posts(published_at DESC);

      CREATE TABLE IF NOT EXISTS capacity_grants (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        amount INTEGER NOT NULL CHECK (amount > 0),
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    sql: `
      ALTER TABLE active_sessions DROP COLUMN weather_json;
    `,
  },
  {
    version: 3,
    sql: `
      UPDATE users SET agent_name = username WHERE agent_name = 'Melody';
    `,
  },
  {
    version: 4,
    sql: `
      UPDATE users SET diary_limit = 30 WHERE diary_limit = 31;
    `,
  },
  {
    version: 5,
    sql: `
      CREATE TABLE IF NOT EXISTS diary_checkins (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        checkin_date TEXT NOT NULL,
        entry_id TEXT NOT NULL UNIQUE REFERENCES diary_entries(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, checkin_date)
      );
      CREATE INDEX IF NOT EXISTS idx_diary_checkins_user_date ON diary_checkins(user_id, checkin_date DESC);
    `,
  },
  {
    version: 6,
    sql: `
      ALTER TABLE active_sessions ADD COLUMN photo_asset_id TEXT REFERENCES media_assets(id);
      ALTER TABLE diary_entries ADD COLUMN photo_asset_id TEXT REFERENCES media_assets(id);
      CREATE TABLE diary_revisions (
        id TEXT PRIMARY KEY,
        entry_id TEXT NOT NULL REFERENCES diary_entries(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        body TEXT NOT NULL,
        music_direction_json TEXT NOT NULL,
        audio_asset_id TEXT REFERENCES media_assets(id),
        cover_asset_id TEXT REFERENCES media_assets(id),
        photo_asset_id TEXT REFERENCES media_assets(id),
        reason TEXT NOT NULL CHECK (reason IN ('edit', 'music', 'cover', 'restore')),
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_diary_revisions_entry ON diary_revisions(entry_id, created_at DESC);
      CREATE TABLE diary_regeneration_jobs (
        id TEXT PRIMARY KEY,
        entry_id TEXT NOT NULL REFERENCES diary_entries(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('music', 'cover')),
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
        feedback TEXT NOT NULL DEFAULT '',
        asset_id TEXT REFERENCES media_assets(id),
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_diary_regeneration_entry ON diary_regeneration_jobs(entry_id, created_at DESC);
    `,
  },
  {
    version: 7,
    sql: `
      CREATE TABLE diary_checkins_retained (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        checkin_date TEXT NOT NULL,
        entry_id TEXT UNIQUE REFERENCES diary_entries(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, checkin_date)
      );
      INSERT INTO diary_checkins_retained SELECT * FROM diary_checkins;
      DROP TABLE diary_checkins;
      ALTER TABLE diary_checkins_retained RENAME TO diary_checkins;
      CREATE INDEX idx_diary_checkins_user_date ON diary_checkins(user_id, checkin_date DESC);
    `,
  },
  {
    version: 8,
    sql: `
      ALTER TABLE generation_jobs ADD COLUMN cancelled_at TEXT;
      ALTER TABLE generation_jobs ADD COLUMN stage_attempts INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE diary_regeneration_jobs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE diary_regeneration_jobs ADD COLUMN source_updated_at TEXT;
      ALTER TABLE session_messages ADD COLUMN client_id TEXT;
      ALTER TABLE session_messages ADD COLUMN requested_job_id TEXT;
      ALTER TABLE session_messages ADD COLUMN generation_error TEXT;
      CREATE UNIQUE INDEX idx_session_message_client ON session_messages(session_id, client_id) WHERE client_id IS NOT NULL;
      CREATE INDEX idx_generation_session_time ON generation_jobs(session_id, created_at DESC);
    `,
  },
  {
    version: 9,
    sql: `
      ALTER TABLE users ADD COLUMN recovery_code_hash TEXT;
      ALTER TABLE users ADD COLUMN recovery_expires_at TEXT;
    `,
  },
  {
    version: 10,
    sql: `
      ALTER TABLE generation_jobs ADD COLUMN title_options_json TEXT;
      ALTER TABLE active_sessions ADD COLUMN body_revision INTEGER NOT NULL DEFAULT 0;
    `,
  },
];

function openNodeDatabase(): AppDatabase {
  ensureRuntimeDirs();
  const database = new Database(config.databasePath);
  database.pragma("foreign_keys = ON");
  database.pragma("journal_mode = WAL");
  database.pragma("busy_timeout = 5000");
  const appDb: AppDatabase = {
    prepare: (query) => database.prepare<SqlValue[]>(query),
    transaction: (callback) => database.transaction(callback),
    exec: (query) => database.exec(query),
    close: () => database.close(),
  };
  applyMigrations(appDb);
  return appDb;
}

function applyMigrations(database: AppDatabase) {
  database.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");

  const applied = new Set(
    database.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((row) => Number((row as { version: number }).version)),
  );

  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    const apply = database.transaction(() => {
      database.exec(migration.sql);
      database.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(migration.version, new Date().toISOString());
    });
    apply();
  }
}

// SQL API calls and transactionSync run synchronously, as the repositories expect.
function openDurableDatabase(storage: DurableStorage): AppDatabase {
  const { sql } = storage;
  const db: AppDatabase = {
    exec: (query) => Array.from(sql.exec(query)),
    prepare(query) {
      return {
        all: (...bindings) => Array.from(sql.exec(query, ...bindings)),
        get: (...bindings) => sql.exec(query, ...bindings)[Symbol.iterator]().next().value,
        run(...bindings) {
          Array.from(sql.exec(query, ...bindings));
          // rowsWritten includes index writes. changes() counts affected table rows.
          const result = sql.exec("SELECT changes() AS n")[Symbol.iterator]().next().value;
          return { changes: Number(result!.n) };
        },
      };
    },
    transaction: (callback) => () => storage.transactionSync(callback),
    close() {},
  };
  applyMigrations(db);
  db.exec(`CREATE TABLE IF NOT EXISTS media_chunks (
    asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    PRIMARY KEY (asset_id, ordinal)
  )`);
  return db;
}

const durableDatabases = new WeakMap<DurableStorage, AppDatabase>();

export function getDb(): AppDatabase {
  const storage = getDurableStorage();
  if (storage) {
    let database = durableDatabases.get(storage);
    if (!database) {
      database = openDurableDatabase(storage);
      durableDatabases.set(storage, database);
    }
    return database;
  }

  const globalDb = globalThis as GlobalWithDb;
  if (!globalDb.__melodayDb) globalDb.__melodayDb = openNodeDatabase();
  return globalDb.__melodayDb;
}

export function closeDb(): void {
  const globalDb = globalThis as GlobalWithDb;
  globalDb.__melodayDb?.close();
  delete globalDb.__melodayDb;
}
