// Applies the SQL files in db/migrations in order, once each.
//
// Runs before the API starts listening (see server.js), and can be run by
// hand:  node node-server/migrate.js
//
// Each file runs in its own transaction and is recorded in schema_migrations,
// so a failed migration leaves the database as it was. Files ending in
// `_down.sql` are rollback scripts and are never applied automatically.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, '..', 'db', 'migrations');

// Arbitrary constant: serialises concurrent runners on the same database.
const ADVISORY_LOCK_ID = 7262001;

export function listMigrations() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f) && !f.endsWith('_down.sql'))
    .sort()
    .map((file) => ({ version: file.slice(0, 3), file }));
}

function describeTarget(pool) {
  const { host, port, database } = pool.options ?? {};
  if (pool.options?.connectionString) {
    try {
      const u = new URL(pool.options.connectionString);
      return `${u.hostname}:${u.port || 5432}${u.pathname}`;
    } catch { /* fall through */ }
  }
  return `${host ?? 'localhost'}:${port ?? 5432}/${database ?? ''}`;
}

export async function runMigrations(pool, { log = console.log } = {}) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        "version"   TEXT PRIMARY KEY,
        "file"      TEXT NOT NULL,
        "appliedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await client.query('SELECT "version" FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.version));
    const pending = listMigrations().filter((m) => !applied.has(m.version));

    if (pending.length === 0) {
      log(`Database ${describeTarget(pool)}: schema is up to date.`);
      return [];
    }

    log(`Database ${describeTarget(pool)}: applying ${pending.length} migration(s).`);
    for (const { version, file } of pending) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations ("version", "file") VALUES ($1, $2)',
          [version, file],
        );
        await client.query('COMMIT');
        log(`  applied ${file}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed and was rolled back: ${error.message}`);
      }
    }
    return pending.map((m) => m.version);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_ID]).catch(() => {});
    client.release();
  }
}

// CLI entry point.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { pool } = await import('./db.js');
  try {
    await runMigrations(pool);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
