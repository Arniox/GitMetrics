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
// Use a native select instead of a filtered datalist: show every available zone,
// include UTC and the detected zone even if Intl omits a legacy alias.
function initTimezones() {
  const select = $('timezone');
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const fallback = [
    'America/Los_Angeles',
    'America/New_York',
    'America/Chicago',
    'America/Toronto',
    'Europe/London',
    'Europe/Paris',
    'Asia/Dubai',
    'Asia/Kolkata',
    'Asia/Singapore',
    'Asia/Tokyo',
    'Australia/Perth',
    'Australia/Sydney',
    'Pacific/Auckland',
  ];
  let available = fallback;
  try {
    if (typeof Intl.supportedValuesOf === 'function')
      available = Intl.supportedValuesOf('timeZone');
  } catch {
    // Browsers without enumeration can still select local or common IANA zones.
  }
  const zones = [...new Set(['UTC', detected, ...available])].filter((zone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  });
  select.replaceChildren();
  for (const zone of zones.sort((a, b) => a.localeCompare(b))) {
    select.append(new Option(zone + (zone === detected ? ' (detected)' : ''), zone));
  }
  select.value = zones.includes(detected) ? detected : 'UTC';
  $('timezoneHint').textContent =
    'Detected from your browser: ' + select.value + '. Change it to suit your dashboard.';
}
initTimezones();
const checked = (id) => [...$(id).querySelectorAll('input:checked')].map((x) => x.value);
let session = null;
let manualMode = false;
let setupReady = false;
let hostedTarget = null;
let unlockedStep = 2;
let installing = false;
let installationComplete = false;
const explicitManual = new URLSearchParams(location.search).get('manual') === '1';
let accessibleRepos = [];
let branchRequest = 0;
let branchesLoaded = false;
let waitingForGithub = false;
let repoLoadInProgress = false;
let wantedRepo = '';
let wantedBranches = null;
let existingDashboard = null;
let wantedDashboard = null;
let movingDashboard = false;
let moveDiscordReady = false;
let dashboardCheck = 0;
let dashboardReady = false;
let dashboardLoading = false;
let branchesLoading = false;
const automaticMode = () => !!session?.oauth && !manualMode;
const selectedBranches = () => checked('branchOptions');
const repoReady = () =>
  !repoLoadInProgress && !!$('repoSelect').value && branchesLoaded && selectedBranches().length > 0;
const setupConnected = () =>
  setupReady &&
  (manualMode ||
    (automaticMode() &&
      session?.github &&
      repoReady() &&
      dashboardReady &&
      ((existingDashboard && (!movingDashboard || moveDiscordReady)) ||
        (!existingDashboard && session?.discord))));
