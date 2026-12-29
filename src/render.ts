import sharp from 'sharp';
import { compare, heatmap, recent, type Commit, type Config } from './core.js';
const dark = {
  background: '#10141d',
  panel: '#1c2432',
  text: '#f1f5f9',
  muted: '#a5b4c8',
  accent: '#52d6a0',
  negative: '#fb7185',
};
const light = {
  background: '#f4f7fa',
  panel: '#ffffff',
  text: '#182333',
  muted: '#53657b',
  accent: '#087d50',
  negative: '#bc2649',
};
export const metrics = {
  commits: 'Commits',
  added: 'Lines added',
  deleted: 'Lines removed',
  net: 'Net lines',
  files: 'Unique files',
  contributors: 'Contributors',
  churn: 'Lines changed',
};
const fmt = (n: number) => n.toLocaleString('en-US');
const esc = (x: string) =>
  x
    .replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
    )
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
export async function render(title: string, commits: Commit[], c: Config, now: number) {
  const p = typeof c.theme === 'object' ? c.theme : c.theme === 'light' ? light : dark;
  const sections = c.sections ?? ['stats', 'comparison', 'heatmap', 'chart', 'recent'],
    keys = c.metrics ?? ['commits', 'added', 'deleted', 'net'];
  const text = (x: number, y: number, value: string, size = 20, fill = p.text, weight = 400) =>
    `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}">${esc(value)}</text>`;
  const rect = (x: number, y: number, w: number, h: number, fill: string, rx = 12) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`;
  let y = 100;
  const body = [
    text(32, 42, 'GITMETRICS  /  DEVELOPMENT ACTIVITY', 14, p.accent, 700),
    text(
      32,
      77,
      title.slice(0, 75),
      Math.min(27, Math.floor(1550 / Math.max(1, title.slice(0, 75).length))),
      p.text,
      700,
    ),
  ];
  if (sections.includes('stats')) {
    const periods = compare(commits, now, c.periods);
    const h = 64 + keys.length * (sections.includes('comparison') ? 51 : 38);
    for (let i = 0; i < periods.length; i++) {
      const a = periods[i]!,
        width = Math.floor(960 / periods.length),
        x = 32 + i * width;
      body.push(
        rect(x, y, width - 16, h, p.panel),
        text(
          x + 18,
          y + 30,
          a.days === 1 ? 'LAST 24 HOURS' : `LAST ${a.days} DAYS`,
          14,
          p.muted,
          700,
        ),
      );
      for (const [j, k] of keys.entries()) {
        const row = y + 63 + j * (sections.includes('comparison') ? 51 : 38);
        body.push(
          text(x + 18, row, metrics[k], 16, p.muted),
          text(
            x + 158,
            row,
            fmt(a.current[k]),
            18,
            k === 'added' ? p.accent : k === 'deleted' ? p.negative : p.text,
            700,
          ),
        );
        if (sections.includes('comparison')) {
          const delta = a.current[k] - a.previous[k];
          body.push(
            text(
              x + 18,
              row + 19,
              `${delta > 0 ? '+' : ''}${fmt(delta)} vs prior period`,
              13,
              p.muted,
            ),
          );
        }
      }
    }
    y += h + 36;
  }
  if (sections.includes('chart')) {
    body.push(text(32, y, 'Daily commits · last 30 days', 22, p.text, 700));
    y += 22;
    const data = heatmap(commits, now, c.timezone ?? 'UTC', 6)
      .filter((d) => d.count !== null)
      .slice(-30);
    const max = Math.max(1, ...data.map((d) => d.count ?? 0));
    const w = 960 / data.length;
    data.forEach((d, i) => {
      const h = ((d.count ?? 0) / max) * 96;
      body.push(
        rect(
          32 + i * w,
          y + 100 - Math.max(2, h),
          w - 4,
          Math.max(2, h),
          d.count ? p.accent : p.panel,
          3,
        ),
      );
    });
    y += 122;
    body.push(
      text(32, y, data[0]?.day ?? '', 14, p.muted),
      text(850, y, data.at(-1)?.day ?? '', 14, p.muted),
    );
    y += 40;
  }
  if (sections.includes('heatmap')) {
    body.push(text(32, y, 'Commit activity', 22, p.text, 700));
    y += 20;
    const days = heatmap(commits, now, c.timezone ?? 'UTC', c.heatmapWeeks ?? 12);
    const weeks = days.length / 7;
    const cell = Math.min(35, Math.floor(920 / weeks));
    const max = Math.max(1, ...days.map((d) => d.count ?? 0));
    days.forEach((d, i) => {
      if (d.count === null) return;
      const x = 32 + Math.floor(i / 7) * cell,
        yy = y + (i % 7) * cell;
      body.push(
        `<rect x="${x}" y="${yy}" width="${cell - 4}" height="${cell - 4}" rx="3" fill="${d.count ? p.accent : p.panel}" opacity="${d.count ? 0.25 + 0.75 * Math.sqrt(d.count / max) : 1}"/>`,
      );
    });
    y += 7 * cell + 22;
    body.push(
      text(32, y, `${days[0]?.day}  •  Monday–Sunday  •  ${c.timezone ?? 'UTC'}`, 14, p.muted),
    );
    const lx = 740;
    body.push(text(lx, y, 'Less', 12, p.muted));
    for (let i = 0; i < 5; i++)
      body.push(
        `<rect x="${lx + 38 + i * 24}" y="${y - 14}" width="19" height="19" rx="3" fill="${i ? p.accent : p.panel}" opacity="${i ? 0.25 + i * 0.18 : 1}"/>`,
      );
    body.push(text(lx + 166, y, 'More', 12, p.muted));
    y += 40;
  }
  if (sections.includes('recent')) {
    body.push(text(32, y, 'Recent commits', 22, p.text, 700));
    y += 30;
    const list = recent(commits);
    if (!list.length) {
      body.push(text(32, y, 'No recent commits', 16, p.muted));
      y += 28;
    }
    for (const a of list) {
      body.push(
        text(32, y, a.sha.slice(0, 7), 17, p.accent, 700),
        text(125, y, (c.showCommitMessages ? a.subject : a.repo).slice(0, 60), 16),
        text(775, y, new Date(a.date).toISOString().slice(0, 10), 15, p.muted),
      );
      y += 30;
    }
  }
  body.push(
    text(
      32,
      y + 12,
      'Updated ' + new Date(now).toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
      14,
      p.muted,
    ),
  );
  y += 36;
  const width = c.imageWidth ?? 2048;
  const height = Math.round((y * width) / 1024);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1024 ${y}"><rect width="1024" height="${y}" rx="18" fill="${p.background}"/><g font-family="DejaVu Sans, sans-serif">${body.join('')}</g></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
