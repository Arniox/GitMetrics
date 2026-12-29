import { validate, type Config } from './config.js';
export function workflow(
  config: Config,
  ids: Record<string, string>,
  minutes: number,
  ref = '9ce6ef2bbed84f8216a92cfc8eab4aca0f60d7fb',
) {
  validate(config);
  if (![15, 30, 60, 120].includes(minutes)) throw Error('Invalid refresh interval');
  if (!/^(?:v\d+\.\d+\.\d+|[0-9a-f]{40})$/.test(ref)) throw Error('Invalid action version');
  const cron =
    minutes === 120
      ? '17 */2 * * *'
      : minutes === 60
        ? '17 * * * *'
        : minutes === 30
          ? '17,47 * * * *'
          : '2,17,32,47 * * * *';
  const quote = (x: string) => "'" + x.replaceAll("'", "''") + "'";
  return [
    'name: GitMetrics dashboard',
    'on:',
    '  push:',
    '  schedule:',
    "    - cron: '" + cron + "'",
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
    '      - uses: Arniox/GitMetrics@' + ref,
    '        with:',
    '          config-base64: ' + quote(Buffer.from(JSON.stringify(config)).toString('base64')),
    '          webhook: ${{ secrets.GITMETRICS_WEBHOOK }}',
    '          message-ids: ' + quote(JSON.stringify(ids)),
    '          token: ${{ secrets.GITMETRICS_READ_TOKEN || github.token }}',
    '',
  ].join('\n');
}
