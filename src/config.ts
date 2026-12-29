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
  discordDisplay?: 'embed' | 'image';
  imageWidth?: 1024 | 1536 | 2048 | 3072;
  mode?: 'combined' | 'separate';
  heatmapWeeks?: number;
  periods?: (1 | 7 | 30)[];
};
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
  if (c.imageWidth !== undefined && ![1024, 1536, 2048, 3072].includes(c.imageWidth))
    throw Error('Invalid image width');
  if (c.discordDisplay !== undefined && !['embed', 'image'].includes(c.discordDisplay))
    throw Error('Invalid Discord display mode');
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
