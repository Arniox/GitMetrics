// Stable, domain-separated identifiers for deduplication without storing real IDs.
async function fingerprint(secret: string, domain: string, id: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode('gitmetrics-counts:' + domain + ':' + id),
  );
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

export async function recordDashboard(
  database: D1Database,
  secret: string,
  repositoryId: number,
  messageId: string,
) {
  if (!Number.isSafeInteger(repositoryId) || repositoryId <= 0 || !/^\d{15,22}$/.test(messageId)) {
    throw Error('Invalid installation identifiers');
  }
  const repository = await fingerprint(secret, 'repository', String(repositoryId));
  const dashboard = await fingerprint(secret, 'message', messageId);
  await database
    .prepare(
      'INSERT OR IGNORE INTO dashboard_installations(dashboard_hash,repository_hash) VALUES (?,?)',
    )
    .bind(dashboard, repository)
    .run();
}

export async function installationTotals(database: D1Database) {
  const totals = await database
    .prepare(
      'SELECT COUNT(*) AS dashboards, COUNT(DISTINCT repository_hash) AS repositories FROM dashboard_installations',
    )
    .first<{ dashboards: number; repositories: number }>();
  if (!totals) throw Error('Installation statistics unavailable');
  return totals;
}
