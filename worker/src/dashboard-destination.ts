export async function savedChannel(db: D1Database, repo: number, message: string) {
  const row = await db
    .prepare('SELECT channel_id FROM dashboard_destinations WHERE repository_id=? AND message_id=?')
    .bind(repo, message)
    .first<{ channel_id: string }>();
  return row?.channel_id;
}

export async function rememberChannel(
  db: D1Database,
  repo: number,
  message: string,
  channel: string,
) {
  await db
    .prepare(
      'INSERT OR IGNORE INTO dashboard_destinations(repository_id,message_id,channel_id) VALUES (?,?,?)',
    )
    .bind(repo, message, channel)
    .run();
}

export function channelFromMessageLink(link: unknown, message: string) {
  if (typeof link !== 'string' || link.length > 256) return undefined;
  const parts = /^https:\/\/discord\.com\/channels\/\d{15,22}\/(\d{15,22})\/(\d{15,22})$/.exec(
    link.trim(),
  );
  return parts?.[2] === message ? parts[1] : undefined;
}
