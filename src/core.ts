import { execFileSync } from 'node:child_process';
import { minimatch } from 'minimatch';
export const DAY = 86400000;
export const WINDOWS = [1, 7, 30] as const;
export type Repo = { name: string; path: string; branches?: string[] };
export type Commit = {
  sha: string;
  repo: string;
  date: number;
  author: string;
  subject: string;
  added: number;
  deleted: number;
  files?: string[];
};
export type Config = {
  repositories?: { name: string; branches?: string[] }[];
  title?: string;
  timezone?: string;
  theme?:
    | 'dark'
    | 'light'
    | {
        background: string;
        panel: string;
        text: string;
        muted: string;
        accent: string;
        negative: string;
      };
  exclude?: string[];
  authors?: string[];
  sections?: ('stats' | 'comparison' | 'heatmap' | 'recent' | 'chart')[];
  metrics?: ('commits' | 'added' | 'deleted' | 'net' | 'files' | 'contributors' | 'churn')[];
  showCommitMessages?: boolean;
  mode?: 'combined' | 'separate';
  heatmapWeeks?: number;
  periods?: (1 | 7 | 30)[];
};
export const git = (cwd: string, args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
export function validate(c: Config): Config {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw Error('Config must be an object');
  if (c.timezone) new Intl.DateTimeFormat('en', { timeZone: c.timezone }).format();
  if (
    c.heatmapWeeks !== undefined &&
    (!Number.isInteger(c.heatmapWeeks) || c.heatmapWeeks < 1 || c.heatmapWeeks > 26)
  )
    throw Error('heatmapWeeks must be 1–26');
  if (
    c.periods &&
    (!Array.isArray(c.periods) ||
      !c.periods.length ||
      new Set(c.periods).size !== c.periods.length ||
      c.periods.some((x) => ![1, 7, 30].includes(x)))
  )
    throw Error('Invalid periods');
  if (c.mode && !['combined', 'separate'].includes(c.mode)) throw Error('Invalid mode');
  if (c.theme && typeof c.theme === 'object') {
    for (const key of ['background', 'panel', 'text', 'muted', 'accent', 'negative'] as const)
      if (!/^#[0-9a-f]{6}$/i.test(c.theme[key])) throw Error('Theme colours must be #RRGGBB');
  } else if (c.theme && !['dark', 'light'].includes(c.theme)) throw Error('Invalid theme');
  for (const [values, allowed] of [
    [c.sections, ['stats', 'comparison', 'heatmap', 'recent', 'chart']],
    [c.metrics, ['commits', 'added', 'deleted', 'net', 'files', 'contributors', 'churn']],
  ] as const)
    if (
      values &&
      (!Array.isArray(values) || values.some((x) => !(allowed as readonly string[]).includes(x)))
    )
      throw Error('Invalid section or metric');
  for (const values of [c.exclude, c.authors])
    if (values && (!Array.isArray(values) || values.some((x) => typeof x !== 'string')))
      throw Error('Filters must be string arrays');
  if (
    c.repositories &&
    (!Array.isArray(c.repositories) || !c.repositories.length || c.repositories.length > 20)
  )
    throw Error('Specify 1–20 repositories');
  const seen = new Set<string>();
  for (const r of c.repositories ?? []) {
    if (
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r.name) ||
      r.name.split('/').some((x) => x === '.' || x === '..') ||
      seen.has(r.name.toLowerCase())
    )
      throw Error('Invalid or duplicate repository');
    seen.add(r.name.toLowerCase());
    if (
      r.branches &&
      (!Array.isArray(r.branches) ||
        !r.branches.length ||
        r.branches.some(
          (b) => typeof b !== 'string' || !b || b.startsWith('-') || /[\n\r\0]/.test(b),
        ))
    )
      throw Error('Invalid branches');
  }
  if (c.title !== undefined && (typeof c.title !== 'string' || c.title.length > 100))
    throw Error('Title must be at most 100 characters');
  return c;
}
export function collect(repo: Repo, config: Config, now = Date.now()): Commit[] {
  const since = now - Math.max(60, (config.heatmapWeeks ?? 12) * 7 + 7) * DAY;
  if (!repo.branches?.length && !git(repo.path, ['rev-list', '--all', '--max-count=1']).trim())
    return [];
  const refs = repo.branches?.map((b) => {
    const ref = 'refs/remotes/origin/' + b;
    return git(repo.path, ['rev-parse', '--verify', ref + '^{commit}']).trim();
  }) ?? ['HEAD'];
  const raw = git(repo.path, [
    'log',
    '--no-merges',
    '--since-as-filter=' + new Date(since).toISOString(),
    '--format=%H%x00%ct%x00%ae%x00%s%x00',
    ...refs,
    '--',
  ]);
  const out: Commit[] = [];
  const fields = raw.split('\0');
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const sha = fields[i]!.trim(),
      date = Number(fields[i + 1]) * 1000,
      author = fields[i + 2]!,
      subject = fields[i + 3]!;
    if (!/^[a-f0-9]{40,64}$/.test(sha) || date > now || date < since) continue;
    if (
      config.authors?.length &&
      !config.authors.some((p) => minimatch(author, p, { nocase: true }))
    )
      continue;
    const stat = git(repo.path, [
      'diff-tree',
      '--root',
      '--no-commit-id',
      '-r',
      '--no-renames',
      '--numstat',
      '-z',
      sha,
      '--',
    ]);
    let added = 0,
      deleted = 0;
    const files: string[] = [];
    for (const entry of stat.split('\0')) {
      const m = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(entry);
      if (!m || config.exclude?.some((p) => minimatch(m[3]!, p, { dot: true }))) continue;
      files.push(m[3]!);
      if (m[1] !== '-' && m[2] !== '-') {
        added += Number(m[1]);
        deleted += Number(m[2]);
      }
    }
    out.push({ sha, repo: repo.name, date, author, subject, added, deleted, files });
  }
  return out;
}
export function summarize(commits: Commit[], start: number, end: number) {
  const items = commits.filter((c) => c.date > start && c.date <= end);
  const added = items.reduce((n, c) => n + c.added, 0),
    deleted = items.reduce((n, c) => n + c.deleted, 0);
  return {
    commits: items.length,
    added,
    deleted,
    net: added - deleted,
    churn: added + deleted,
    files: new Set(items.flatMap((c) => (c.files ?? []).map((f) => c.repo + ':' + f))).size,
    contributors: new Set(items.map((c) => c.author.toLowerCase())).size,
  };
}
export function compare(
  commits: Commit[],
  now: number,
  periods: readonly (1 | 7 | 30)[] = WINDOWS,
) {
  return periods.map((days) => ({
    days,
    current: summarize(commits, now - days * DAY, now),
    previous: summarize(commits, now - 2 * days * DAY, now - days * DAY),
  }));
}
export function localDay(date: number, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return ['year', 'month', 'day'].map((k) => parts.find((p) => p.type === k)!.value).join('-');
}
export function heatmap(commits: Commit[], now: number, timezone: string, weeks: number) {
  const today = new Date(localDay(now, timezone) + 'T00:00:00Z').getTime();
  const start = today - (((new Date(today).getUTCDay() + 6) % 7) + (weeks - 1) * 7) * DAY;
  const counts = new Map<string, number>();
  for (const c of commits) {
    const key = localDay(c.date, timezone);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from({ length: weeks * 7 }, (_, i) => {
    const t = start + i * DAY,
      key = new Date(t).toISOString().slice(0, 10);
    return { day: key, count: t > today ? null : (counts.get(key) ?? 0) };
  });
}
export const recent = (commits: Commit[], limit = 5) =>
  [...commits].sort((a, b) => b.date - a.date || a.sha.localeCompare(b.sha)).slice(0, limit);
