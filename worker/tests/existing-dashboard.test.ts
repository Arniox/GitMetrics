import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

test('only canonical generated workflows are editable, preserving IDs and rejecting customization', async () => {
  const bundle = await build({
    entryPoints: [new URL('../src/existing-dashboard.ts', import.meta.url).pathname],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const { parseExistingDashboard } = await import(
    'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.text).toString('base64')
  );
  const cfg = {
    repositories: [{ name: 'owner/repo', branches: ['main'] }],
    metrics: ['commits', 'deleted'],
    mode: 'combined',
  };
  const b64 = Buffer.from(JSON.stringify(cfg)).toString('base64');
  const source = [
    'name: GitMetrics dashboard',
    'on:',
    '  push:',
    '  schedule:',
    "    - cron: '17,47 * * * *'",
    '  workflow_dispatch:',
    'permissions:',
    '  contents: read',
    'concurrency:',
    '  group: gitmetrics-dashboard',
    '  cancel-in-progress: false',
    'jobs:',
    '  dashboard:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: Arniox/GitMetrics@v0.1.0',
    '        with:',
    `          config-base64: '${b64}'`,
    '          webhook: ${{ secrets.GITMETRICS_WEBHOOK }}',
    `          message-ids: '{"combined":"123456789012345678"}'`,
    '          token: ${{ secrets.GITMETRICS_READ_TOKEN || github.token }}',
    '',
  ].join('\n');
  const parsed = parseExistingDashboard(source, 'owner/repo');
  assert.deepEqual(parsed.config, cfg);
  assert.equal(parsed.minutes, 30);
  assert.equal(parsed.ids.combined, '123456789012345678');
  assert.throws(
    () => parseExistingDashboard(source + '    # custom\n', 'owner/repo'),
    /customized/,
  );
  assert.throws(() => parseExistingDashboard(source, 'owner/other'), /manual editing/);
});