function updateSteps() {
  const automatic = automaticMode();
  $('startupSkeleton').hidden = setupReady;
  $('repoSkeleton').hidden = !repoLoadInProgress;
  $('dashboardSkeleton').hidden = !dashboardLoading;
  $('branchSkeleton').hidden = !branchesLoading;
  $('installSkeleton').hidden = !installing;
  $('repoStep').setAttribute('aria-busy', String(repoLoadInProgress || dashboardLoading));
  $('branchStep').setAttribute('aria-busy', String(branchesLoading));
  $('dashboardSelect').disabled = dashboardLoading || installing || installationComplete;
  $('branchFilter').disabled =
    branchesLoading || dashboardLoading || installing || installationComplete;
  $('moveDashboard').disabled = installing || installationComplete;
  $('installStep').setAttribute('aria-busy', String(installing));
  $('automatic').hidden = !automatic;
  $('manualFields').hidden = !manualMode || !setupReady;
  $('manualNotice').hidden = !manualMode || !setupReady;
  $('manualMode').hidden = !setupReady || installationComplete || installing;
  $('manualMode').textContent = manualMode
    ? session?.oauth || hostedTarget
      ? 'Use automatic setup'
      : 'Hide manual setup'
    : 'Use manual setup instead';
  $('githubConnectStep').hidden = !!session?.github;
  $('githubAccountOptions').hidden = !session?.github;
  $('repoStep').hidden = !automatic || !session?.github;
  $('branchStep').hidden = !automatic || !$('repoSelect').value || !dashboardReady;
  $('dashboardStatus').hidden = !automatic || !$('repoSelect').value;
  $('discordStep').hidden =
    !automatic || !repoReady() || !dashboardReady || (!!existingDashboard && !movingDashboard);
  $('moveDashboard').hidden =
    !automatic || !dashboardReady || !existingDashboard || installationComplete;
  $('moveDashboard').textContent = movingDashboard
    ? 'Cancel channel change'
    : 'Change channel or replace deleted message';
  $('moveOptions').hidden = $('moveDashboard').hidden || !movingDashboard || !moveDiscordReady;
  $('currentMessageField').hidden =
    $('moveOptions').hidden || !!existingDashboard?.destinationKnown || $('replaceMissing').checked;
  $('install').textContent = existingDashboard ? 'Save dashboard changes' : 'Install automatically';
  $('messageStep').hidden = !automatic || !repoReady() || !session?.discord || !!existingDashboard;
  $('discord').disabled =
    !automatic || !session?.github || !repoReady() || installing || installationComplete;
  $('discord').textContent = session?.discord
    ? 'Reconnect Discord and choose channel'
    : 'Connect Discord and choose channel';
  const ready = setupConnected();
  $('widgetsStep').hidden = !ready;
  $('appearanceStep').hidden = !ready || unlockedStep < 3;
  $('installStep').hidden = !ready || unlockedStep < 4;
  $('continueAppearance').hidden = unlockedStep >= 3;
  $('continueInstall').hidden = unlockedStep >= 4;
  if (installationComplete || installing) {
    $('github').disabled = true;
    $('githubDisconnect').disabled = true;
    $('repoSelect').disabled = true;
    $('repoTrigger').disabled = true;
    $('refreshRepos').disabled = true;
  }
  $('discordHint').textContent = session?.discord
    ? 'Your Discord server and channel are selected. Create a new dashboard or reuse an eligible webhook message.'
    : 'Discord will let you select a server and text channel. A permanent dashboard message will be created there.';
}
function saveDraft() {
  if (installationComplete) return;
  try {
    const fields = {};
    for (const id of [
      'repos',
      'branches',
      'ids',
      'existingMessageId',
      'title',
      'theme',
      'discordDisplay',
      'imageWidth',
      'minutes',
      'timezone',
      'exclude',
      'authors',
      'mode',
      'weeks',
      'messages',
      ...Object.keys(defaults).map((k) => 'color-' + k),
    ]) {
      const input = $(id);
      fields[id] = input.type === 'checkbox' ? input.checked : input.value;
    }
    sessionStorage.setItem(
      'gitmetrics-wizard-draft-v1',
      JSON.stringify({
        fields,
        sections: checked('sections'),
        metrics: checked('metrics'),
        periods: checked('periods'),
        repo: $('repoSelect').value || wantedRepo,
        dashboard: wantedDashboard,
        movingDashboard,
        moveDiscordReady,
        branches: branchesLoaded ? selectedBranches() : wantedBranches,
        manualMode,
        unlockedStep,
      }),
    );
  } catch {
    /* Storage may be unavailable in private contexts. */
  }
}
function restoreDraft() {
  try {
    const draft = JSON.parse(sessionStorage.getItem('gitmetrics-wizard-draft-v1') || 'null');
    if (!draft) return;
    for (const [id, value] of Object.entries(draft.fields || {})) {
      if (
        ![
          'repos',
          'branches',
          'ids',
          'existingMessageId',
          'title',
          'theme',
          'discordDisplay',
          'imageWidth',
          'minutes',
          'timezone',
          'exclude',
          'authors',
          'mode',
          'weeks',
          'messages',
          ...Object.keys(defaults).map((k) => 'color-' + k),
        ].includes(id)
      )
        continue;
      const input = $(id);
      if (input.type === 'checkbox') input.checked = value === true;
      else if (typeof value === 'string') {
        if (input.tagName !== 'SELECT' || [...input.options].some((o) => o.value === value))
          input.value = value;
      }
    }
    for (const id of ['sections', 'metrics', 'periods']) {
      if (Array.isArray(draft[id]))
        for (const input of $(id).querySelectorAll('input'))
          input.checked = draft[id].includes(input.value);
    }
    wantedRepo = typeof draft.repo === 'string' ? draft.repo : '';
    wantedDashboard = typeof draft.dashboard === 'string' ? draft.dashboard : null;
    movingDashboard = draft.movingDashboard === true;
    moveDiscordReady = draft.moveDiscordReady === true;
    wantedBranches = Array.isArray(draft.branches) ? draft.branches : null;
    manualMode = !!draft.manualMode;
    if ([2, 3, 4].includes(draft.unlockedStep)) unlockedStep = draft.unlockedStep;
  } catch {
    /* Invalid or unavailable storage: use defaults. */
  }
}
restoreDraft();
if (new URLSearchParams(location.search).get('connected') === 'discord' && movingDashboard) {
  moveDiscordReady = true;
  history.replaceState({}, '', location.pathname);
}
if (explicitManual) manualMode = true;

