import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Type definitions for persisted diet metrics
export interface DietRecord {
  id: string;           // session_id + timestamp composite key
  session_id: string;
  original_tokens: number;
  compressed_tokens: number;
  tokens_saved: number;
  ratio: number;        // tokens_saved / original_tokens
  created_at: string;   // ISO timestamp
}

interface SqliteStatement {
  run: (...args: unknown[]) => unknown;
  all: (...args: unknown[]) => unknown[];
  get: (...args: unknown[]) => unknown;
}

interface SqliteDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
  close: () => void;
}

type SqliteConstructor = new (dbPath: string) => SqliteDatabase;

const require = createRequire(import.meta.url);
let cachedSqliteCtor: SqliteConstructor | null | undefined;

function loadBetterSqlite3(): SqliteConstructor | null {
  if (cachedSqliteCtor !== undefined) return cachedSqliteCtor;
  try {
    const mod = require('better-sqlite3') as SqliteConstructor;
    // Probe once with :memory: so missing native addon falls back cleanly
    const probe = new mod(':memory:');
    probe.close();
    cachedSqliteCtor = mod;
    return mod;
  } catch (err) {
    console.warn(
      '[DietStore] better-sqlite3 native binding unavailable; using in-memory store:',
      err instanceof Error ? err.message : String(err)
    );
    cachedSqliteCtor = null;
    return null;
  }
}

// Database schema and helper functions
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS diet_history (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    original_tokens INTEGER NOT NULL,
    compressed_tokens INTEGER NOT NULL,
    tokens_saved INTEGER NOT NULL,
    ratio REAL NOT NULL,
    created_at TEXT NOT NULL
  );
`;

const INSERT_SQL =
  'INSERT OR REPLACE INTO diet_history (id, session_id, original_tokens, compressed_tokens, tokens_saved, ratio, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)';

const SELECT_BY_SESSION_SQL =
  'SELECT * FROM diet_history WHERE session_id = ? ORDER BY created_at DESC LIMIT 20';

const SELECT_RECENT_SQL = 'SELECT * FROM diet_history ORDER BY created_at DESC LIMIT 50';

const COUNT_ALL_SQL = 'SELECT COUNT(*) as cnt FROM diet_history';

export class DietStore {
  private db: SqliteDatabase | null = null;
  private memory: Map<string, DietRecord> = new Map();

  constructor(dbPath: string = ':memory:') {
    const Database = loadBetterSqlite3();
    if (Database) {
      this.db = new Database(dbPath);
      this.db.exec(SCHEMA);
    }
  }

  /** Persist a diet record for a session */
  saveRecord(record: Omit<DietRecord, 'id'>): string {
    const id = `${record.session_id}-${record.created_at}`;
    if (this.db) {
      const stmt = this.db.prepare(INSERT_SQL);
      stmt.run(
        id,
        record.session_id,
        record.original_tokens,
        record.compressed_tokens,
        record.tokens_saved,
        record.ratio,
        record.created_at
      );
      return id;
    }
    this.memory.set(id, { id, ...record });
    return id;
  }

  /** Retrieve recent diet records for a session (last 20) */
  getSessionRecords(sessionId: string): DietRecord[] {
    if (this.db) {
      const stmt = this.db.prepare(SELECT_BY_SESSION_SQL);
      return stmt.all(sessionId) as DietRecord[];
    }
    return Array.from(this.memory.values())
      .filter((r) => r.session_id === sessionId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 20);
  }

  /** Retrieve the 50 most recent diet records ever */
  getRecentRecords(): DietRecord[] {
    if (this.db) {
      const stmt = this.db.prepare(SELECT_RECENT_SQL);
      return stmt.all() as DietRecord[];
    }
    return Array.from(this.memory.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 50);
  }

  /** Get total records count */
  getTotalCount(): { count: number } {
    if (this.db) {
      const stmt = this.db.prepare(COUNT_ALL_SQL);
      return stmt.get() as { count: number };
    }
    return { count: this.memory.size };
  }

  /** Close the database connection */
  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.memory.clear();
  }
}

// Factory for persistent SQLite store (data/diet.sqlite) with :memory: fallback
export function createPersistentDietStore(
  dbPath: string = path.resolve(process.cwd(), 'data', 'diet.sqlite')
): DietStore {
  try {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    return new DietStore(dbPath);
  } catch (err) {
    console.warn('[DietStore] Persistent SQLite unavailable, falling back to in-memory:', err);
    return new DietStore(':memory:');
  }
}

// Default in-memory store for fallback when SQLite is unavailable
const defaultStore = new DietStore(':memory:');
export default defaultStore;
