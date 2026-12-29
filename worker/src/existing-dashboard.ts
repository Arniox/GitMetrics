import { validate, type Config } from '../../src/config.js';
import { workflow } from '../../src/workflow.js';

const schedules: Record<string, number> = {
  '2,17,32,47 * * * *': 15,
  '17,47 * * * *': 30,
  '17 * * * *': 60,
  '17 */2 * * *': 120,
};
const allowed = new Set([
  'repositories',
  'title',
  'timezone',
  'theme',
  'exclude',
  'authors',
  'sections',
  'metrics',
  'showCommitMessages',
  'mode',
  'heatmapWeeks',
  'periods',
  'discordDisplay',
  'imageWidth',
]);

export function parseExistingDashboard(content: string, repository: string, dashboardId = '') {
  if (content.length > 50000) throw Error('Workflow is too large for automatic editing');
  const ref = content.match(/^      - uses: Arniox\/GitMetrics@([^\r\n]+)$/m)?.[1];
  const encoded = content.match(/^          config-base64: '([A-Za-z0-9+/=]+)'$/m)?.[1];
  const rawIds = content.match(/^          message-ids: '([^']+)'$/m)?.[1];
  const secretName = content.match(
    /^          webhook: \${{ secrets\.(GITMETRICS_WEBHOOK(?:_[A-F0-9]{16})?) }}$/m,
  )?.[1];
  const cron = content.match(/^    - cron: '([^']+)'$/m)?.[1];
  const minutes = cron && schedules[cron];
  if (!ref || !encoded || !rawIds || !minutes || !secretName)
    throw Error('This workflow is not a supported GitMetrics-generated workflow');
  let config: Config;
  let ids: Record<string, string>;
  try {
    config = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    ids = JSON.parse(rawIds);
  } catch {
    throw Error('Invalid workflow configuration');
  }
  validate(config);
  if (
    Object.keys(config).some((key) => !allowed.has(key)) ||
    config.mode === 'separate' ||
    config.repositories?.length !== 1 ||
    config.repositories[0]?.name.toLowerCase() !== repository.toLowerCase()
  )
    throw Error('This configuration requires manual editing');
  if (
    !ids ||
    typeof ids !== 'object' ||
    Object.keys(ids).length !== 1 ||
    !/^\d{15,22}$/.test(ids.combined ?? '')
  )
    throw Error('This dashboard requires manual editing');
  const canonical = workflow(config, ids, minutes, ref, dashboardId, secretName);
  if (content.replace(/\r\n/g, '\n').replace(/\n+$/, '\n') !== canonical)
    throw Error('This workflow was customized and cannot be safely edited automatically');
  return { config, ids, minutes, secretName };
}