function config() {
  const names = automaticMode()
    ? $('repoSelect').value
      ? [$('repoSelect').value]
      : []
    : split($('repos').value, /,/);
  const branches = automaticMode() ? selectedBranches() : split($('branches').value, /,/);
  return {
    repositories: names.map((name) => ({ name, ...(branches.length ? { branches } : {}) })),
    title: $('title').value.trim() || undefined,
    timezone: $('timezone').value,
    discordDisplay: $('discordDisplay').value,
    imageWidth: Number($('imageWidth').value),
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
    mode: automaticMode() ? 'combined' : $('mode').value,
  };
}
function valid(c) {
  if (automaticMode() && !repoReady()) throw Error('Choose a repository and at least one branch');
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
  updateSteps();
  let meaningful = false;
  if (automaticMode()) meaningful = setupConnected();
  else if (manualMode && setupReady)
    meaningful =
      c.repositories.length > 0 && c.repositories.every((r) => /^[-\w.]+\/[-\w.]+$/.test(r.name));
  $('previewPanel').hidden = !meaningful;
  if (!meaningful) {
    $('install').disabled = true;
    return;
  }
  $('modeField').hidden = !manualMode || !setupReady;
  $('mode').disabled = !manualMode;
  $('install').hidden = !automaticMode();
  $('download').hidden = !manualMode || !setupReady;
  $('download').disabled = !manualMode;
  $('manualInstructions').hidden = !manualMode || !setupReady;
  $('colors').hidden = $('theme').value !== 'custom';
  $('messagesHint').textContent = c.sections.includes('recent')
    ? 'Controls the commit text shown in Recent commits.'
    : 'Recent commits is hidden. Checking this option will enable it.';
  $('weeksHint').textContent = c.sections.includes('heatmap')
    ? 'Choose 1–26 weeks of contribution history.'
    : 'Contribution heatmap is hidden. Changing the number of weeks will enable it.';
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
    const n = Math.max(1, Math.min(26, Math.trunc(c.heatmapWeeks || 12)));
    el('h3', 'Commit activity · ' + n + (n === 1 ? ' week' : ' weeks'), p);
    const map = el('div', null, p, 'heat');
    map.style.gridTemplateColumns = 'repeat(' + n + ', minmax(0, 1fr))';
    map.style.maxWidth = n * 17 - 3 + 'px';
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
  const localTime = new Intl.DateTimeFormat(undefined, {
    timeZone: c.timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date());
  el('p', 'Preview time: ' + localTime + ' · ' + c.timezone, p, 'small');
  el('p', 'Updated automatically • illustrative data', p, 'small');
  $('install').disabled = !(
    automaticMode() &&
    setupConnected() &&
    unlockedStep >= 4 &&
    !installing &&
    !installationComplete &&
    repoReady() &&
    session?.github &&
    (existingDashboard || session?.discord) &&
    c.repositories.length === 1 &&
    c.mode === 'combined'
  );
}
// A dependent option is an explicit request to see its widget. If a user
// hides a widget directly, preserve that choice until its dependent setting changes.
function enableSection(value) {
  const checkbox = $('sections').querySelector('input[value="' + value + '"]');
  if (checkbox) checkbox.checked = true;
}
function updatePreview(event) {
  if (event.target === $('messages') && $('messages').checked) enableSection('recent');
  if (event.target === $('weeks')) {
    const weeks = Number($('weeks').value);
    if (Number.isInteger(weeks) && weeks >= 1 && weeks <= 26) enableSection('heatmap');
  }
  preview();
  saveDraft();
}
$('form').addEventListener('input', updatePreview);
$('form').addEventListener('change', updatePreview);
$('form').addEventListener('submit', (e) => e.preventDefault());
async function request(path, options) {
  const mutating = options?.method === 'POST';
  let r;
  try {
    r = await fetch(path, { ...options, signal: AbortSignal.timeout(mutating ? 120000 : 30000) });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError')
      throw Error(
        mutating
          ? 'The request timed out. Check GitHub Actions and Discord before retrying; the operation may still have completed.'
          : 'The service took too long to respond. Please retry.',
      );
    throw error;
  }
  const data = await r.json();
  if (!r.ok) throw Error(data.error || 'Request failed');
  return data;
}
async function loadBranches(repo, previous = null) {
  const requestId = ++branchRequest;
  branchesLoaded = false;
  branchesLoading = !!repo;
  $('branchOptions').replaceChildren();
  $('branchFilter').value = '';
  $('branchHint').textContent = repo ? 'Loading branches…' : 'Choose a repository first.';
  preview();
  if (!repo) return;
  try {
    const data = await request('/api/branches?repository=' + encodeURIComponent(repo));
    if (requestId !== branchRequest) return;
    const names = data.branches;
    const defaults = previous === null ? [data.defaultBranch] : previous;
    for (const name of names) {
      const label = el('label', null, $('branchOptions'), 'check');
      const input = el('input', null, label);
      input.type = 'checkbox';
      input.value = name;
      input.checked = defaults.includes(name);
      label.append(name + (name === data.defaultBranch ? ' (default)' : ''));
    }
    branchesLoaded = true;
    $('branchHint').textContent = names.length
      ? 'Select one or more branches. Shared commits are counted once.'
      : 'No branches found.';
  } catch (error) {
    if (requestId !== branchRequest) return;
    $('branchHint').textContent = 'Could not load branches: ' + error.message;
  }
  branchesLoading = false;
  preview();
  saveDraft();
}
function renderRepoOptions() {
  const selected = $('repoSelect').value || wantedRepo;
  const query = $('repoSearch').value.trim().toLocaleLowerCase();
  const matching = accessibleRepos.filter((r) => r.name.toLocaleLowerCase().includes(query));
  const selectedRepo = accessibleRepos.find((r) => r.name === selected);
  const displayed =
    selectedRepo && !matching.includes(selectedRepo) ? [selectedRepo, ...matching] : matching;
  $('repoSelect').replaceChildren(new Option('Choose repository', ''));
  for (const r of displayed)
    $('repoSelect').append(new Option(r.name + (r.private ? ' (private)' : ''), r.name));
  if (selectedRepo) $('repoSelect').value = selectedRepo.name;
  const options = $('repoOptions');
  options.replaceChildren();
  for (const [label, groupRepos] of [
    ['Public', matching.filter((repo) => repo.private === false)],
    ['Private', matching.filter((repo) => repo.private === true)],
    ['Other', matching.filter((repo) => typeof repo.private !== 'boolean')],
  ]) {
    if (!groupRepos.length) continue;
    const group = document.createElement('div');
    group.className = 'repo-group';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label + ' repositories');
    const heading = document.createElement('div');
    heading.className = 'repo-group-label';
    heading.textContent = label;
    heading.setAttribute('aria-hidden', 'true');
    group.append(heading);
    for (const repo of groupRepos) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'repo-option';
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(repo.name === selected));
      option.textContent = repo.name;
      option.onclick = () => {
        $('repoSelect').value = repo.name;
        $('repoSelect').dispatchEvent(new Event('change', { bubbles: true }));
        closeRepoPopup();
        $('repoTrigger').focus();
      };
      group.append(option);
    }
    options.append(group);
  }
  $('repoEmpty').hidden = matching.length !== 0;
  $('repoTriggerText').textContent = selectedRepo ? selectedRepo.name : 'Choose repository';
  $('repoHint').textContent = !accessibleRepos.length
    ? 'No repositories available yet. Open Manage repository access below to choose repositories on GitHub.'
    : matching.length
      ? `${matching.length} ${matching.length === 1 ? 'repository' : 'repositories'} available.`
      : 'No repositories match your search.';
}
function closeRepoPopup() {
  $('repoPopup').hidden = true;
  $('repoTrigger').setAttribute('aria-expanded', 'false');
}
$('repoTrigger').onclick = () => {
  if (!$('repoPopup').hidden) {
    closeRepoPopup();
    return;
  }
  $('repoPopup').hidden = false;
  $('repoTrigger').setAttribute('aria-expanded', 'true');
  $('repoSearch').value = '';
  renderRepoOptions();
  $('repoSearch').focus();
};
$('repoPicker').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('repoPopup').hidden) {
    event.preventDefault();
    closeRepoPopup();
    $('repoTrigger').focus();
  } else if (event.key === 'ArrowDown' && event.target === $('repoSearch')) {
    const first = $('repoOptions').querySelector('button');
    if (first) {
      event.preventDefault();
      first.focus();
    }
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const options = [...$('repoOptions').querySelectorAll('button')];
    const index = options.indexOf(document.activeElement);
    if (index >= 0) {
      event.preventDefault();
      options[
        Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
      ].focus();
    }
  }
});
document.addEventListener('click', (event) => {
  if (!$('repoPicker').contains(event.target)) closeRepoPopup();
});
$('repoSearch').addEventListener('input', renderRepoOptions);
function applyExistingConfig(config, minutes) {
  $('title').value = config.title ?? '';
  $('minutes').value = String(minutes);
  $('discordDisplay').value = config.discordDisplay ?? 'embed';
  $('imageWidth').value = String(config.imageWidth ?? 2048);
  const zone = config.timezone ?? 'UTC';
  if (![...$('timezone').options].some((option) => option.value === zone))
    $('timezone').append(new Option(zone, zone));
  $('timezone').value = zone;
  $('exclude').value = (config.exclude ?? []).join('\n');
  $('authors').value = (config.authors ?? []).join('\n');
  $('weeks').value = String(config.heatmapWeeks ?? 12);
  $('messages').checked = config.showCommitMessages === true;
  $('theme').value = typeof config.theme === 'object' ? 'custom' : (config.theme ?? 'dark');
  if (typeof config.theme === 'object')
    for (const key of Object.keys(defaults)) $('color-' + key).value = config.theme[key];
  for (const [id, values] of [
    ['sections', config.sections ?? Object.keys(sections)],
    ['metrics', config.metrics ?? ['commits', 'added', 'deleted', 'net']],
    ['periods', (config.periods ?? [1, 7, 30]).map(String)],
  ])
    for (const input of $(id).querySelectorAll('input'))
      input.checked = values.includes(input.value);
}
async function loadSelectedRepo(repo, previous = null) {
  const requestId = ++dashboardCheck;
  existingDashboard = null;
  dashboardReady = false;
  dashboardLoading = !!repo;
  ++branchRequest;
  branchesLoaded = false;
  branchesLoading = false;
  $('branchOptions').replaceChildren();
  $('dashboardPicker').hidden = true;
  $('dashboardStatus').textContent = repo ? 'Checking dashboards…' : '';
  preview();
  if (!repo) {
    await loadBranches('');
    return;
  }
  try {
    const result = await request('/api/dashboards?repository=' + encodeURIComponent(repo));
    if (requestId !== dashboardCheck) return;
    const select = $('dashboardSelect');
    select.replaceChildren();
    select.append(new Option('Create a new dashboard', '__new'));
    for (const item of result.dashboards)
      select.append(new Option(item.title, item.id || '__legacy'));
    const selected =
      wantedDashboard && [...select.options].some((o) => o.value === wantedDashboard)
        ? wantedDashboard
        : result.dashboards.length
          ? result.dashboards[0].id || '__legacy'
          : '__new';
    select.value = selected;
    wantedDashboard = selected;
    $('dashboardPicker').hidden = false;
    if (selected !== '__new') {
      const id = selected === '__legacy' ? '' : selected;
      const dashboard = await request(
        '/api/dashboard?repository=' + encodeURIComponent(repo) + '&id=' + encodeURIComponent(id),
      );
      if (requestId !== dashboardCheck) return;
      if (!dashboard.exists) throw Error('Dashboard is no longer available');
      existingDashboard = {
        sha: dashboard.sha,
        repository: repo,
        id,
        destinationKnown: dashboard.destinationKnown === true,
      };
      applyExistingConfig(dashboard.config, dashboard.minutes);
      previous = dashboard.config.repositories?.[0]?.branches ?? null;
      if (movingDashboard && moveDiscordReady) {
        restoreDraft();
        moveDiscordReady = true;
        previous = wantedBranches ?? previous;
      }
      $('dashboardStatus').textContent =
        'Existing dashboard found. Save changes to update its current message.';
    } else {
      $('dashboardStatus').textContent = 'Connect Discord to create a new dashboard.';
    }
    dashboardReady = true;
    dashboardLoading = false;
    await loadBranches(repo, previous);
  } catch (error) {
    if (requestId !== dashboardCheck) return;
    $('dashboardStatus').textContent = 'Cannot load dashboards: ' + error.message;
    dashboardReady = false;
    dashboardLoading = false;
    await loadBranches('');
  }
  preview();
}
$('dashboardSelect').onchange = () => {
  $('replaceMissing').checked = false;
  $('currentMessageLink').value = '';
  wantedDashboard = $('dashboardSelect').value;
  movingDashboard = false;
  moveDiscordReady = false;
  saveDraft();
  loadSelectedRepo($('repoSelect').value);
};
$('moveDashboard').onclick = () => {
  $('replaceMissing').checked = false;
  $('currentMessageLink').value = '';
  movingDashboard = !movingDashboard;
  moveDiscordReady = false;
  preview();
  saveDraft();
};
async function loadRepos() {
  if (repoLoadInProgress) return;
  repoLoadInProgress = true;
  $('repoSelect').disabled = true;
  $('repoTrigger').disabled = true;
  $('refreshRepos').disabled = true;
  closeRepoPopup();
  $('repoHint').textContent = 'Loading authorized repositories…';
  preview();
  try {
    accessibleRepos = (await request('/api/repos'))
      .slice()
      .sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }),
      );
    renderRepoOptions();
    $('repoSelect').disabled = !accessibleRepos.length;
    $('repoTrigger').disabled = !accessibleRepos.length;
    $('repoAccessOptions').hidden = !session?.appInstallUrl;
    $('repoAccessOptions').open = accessibleRepos.length === 0;
    if (accessibleRepos.some((r) => r.name === wantedRepo)) {
      $('repoSelect').value = wantedRepo;
      await loadSelectedRepo(wantedRepo, wantedBranches);
    } else {
      $('repoSelect').value = '';
      await loadSelectedRepo('');
    }
  } catch (error) {
    $('repoHint').textContent = 'Could not load repositories: ' + error.message;
    $('repoAccessOptions').hidden = !session?.appInstallUrl;
    $('repoAccessOptions').open = true;
  } finally {
    repoLoadInProgress = false;
    $('refreshRepos').disabled = false;
  }
  preview();
}
$('repoSelect').onchange = () => {
  $('replaceMissing').checked = false;
  $('currentMessageLink').value = '';
  wantedRepo = $('repoSelect').value;
  wantedDashboard = null;
  movingDashboard = false;
  moveDiscordReady = false;
  wantedBranches = null;
  renderRepoOptions();
  loadSelectedRepo(wantedRepo);
};
$('branchFilter').addEventListener('input', () => {
  const query = $('branchFilter').value.toLowerCase();
  for (const label of $('branchOptions').children)
    label.hidden = !label.textContent.toLowerCase().includes(query);
});
$('installApp').addEventListener('click', () => {
  waitingForGithub = true;
});
window.addEventListener('focus', () => {
  if (!waitingForGithub || !session?.github) return;
  waitingForGithub = false;
  wantedRepo = $('repoSelect').value;
  wantedBranches = branchesLoaded ? selectedBranches() : null;
  void loadRepos();
});
$('refreshRepos').onclick = () => {
  waitingForGithub = false;
  wantedRepo = $('repoSelect').value;
  wantedBranches = branchesLoaded ? selectedBranches() : null;
  loadRepos();
};
$('manualMode').onclick = () => {
  if (manualMode && hostedTarget) {
    location.replace(hostedTarget.href);
    return;
  }
  manualMode = !manualMode;
  unlockedStep = 2;
  preview();
  saveDraft();
};
function advanceStep(next, target) {
  if (!setupConnected() || installationComplete || installing) return;
  unlockedStep = Math.max(unlockedStep, next);
  preview();
  saveDraft();
  $(target).scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}
