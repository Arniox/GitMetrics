import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { collect, validate, type Config } from './core.js';
import { render } from './render.js';
import { publish, webhookUrl } from './discord.js';
async function main() {
  const c = validate(
    JSON.parse(
      process.env.GM_CONFIG_B64
        ? Buffer.from(process.env.GM_CONFIG_B64, 'base64').toString('utf8')
        : process.env.GM_CONFIG || '{}',
    ) as Config,
  );
  const repos = c.repositories ?? [{ name: process.env.GITHUB_REPOSITORY ?? '' }];
  validate({ ...c, repositories: repos });
  const url = process.env.GM_WEBHOOK ?? '',
    ids = JSON.parse(process.env.GM_MESSAGE_IDS || '{}') as Record<string, string>;
  if (!url && !process.env.GM_OUTPUT) throw Error('Set the webhook secret or an output path');
  if (url) webhookUrl(url);
  const groups = c.mode === 'separate' ? repos.map((r) => r.name) : ['combined'];
  if (url)
    for (const group of groups)
      if (!/^\d{15,22}$/.test(ids[group] ?? '')) throw Error('Missing message ID for ' + group);
  if (url && new Set(groups.map((group) => ids[group])).size !== groups.length)
    throw Error('Give each dashboard its own Discord message ID');
  const temp = mkdtempSync(join(tmpdir(), 'gitmetrics-'));
  const now = Date.now();
  try {
    const all = [];
    for (const [i, r] of repos.entries()) {
      const path = join(temp, String(i));
      const token = process.env.GM_TOKEN;
      const env = {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_COUNT: token ? '1' : '0',
        GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
        GIT_CONFIG_VALUE_0: token
          ? 'AUTHORIZATION: basic ' + Buffer.from('x-access-token:' + token).toString('base64')
          : '',
      };
      try {
        execFileSync(
          'git',
          [
            'clone',
            '--quiet',
            '--no-tags',
            '--no-checkout',
            'https://github.com/' + r.name + '.git',
            path,
          ],
          { env, stdio: ['ignore', 'ignore', 'pipe'] },
        );
      } catch {
        throw Error('Unable to clone ' + r.name + '; check repository permissions');
      }
      all.push(...collect({ ...r, path }, c, now));
    }
    for (const group of groups) {
      const commits = group === 'combined' ? all : all.filter((x) => x.repo === group);
      const title =
        c.title ?? (group === 'combined' ? repos.map((r) => r.name).join(' · ') : group);
      const png = await render(title, commits, c, now);
      if (url) await publish(url, ids[group]!, title, commits, c, now, png);
      if (process.env.GM_OUTPUT)
        writeFileSync(
          process.env.GM_OUTPUT + (groups.length > 1 ? '-' + group.replace('/', '-') : '') + '.png',
          png,
        );
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error('GitMetrics:', e instanceof Error ? e.message : 'Unexpected failure');
  process.exitCode = 1;
});
