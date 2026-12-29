import { compare, recent, type Commit, type Config } from './core.js';
import { metrics } from './render.js';
export function webhookUrl(value: string) {
  const u = new URL(value);
  if (
    u.protocol !== 'https:' ||
    u.hostname !== 'discord.com' ||
    u.port ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !/^\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(u.pathname)
  )
    throw Error('Invalid Discord webhook URL');
  return u;
}
const safe = (v: string) => v.replace(/[\\`*_{}\[\]()#+\-.!|~<>]/g, '\\$&').replace(/[\r\n]/g, ' ');
export function embed(title: string, commits: Commit[], config: Config, now: number) {
  const sections = config.sections ?? ['stats', 'comparison', 'heatmap', 'chart', 'recent'];
  const keys = config.metrics ?? ['commits', 'added', 'deleted', 'net'];
  const recentLines: string[] = [];
  for (const c of recent(commits)) {
    const line = `[${c.sha.slice(0, 7)}](https://github.com/${c.repo}/commit/${c.sha}) ${safe(config.showCommitMessages ? c.subject.slice(0, 70) : c.repo)}`;
    if ([...recentLines, line].join('\n').length > 1000) break;
    recentLines.push(line);
  }

  return {
    title: title.slice(0, 256),
    color: 0x52d6a0,
    timestamp: new Date(now).toISOString(),
    image: { url: 'attachment://dashboard.png' },
    fields: [
      ...(sections.includes('stats')
        ? compare(commits, now, config.periods).map((p) => ({
            name: p.days === 1 ? 'Last 24 hours' : `Last ${p.days} days`,
            value:
              keys
                .map(
                  (k) =>
                    `**${metrics[k]}:** ${p.current[k].toLocaleString('en-US')}${sections.includes('comparison') ? ` (Δ ${p.current[k] - p.previous[k]})` : ''}`,
                )
                .join('\n') || '—',
            inline: true,
          }))
        : []),
      ...(sections.includes('recent')
        ? [
            {
              name: 'Recent commits',
              value: recentLines.join('\n') || 'No recent commits',
            },
          ]
        : []),
    ],
  };
}
export async function publish(
  url: string,
  id: string,
  title: string,
  commits: Commit[],
  config: Config,
  now: number,
  png: Buffer,
  fetcher: typeof fetch = fetch,
) {
  const u = webhookUrl(url);
  if (!/^\d{15,22}$/.test(id)) throw Error('A valid permanent Discord message ID is required');
  u.pathname += '/messages/' + id;
  const form = new FormData();
  form.set(
    'payload_json',
    JSON.stringify({
      content: '',
      allowed_mentions: { parse: [] },
      attachments: [{ id: 0, filename: 'dashboard.png' }],
      embeds: config.discordDisplay === 'image' ? [] : [embed(title, commits, config, now)],
    }),
  );
  form.set('files[0]', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'dashboard.png');
  for (let attempt = 0; attempt < 4; attempt++) {
    let r: Response;
    try {
      r = await fetcher(u, {
        method: 'PATCH',
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw Error('Discord delivery failed (network error)');
    }
    if (r.ok) return;
    if (r.status === 404) {
      let code: number | undefined;
      try {
        code = ((await r.json()) as { code?: number }).code;
      } catch {
        /* provider did not return JSON */
      }
      if (code === 10008)
        throw Error(
          'Discord dashboard message was deleted. Open the GitMetrics setup page, select this dashboard, then choose Change channel or replace deleted message to create a replacement.',
        );
      throw Error(
        'Discord webhook or message was not found. Open the GitMetrics setup page and choose Change channel or replace deleted message to reconnect Discord.',
      );
    }
    if (r.status !== 429 && r.status < 500)
      throw Error(`Discord update failed (HTTP ${r.status}); check webhook and message ID`);
    if (attempt === 3) throw Error('Discord retry limit reached');
    const delay = Math.min(
      30000,
      Math.max(1000, Number(r.headers.get('retry-after') ?? 2 ** attempt) * 1000 || 1000),
    );
    await new Promise((r) => setTimeout(r, delay));
  }
}
