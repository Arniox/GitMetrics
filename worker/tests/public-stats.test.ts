import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { recordDashboard, installationTotals } from '../src/public-stats.ts';

test('real SQLite migration and counts deduplicate messages and repositories without storing raw IDs', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(
    readFileSync(
      new URL('../migrations/0002_dashboard_installations.sql', import.meta.url),
      'utf8',
    ),
  );
  // Adapt the subset of D1's prepared statement interface used by these functions.
  const db = {
    prepare(query: string) {
      const q = sqlite.prepare(query);
      return {
        bind(...parameters: string[]) {
          return { run: async () => q.run(...parameters) };
        },
        first: async () => q.get(),
      };
    },
  } as unknown as D1Database;
  const key = 'a'.repeat(64);
  assert.deepEqual({ ...(await installationTotals(db)) }, { dashboards: 0, repositories: 0 });
  await recordDashboard(db, key, 123, '123456789012345678');
  await recordDashboard(db, key, 123, '123456789012345678');
  await recordDashboard(db, key, 123, '223456789012345678');
  await recordDashboard(db, key, 456, '323456789012345678');
  assert.deepEqual({ ...(await installationTotals(db)) }, { dashboards: 3, repositories: 2 });
  const rows = sqlite.prepare('SELECT * FROM dashboard_installations').all();
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.match(String(row.dashboard_hash), /^[a-f0-9]{64}$/);
    assert.match(String(row.repository_hash), /^[a-f0-9]{64}$/);
    assert.notEqual(row.dashboard_hash, row.repository_hash);
  }
  assert.equal(new Set(rows.map((row) => row.repository_hash)).size, 2);
  await assert.rejects(recordDashboard(db, key, -1, '123456789012345678'));
  await assert.rejects(recordDashboard(db, key, 123, 'malformed'));
});
