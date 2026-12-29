import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

test('only canonical generated workflows are editable, preserving IDs and rejecting customization', async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../src/existing-dashboard.ts', import.meta.url))],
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

test('identified dashboards round-trip independently and reject mismatched identities', async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../src/existing-dashboard.ts', import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const { parseExistingDashboard } = await import(
    'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.text).toString('base64')
  );
  const maker = await build({
    entryPoints: [fileURLToPath(new URL('../../src/workflow.ts', import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const { workflow } = await import(
    'data:text/javascript;base64,' + Buffer.from(maker.outputFiles[0]!.text).toString('base64')
  );
  const config = { repositories: [{ name: 'owner/repo' }], mode: 'combined', imageWidth: 3072 };
  const one = workflow(
    config,
    { combined: '123456789012345678' },
    30,
    'v0.3.0',
    '0123456789abcdef',
    'GITMETRICS_WEBHOOK_0123456789ABCDEF',
  );
  const parsed = parseExistingDashboard(one, 'owner/repo', '0123456789abcdef');
  assert.equal(parsed.secretName, 'GITMETRICS_WEBHOOK_0123456789ABCDEF');
  assert.equal(parsed.config.imageWidth, 3072);
  assert.throws(() => parseExistingDashboard(one, 'owner/repo', 'fedcba9876543210'), /customized/);
});
