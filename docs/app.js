'use strict';
const $ = (id) => document.getElementById(id);
const split = (s, sep = /\n/) =>
  s
    .split(sep)
    .map((x) => x.trim())
    .filter(Boolean);
const metrics = {
  commits: 'Commits',
  added: 'Lines added',
  deleted: 'Lines removed',
  net: 'Net lines',
  files: 'Unique files',
  contributors: 'Contributors',
  churn: 'Lines changed',
};
const sections = {
  stats: 'Statistics cards',
  comparison: 'Period comparisons',
  heatmap: 'Contribution heatmap',
  chart: 'Daily commit chart',
  recent: 'Recent commits',
};
const defaults = {
  background: '#10141d',
  panel: '#1c2432',
  text: '#f1f5f9',
  muted: '#a5b4c8',
  accent: '#52d6a0',
  negative: '#fb7185',
};
function checkboxes(parent, items, enabled) {
  for (const [key, label] of Object.entries(items)) {
    const l = document.createElement('label');
    l.className = 'check';
    const i = document.createElement('input');
    i.type = 'checkbox';
    i.value = key;
    i.checked = enabled.includes(key);
    l.append(i, label);
    $(parent).append(l);
  }
}
checkboxes('sections', sections, Object.keys(sections));
checkboxes('periods', { 1: 'Last 24 hours', 7: 'Last 7 days', 30: 'Last 30 days' }, [
  '1',
  '7',
  '30',
]);
checkboxes('metrics', metrics, ['commits', 'added', 'deleted', 'net']);
for (const [key, value] of Object.entries(defaults)) {
  const l = document.createElement('label');
  l.textContent = key;
  const i = document.createElement('input');
  i.id = 'color-' + key;
  i.type = 'color';
  i.value = value;
  l.append(i);
  $('colors').append(l);
}
for (const zone of Intl.supportedValuesOf('timeZone')) {
  const opt = document.createElement('option');
  opt.value = zone;
  $('zones').append(opt);
}
const checked = (id) => [...$(id).querySelectorAll('input:checked')].map((x) => x.value);
let session = null;
function config() {
  const names = split($('repos').value, /,/);
  const branches = split($('branches').value, /,/);
  return {
    repositories: names.map((name) => ({ name, ...(branches.length ? { branches } : {}) })),
    title: $('title').value.trim() || undefined,
    timezone: $('timezone').value,
    theme:
      $('theme').value === 'custom'
        ? Object.fromEntries(Object.keys(defaults).map((k) => [k, $('color-' + k).value]))
        : $('theme').value,
    exclude: split($('exclude').value),
    authors: split($('authors').value),
    sections: checked('sections'),
    metrics: checked('metrics'),
    periods: checked('periods').map(Number),
    showCommitMessages: $('messages').checked,
    heatmapWeeks: Number($('weeks').value),
    mode: $('mode').value,
  };
}
function valid(c) {
  if (!c.periods.length) throw Error('Select at least one time window');
  if (!c.repositories.length || c.repositories.some((r) => !/^[-\w.]+\/[-\w.]+$/.test(r.name)))
    throw Error('Enter valid owner/repository names');
  new Intl.DateTimeFormat('en', { timeZone: c.timezone });
  if (!Number.isInteger(c.heatmapWeeks) || c.heatmapWeeks < 1 || c.heatmapWeeks > 26)
    throw Error('Heatmap weeks: 1–26');
  return c;
}
function el(tag, text, parent, cls) {
  const e = document.createElement(tag);
  if (text !== null) e.textContent = text;
  if (cls) e.className = cls;
  parent.append(e);
  return e;
}
function preview() {
  const c = config(),
    p = $('preview');
  $('colors').hidden = $('theme').value !== 'custom';
  p.replaceChildren();
  const theme =
    typeof c.theme === 'object'
      ? c.theme
      : c.theme === 'light'
        ? {
            background: '#f4f7fa',
            panel: '#ffffff',
            text: '#182333',
            muted: '#53657b',
            accent: '#087d50',
            negative: '#bc2649',
          }
        : defaults;
  for (const [key, v] of Object.entries({
    bg: theme.background,
    panel: theme.panel,
    txt: theme.text,
    muted: theme.muted,
    accent: theme.accent,
  }))
    p.style.setProperty('--' + key, v);
  el('h2', c.title || c.repositories.map((r) => r.name).join(' · ') || 'Your repository', p);
  el('p', 'Rolling development activity', p);
  if (c.sections.includes('stats')) {
    const cards = el('div', null, p, 'cards');
    const values = [
      [12, 2418, 386, 2032, 19, 2, 2804],
      [84, 12849, 3126, 9723, 45, 5, 15975],
      [326, 48216, 14082, 34134, 124, 9, 62298],
    ];
    cards.style.gridTemplateColumns = 'repeat(' + Math.max(1, c.periods.length) + ',minmax(0,1fr))';
    ['24 hours', '7 days', '30 days'].forEach((period, i) => {
      if (!c.periods.includes([1, 7, 30][i])) return;
      const tile = el('div', null, cards, 'tile');
      el('strong', period, tile);
      c.metrics.forEach((k) => {
        const s = el('div', null, tile, 'stat');
        el('small', metrics[k], s);
        el('b', values[i][Object.keys(metrics).indexOf(k)].toLocaleString(), s);
        if (c.sections.includes('comparison')) el('span', '+14 vs prior', s, 'delta');
      });
    });
  }
  if (c.sections.includes('chart')) {
    el('h3', 'Daily commits · last 30 days', p);
    const chart = el('div', null, p, 'chart');
    for (let i = 0; i < 30; i++) {
      const bar = el('span', null, chart, 'bar');
      bar.style.height = 8 + ((i * 13 + i * i) % 91) + '%';
    }
  }
  if (c.sections.includes('heatmap')) {
    el('h3', 'Commit activity', p);
    const map = el('div', null, p, 'heat');
    const n = Math.max(1, Math.min(26, c.heatmapWeeks || 12));
    for (let i = 0; i < n * 7; i++) {
      const cell = el('span', null, map, 'cell');
      cell.style.opacity = String([0.12, 0.3, 0.55, 0.8, 1][(i * 13 + Math.floor(i / 7) * 3) % 5]);
    }
  }
  if (c.sections.includes('recent')) {
    el('h3', 'Recent commits', p);
    for (const [sha, msg] of [
      ['a91f02d', 'Improve rendering pipeline'],
      ['f2c841a', 'Optimise asset loading'],
      ['b03e719', 'Update integration tests'],
    ]) {
      const line = el('div', null, p, 'commit');
      el('code', sha + '  ', line);
      line.append(c.showCommitMessages ? msg : c.repositories[0]?.name || 'example/repository');
    }
  }
  el('p', 'Updated automatically • illustrative data', p, 'small');
  $('install').disabled = !(
    session?.github &&
    session?.discord &&
    c.repositories.length === 1 &&
    c.mode === 'combined'
  );
}
$('form').addEventListener('input', preview);
$('form').addEventListener('submit', (e) => e.preventDefault());
async function request(path, options) {
  const r = await fetch(path, options);
  const data = await r.json();
  if (!r.ok) throw Error(data.error || 'Request failed');
  return data;
}
async function connect() {
  try {
    session = await request('/api/status');
    if (!session.oauth) throw Error('OAuth not configured');
    if (session.appInstallUrl) {
      $('installApp').href = session.appInstallUrl;
      $('installApp').hidden = false;
    }
    $('status').textContent =
      'GitHub: ' +
      (session.github ? 'connected' : 'not connected') +
      ' · Discord: ' +
      (session.discord ? 'channel selected' : 'not connected');
    for (const key of ['github', 'discord']) {
      $(key).disabled = key === 'discord' && (!session.github || session.discord);
      $(key).onclick = () =>
        location.assign('/oauth/' + key + '/start?csrf=' + encodeURIComponent(session.csrf));
      $(key).textContent = session[key] ? 'Reconnect ' + key : 'Connect ' + key;
    }
    if (session.github) {
      const repos = await request('/api/repos');
      $('repoSelect').hidden = false;
      const opt = new Option('Choose repository', '');
      $('repoSelect').replaceChildren(opt);
      if (!repos.length && session.appInstallUrl)
        $('status').textContent +=
          ' · Authorize selected repositories first, then reload this page.';
      for (const r of repos)
        $('repoSelect').append(new Option(r.name + (r.private ? ' (private)' : ''), r.name));
      $('repoSelect').onchange = () => {
        $('repos').value = $('repoSelect').value;
        preview();
      };
    }
  } catch (e) {
    $('status').textContent = session?.oauth
      ? 'Could not load repositories: ' + e.message
      : 'Manual setup available. Hosted connections require the configured setup service.';
    try {
      const hosted = await fetch('./hosted.json').then((r) => r.json());
      const u = new URL(hosted.url);
      if (
        u.protocol === 'https:' &&
        u.hostname.endsWith('.workers.dev') &&
        u.pathname === '/' &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash &&
        u.origin !== location.origin
      ) {
        $('hostedSetup').href = u.href;
        $('hostedSetup').hidden = false;
        $('status').textContent =
          'Connect your accounts on the hosted setup service, or continue manually here.';
      }
    } catch {
      /* Manual setup remains available. */
    }
  }
  preview();
}
$('install').onclick = async () => {
  try {
    const c = valid(config());
    if (c.repositories.length !== 1 || c.mode !== 'combined')
      throw Error(
        'Automatic install supports a single repository. Use manual setup for multiple repositories.',
      );
    if (
      !confirm(
        'Install a new workflow and secret on ' +
          c.repositories[0].name +
          ' and create a Discord dashboard message?',
      )
    )
      return;
    $('install').disabled = true;
    $('result').textContent = 'Installing…';
    const r = await request('/api/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf },
      body: JSON.stringify({
        repository: c.repositories[0].name,
        config: c,
        minutes: Number($('minutes').value),
      }),
    });
    $('result').textContent = 'Installed! Open ';
    const a = el('a', r.repository + ' Actions', $('result'));
    a.href = r.actions;
    session = null;
  } catch (e) {
    $('result').textContent = e.message;
  } finally {
    preview();
  }
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify(valid(config()), null, 2));
    $('result').textContent = 'Configuration copied.';
  } catch (e) {
    $('result').textContent = e.message;
  }
};
$('download').onclick = () => {
  try {
    const c = valid(config());
    const ids = split($('ids').value, /,/);
    const groups = c.mode === 'separate' ? c.repositories.map((r) => r.name) : ['combined'];
    if (ids.length !== groups.length || ids.some((x) => !/^\d{15,22}$/.test(x)))
      throw Error('Enter a valid Discord message ID for every dashboard');
    const idMap = Object.fromEntries(groups.map((g, i) => [g, ids[i]]));
    const cron = {
      15: '2,17,32,47 * * * *',
      30: '17,47 * * * *',
      60: '17 * * * *',
      120: '17 */2 * * *',
    }[$('minutes').value];
    const q = (v) => "'" + JSON.stringify(v).replaceAll("'", "''") + "'";
    const yaml = [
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
      '      - uses: Arniox/GitMetrics@v0.1.0',
      '        with:',
      '          config-base64: ' +
        q(btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(c))))),
      '          webhook: ${{ secrets.GITMETRICS_WEBHOOK }}',
      '          message-ids: ' + q(idMap),
      '          token: ${{ secrets.GITMETRICS_READ_TOKEN || github.token }}',
      '',
    ].join('\n');
    const url = URL.createObjectURL(new Blob([yaml], { type: 'text/yaml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gitmetrics.yml';
    a.click();
    URL.revokeObjectURL(url);
    $('result').textContent = 'Workflow downloaded.';
  } catch (e) {
    $('result').textContent = e.message;
  }
};
preview();
connect();
