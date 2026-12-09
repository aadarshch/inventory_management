import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, '..');

const configured = process.env.DATABASE_FILE;
const dbFile =
  configured === ':memory:'
    ? ':memory:'
    : resolve(projectRoot, configured ?? 'data/inventory.db');

if (dbFile !== ':memory:') {
  mkdirSync(dirname(dbFile), { recursive: true });
}

export const db = new DatabaseSync(dbFile);

// WAL keeps readers from blocking the writer; foreign_keys is off by default
// in SQLite and MUST be enabled per connection.
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(readFileSync(resolve(here, 'schema.sql'), 'utf8'));

// Lightweight migration for databases created before sale_price existed.
const productColumns = db
  .prepare('PRAGMA table_info(products)')
  .all()
  .map((column) => column.name);

if (!productColumns.includes('sale_price')) {
  db.exec('ALTER TABLE products ADD COLUMN sale_price REAL NOT NULL DEFAULT 0');
}

/**
 * Runs `work` inside a single SQLite write transaction.
 *
 * BEGIN IMMEDIATE takes the write lock up front, so two concurrent stock-outs
 * cannot both read the same quantity and then both "succeed". If this API is
 * ever moved to Postgres/MySQL, replace this with SELECT ... FOR UPDATE on the
 * product row (or a conditional UPDATE, which is what issueStock uses anyway).
 */
export function transaction(work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
