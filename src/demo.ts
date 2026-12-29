import { writeFileSync } from 'node:fs';
import { render } from './render.js';
import { DAY, type Commit } from './core.js';
const now = Date.parse('2026-12-29T12:00:00Z');
const commits: Commit[] = Array.from({ length: 240 }, (_, i) => ({
  sha: (i * 79213 + 38409123).toString(16).padStart(7, '0').padEnd(40, '0'),
  repo: 'Arniox/example-project',
  date: now - ((i * i) % 90) * DAY - (i % 12) * 3600000,
  author: 'developer' + (i % 5) + '@example.com',
  subject: [
    'Improve asset pipeline',
    'Refactor rendering pass',
    'Add integration tests',
    'Optimise cache',
    'Fix dashboard layout',
  ][i % 5]!,
  added: (i * 13) % 240,
  deleted: (i * 7) % 72,
  files: ['src/file' + (i % 25) + '.ts'],
}));
(async () => {
  for (const theme of ['dark', 'light'] as const)
    writeFileSync(
      'examples/dashboard-' + theme + '.png',
      await render(
        'Example project',
        commits,
        {
          theme,
          showCommitMessages: true,
          metrics: ['commits', 'added', 'deleted', 'net', 'files', 'contributors'],
        },
        now,
      ),
    );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