$('continueAppearance').onclick = () => advanceStep(3, 'appearanceStep');
$('continueInstall').onclick = () => {
  if (unlockedStep >= 3) advanceStep(4, 'installStep');
};
async function findHostedTarget() {
  try {
    const hosted = await request('./hosted.json');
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
    )
      return u;
  } catch {
    // Unconfigured/self-hosted wizard: check the local service instead.
  }
  return null;
}
async function loadPublicStats() {
  $('statsSkeleton').hidden = !$('publicStats').hidden;
  try {
    const data = await request('/api/public-stats');
    if (
      !Number.isSafeInteger(data.dashboards) ||
      data.dashboards < 0 ||
      !Number.isSafeInteger(data.repositories) ||
      data.repositories < 0 ||
      data.repositories > data.dashboards
    )
      return;
    $('dashboardCount').textContent = data.dashboards.toLocaleString();
    $('repositoryCount').textContent = data.repositories.toLocaleString();
    $('publicStats').hidden = false;
  } catch {
    // Never display fabricated numbers if the metrics endpoint is unavailable.
  } finally {
    $('statsSkeleton').hidden = true;
  }
}
async function connect() {
  const oauthError = new URLSearchParams(location.search).get('oauth_error');
  if (oauthError) {
    const provider =
      new URLSearchParams(location.search).get('provider') === 'discord' ? 'Discord' : 'GitHub';
    $('status').textContent = provider + ' authorization was cancelled or denied.';
    history.replaceState({}, '', location.pathname);
  }
  hostedTarget = await findHostedTarget();
  if (hostedTarget) {
    $('hostedSetup').href = hostedTarget.href;
    $('hostedSetup').hidden = false;
    if (!explicitManual) {
      manualMode = false;
      $('status').textContent = 'Opening the secure hosted setup wizard…';
      preview();
      location.replace(hostedTarget.href);
      return;
    }
    setupReady = true;
    manualMode = true;
    $('status').textContent =
      'Manual setup selected. Automatic setup is available on the hosted service.';
    preview();
    return;
  }
  try {
    session = await request('/api/status');
    if (!session.oauth) throw Error('OAuth not configured');
    void loadPublicStats();
    if (session.appInstallUrl) {
      $('installApp').href = session.appInstallUrl;
      $('installApp').hidden = false;
      $('refreshRepos').hidden = false;
    }
    $('status').textContent =
      'GitHub: ' +
      (session.github ? 'connected' : 'not connected') +
      ' · Discord: ' +
      (session.discord ? 'channel selected' : 'not connected');
    $('github').disabled = false;
    $('githubExisting').disabled = false;
    $('github').textContent = 'Connect GitHub';
    $('githubDisconnect').onclick = async () => {
      if (!session?.csrf || installing || installationComplete) return;
      $('githubDisconnect').disabled = true;
      try {
        await request('/api/disconnect', {
          method: 'POST',
          headers: { 'X-CSRF-Token': session.csrf },
        });
        try {
          sessionStorage.removeItem('gitmetrics-wizard-draft-v1');
        } catch {}
        location.reload();
      } catch (error) {
        $('status').textContent = 'Could not disconnect: ' + error.message;
        $('githubDisconnect').disabled = false;
      }
    };
    $('githubExisting').onclick = () => {
      saveDraft();
      location.assign('/oauth/github/start?csrf=' + encodeURIComponent(session.csrf));
    };
    for (const key of ['github', 'discord']) {
      $(key).onclick = () => {
        saveDraft();
        location.assign(
          '/oauth/' +
            key +
            (key === 'github' ? '/install?csrf=' : '/start?csrf=') +
            encodeURIComponent(session.csrf),
        );
      };
    }
    setupReady = true;
    preview();
    if (session.github) await loadRepos();
  } catch (e) {
    $('status').textContent = session?.oauth
      ? 'Could not load repositories: ' + e.message
      : 'Automatic setup is unavailable here. Choose manual setup to continue without connecting accounts.';
  }
  setupReady = true;
  preview();
}
$('install').onclick = async () => {
  if (
    !setupConnected() ||
    unlockedStep < 4 ||
    installing ||
    installationComplete ||
    !automaticMode()
  )
    return;
  try {
    const c = valid(config());
    if (c.repositories.length !== 1 || c.mode !== 'combined')
      throw Error(
        'Automatic install supports a single repository. Use manual setup for multiple repositories.',
      );
    const messageId = existingDashboard ? '' : $('existingMessageId').value.trim();
    if (messageId && !/^\d{15,22}$/.test(messageId))
      throw Error('Enter a valid Discord message ID or leave it blank');
    const replaceMissing = movingDashboard && $('replaceMissing').checked;
    const currentMessageLink = movingDashboard ? $('currentMessageLink').value.trim() : '';
    if (
      movingDashboard &&
      !replaceMissing &&
      !existingDashboard?.destinationKnown &&
      !currentMessageLink
    )
      throw Error('Paste the current dashboard’s Discord message link to verify its channel.');
    const prompt = existingDashboard
      ? (movingDashboard
          ? 'Create a replacement message in the selected Discord channel and update the dashboard in '
          : 'Save these settings to the existing dashboard workflow in ') +
        c.repositories[0].name +
        (movingDashboard
          ? replaceMissing
            ? '? Continue only if the previous message is gone.'
            : '? The previous Discord message will remain if the channel changes.'
          : '? The existing Discord message and webhook will be kept.')
      : 'Install a new workflow and secret on ' +
        c.repositories[0].name +
        (messageId
          ? ' and reuse the selected Discord message?'
          : ' and create a Discord dashboard message?');
    if (!confirm(prompt)) return;
    installing = true;
    preview();
    $('result').textContent = existingDashboard
      ? 'Saving dashboard changes to GitHub…'
      : 'Creating your Discord message and GitHub workflow…';
    const editing = existingDashboard;
    const r = await request(editing ? '/api/dashboard' : '/api/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf },
      body: JSON.stringify({
        repository: c.repositories[0].name,
        ...(editing ? { sha: editing.sha, dashboardId: editing.id, move: movingDashboard } : {}),
        ...(editing && movingDashboard ? { replaceMissing, currentMessageLink } : {}),
        config: c,
        ...(messageId ? { messageId } : {}),
        minutes: Number($('minutes').value),
      }),
    });
    $('result').textContent = editing
      ? 'Settings saved! GitHub should queue an update. Check the run in '
      : 'Installed! GitHub should queue the first refresh from the installation commit. Check the run in ';
    const a = el('a', r.repository + ' Actions', $('result'));
    a.href = r.actions;
    void loadPublicStats();
    installationComplete = true;
    $('status').textContent = 'Setup complete. Refresh the page to start another dashboard.';
    try {
      sessionStorage.removeItem('gitmetrics-wizard-draft-v1');
    } catch {}
  } catch (e) {
    $('result').textContent = e.message;
  } finally {
    installing = false;
    if (!installationComplete && session?.oauth) {
      $('github').disabled = false;
      $('repoSelect').disabled = !accessibleRepos.length;
      $('repoTrigger').disabled = !accessibleRepos.length;
      $('repoAccessOptions').hidden = !session?.appInstallUrl;
      $('repoAccessOptions').open = accessibleRepos.length === 0;
      $('refreshRepos').disabled = false;
    }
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
      '      - uses: Arniox/GitMetrics@v0.3.1',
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
window.dispatchEvent(new Event('gitmetrics-started'));
connect();
