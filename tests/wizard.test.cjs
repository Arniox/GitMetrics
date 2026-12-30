const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const html = readFileSync(resolve(__dirname, '../docs/index.html'), 'utf8');
const js = readFileSync(resolve(__dirname, '../docs/app.js'), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function pageFor(t, status = { oauth: false }, draft = null, fallback = false, options = {}) {
  const console = new VirtualConsole();
  const navigationErrors = [];
  console.on('jsdomError', (error) => navigationErrors.push(error.message));
  const dom = new JSDOM(html, {
    url: options.url || 'https://setup.example.test/',
    runScripts: 'outside-only',
    virtualConsole: console,
  });
  t.after(() => dom.window.close());
  const { window } = dom;
  const original = window.Intl.DateTimeFormat;
  window.Intl.DateTimeFormat = function (locales, options) {
    return new original(locales, options || { timeZone: 'Pacific/Auckland' });
  };
  if (fallback) window.Intl.supportedValuesOf = undefined;
  if (draft) window.sessionStorage.setItem('gitmetrics-wizard-draft-v1', draft);
  const posts = [];
  const requests = [];
  window.confirm = () => true;
  window.fetch = async (url, requestOptions) => {
    const path = new URL(url, window.location.href).pathname;
    requests.push(path);
    if (options.waitFor) await options.waitFor(path, requestOptions);
    if (path.endsWith('/hosted.json'))
      return { ok: true, json: async () => ({ url: options.hosted || '' }) };
    const payload = {
      '/api/status': status,
      '/api/dashboard': options.dashboard ?? { exists: false },
      '/api/dashboards': {
        dashboards:
          options.dashboards ??
          (options.dashboard?.exists ? [{ id: '', title: 'Dashboard original' }] : []),
      },
      '/api/disconnect': { ok: true },
      '/api/public-stats': options.stats,
      '/api/repos': options.repos ?? [{ name: 'example/repo', private: true, branch: 'main' }],
      '/api/branches': { branches: ['main', 'feature/one', 'release'], defaultBranch: 'main' },
      '/hosted.json': { url: '' },
      '/api/install': {
        repository: 'example/repo',
        actions: 'https://github.com/example/repo/actions',
      },
    }[path];
    if (
      path === '/api/install' ||
      (path === '/api/dashboard' && requestOptions?.method === 'POST')
    ) {
      posts.push(JSON.parse(requestOptions.body));
      if (path === '/api/dashboard')
        return {
          ok: true,
          json: async () => ({
            repository: 'example/repo',
            actions: 'https://github.com/example/repo/actions',
          }),
        };
    }
    return { ok: payload !== undefined, json: async () => payload };
  };
  window.eval(js);
  await tick();
  const $ = (id) => window.document.getElementById(id);
  const input = (el, value) => {
    if (el.type === 'checkbox') el.checked = value;
    else el.value = value;
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
    el.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  return { window, $, input, posts, requests, navigationErrors };
}
test('timezone auto-detects and selects UTC or local zone, including enumeration fallback', async (t) => {
  for (const fallback of [false, true]) {
    const page = await pageFor(t, { oauth: false }, null, fallback);
    page.$('manualMode').click();
    page.input(page.$('repos'), 'example/repo');
    const { $, input } = page;
    assert.equal($('timezone').value, 'Pacific/Auckland');
    assert.equal($('timezone').tagName, 'SELECT');
    input($('timezone'), 'UTC');
    assert.match($('preview').textContent, /Preview time:.*UTC/);
    input($('timezone'), 'Pacific/Auckland');
    assert.match($('preview').textContent, /Preview time:.*Pacific\/Auckland/);
  }
});
test('dependent options enable their widgets and update the preview', async (t) => {
  const page = await pageFor(t);
  page.$('manualMode').click();
  page.input(page.$('repos'), 'example/repo');
  const { $, input } = page;
  const recent = $('sections').querySelector('input[value=recent]');
  const heat = $('sections').querySelector('input[value=heatmap]');
  input(recent, false);
  input(heat, false);
  assert.equal($('preview').querySelectorAll('.commit').length, 0);
  assert.equal($('preview').querySelectorAll('.cell').length, 0);
  input($('messages'), true);
  assert.equal(recent.checked, true);
  assert.match($('preview').textContent, /Improve rendering pipeline/);
  input($('messages'), false);
  assert.doesNotMatch($('preview').textContent, /Improve rendering pipeline/);
  input($('weeks'), '4');
  assert.equal(heat.checked, true);
  assert.equal($('preview').querySelectorAll('.cell').length, 28);
  assert.match($('preview').textContent, /4 weeks/);
  input($('weeks'), '26');
  assert.equal($('preview').querySelectorAll('.cell').length, 182);
  input(heat, false);
  assert.equal($('preview').querySelectorAll('.cell').length, 0);
});
test('automatic setup gates GitHub, repo, branches and Discord; restores draft and submits optional ID', async (t) => {
  const status = {
    oauth: true,
    github: false,
    discord: false,
    csrf: 'test',
    appInstallUrl: 'https://github.com/apps/example/installations/new',
  };
  const signedOut = await pageFor(t, status);
  assert.equal(signedOut.$('repoStep').hidden, true);
  assert.equal(signedOut.$('discordStep').hidden, true);
  assert.equal(signedOut.$('manualFields').hidden, true);
  for (const id of ['widgetsStep', 'appearanceStep', 'installStep'])
    assert.equal(signedOut.$(id).hidden, true);
  assert.equal(signedOut.$('previewPanel').hidden, true);
  const signedIn = await pageFor(t, { ...status, github: true });
  const { $, input, window } = signedIn;
  assert.equal($('repoStep').hidden, false);
  assert.equal($('discordStep').hidden, true);
  input($('repoSelect'), 'example/repo');
  await tick();
  assert.equal($('branchOptions').querySelector('input[value=main]').checked, true);
  input($('branchOptions').querySelector('input[value="feature/one"]'), true);
  assert.equal($('discordStep').hidden, false);
  assert.equal($('messageStep').hidden, true);
  assert.equal($('widgetsStep').hidden, true);
  input($('title'), 'Saved draft');
  const connected = await pageFor(
    t,
    { ...status, github: true, discord: true },
    window.sessionStorage.getItem('gitmetrics-wizard-draft-v1'),
  );
  assert.equal(connected.$('messageStep').hidden, false);
  assert.equal(connected.$('previewPanel').hidden, false);
  assert.match(connected.$('discord').textContent, /Reconnect Discord/);
  assert.equal(connected.$('title').value, 'Saved draft');
  assert.equal(
    connected.$('branchOptions').querySelector('input[value="feature/one"]').checked,
    true,
  );
  assert.equal(connected.$('widgetsStep').hidden, false);
  assert.equal(connected.$('appearanceStep').hidden, true);
  assert.equal(connected.$('installStep').hidden, true);
  connected.$('continueAppearance').click();
  assert.equal(connected.$('appearanceStep').hidden, false);
  assert.equal(connected.$('installStep').hidden, true);
  connected.$('continueInstall').click();
  assert.equal(connected.$('installStep').hidden, false);
  assert.equal(connected.$('install').disabled, false);
  connected.input(connected.$('existingMessageId'), '123456789012345678');
  await connected.$('install').onclick();
  assert.deepEqual(connected.posts[0].config.repositories, [
    { name: 'example/repo', branches: ['main', 'feature/one'] },
  ]);
  assert.equal(connected.posts[0].messageId, '123456789012345678');
  assert.equal(connected.$('installStep').hidden, false);
  assert.match(connected.$('result').textContent, /Installed!/);
  assert.equal(connected.$('install').disabled, true);
});

test('blank message ID creates a dashboard; invalid message ID does not submit', async (t) => {
  const { $, input, posts } = await pageFor(t, {
    oauth: true,
    github: true,
    discord: true,
    csrf: 'test',
  });
  input($('repoSelect'), 'example/repo');
  await tick();
  $('continueAppearance').click();
  $('continueInstall').click();
  input($('existingMessageId'), 'not-an-id');
  await $('install').onclick();
  assert.equal(posts.length, 0);
  assert.match($('result').textContent, /valid Discord message ID/);
  input($('existingMessageId'), '');
  await $('install').onclick();
  assert.equal(posts.length, 1);
  assert.equal(Object.hasOwn(posts[0], 'messageId'), false);
});

test('public Pages forwards to the configured Worker and hides manual controls', async (t) => {
  const origin = 'https://gitmetrics-setup.gitmetrics.workers.dev';
  const { $, requests, navigationErrors } = await pageFor(t, { oauth: false }, null, false, {
    url: 'https://arniox.github.io/GitMetrics/',
    hosted: origin,
  });
  assert.equal($('hostedSetup').href, origin + '/');
  assert.equal($('hostedSetup').hidden, false);
  assert.match($('status').textContent, /Opening the secure hosted setup wizard/);
  assert.equal($('manualFields').hidden, true);
  assert.equal($('modeField').hidden, true);
  assert.equal($('download').hidden, true);
  assert.equal($('manualInstructions').hidden, true);
  assert.deepEqual(requests, ['/GitMetrics/hosted.json']);
  assert.ok(navigationErrors.some((message) => /navigation/.test(message)));
});
test('manual setup is an explicit choice, including Pages manual URL', async (t) => {
  const origin = 'https://gitmetrics-setup.gitmetrics.workers.dev';
  const offline = await pageFor(t);
  assert.equal(offline.$('manualFields').hidden, true);
  offline.$('manualMode').click();
  offline.input(offline.$('repos'), 'example/repo');
  assert.equal(offline.$('manualFields').hidden, false);
  assert.equal(offline.$('widgetsStep').hidden, false);
  assert.equal(offline.$('appearanceStep').hidden, true);
  offline.$('continueAppearance').click();
  offline.$('continueInstall').click();
  assert.equal(offline.$('installStep').hidden, false);
  assert.equal(offline.$('modeField').hidden, false);
  assert.equal(offline.$('download').hidden, false);
  const pages = await pageFor(t, { oauth: false }, null, false, {
    url: 'https://arniox.github.io/GitMetrics/?manual=1',
    hosted: origin,
  });
  assert.equal(pages.$('manualFields').hidden, false);
  assert.equal(pages.$('automatic').hidden, true);
  pages.input(pages.$('repos'), 'example/repo');
});
test('Worker does not redirect to itself; sign-in is available and manual fields stay hidden', async (t) => {
  const origin = 'https://gitmetrics-setup.gitmetrics.workers.dev';
  const { $, requests, navigationErrors } = await pageFor(
    t,
    {
      oauth: true,
      github: false,
      discord: false,
    },
    null,
    false,
    { url: origin + '/', hosted: origin },
  );
  assert.equal($('automatic').hidden, false);
  assert.equal($('github').disabled, false);
  assert.equal($('manualFields').hidden, true);
  assert.equal($('modeField').hidden, true);
  assert.equal($('download').hidden, true);
  assert.equal($('discordStep').hidden, true);
  assert.deepEqual(requests, ['/hosted.json', '/api/status', '/api/public-stats']);
  assert.equal(navigationErrors.length, 0);
});

test('public installation counters render only valid server-provided numbers', async (t) => {
  const status = { oauth: true, github: false, discord: false };
  const real = await pageFor(t, status, null, false, {
    stats: { dashboards: 42, repositories: 31 },
  });
  assert.equal(real.$('publicStats').hidden, false);
  assert.equal(real.$('dashboardCount').textContent, '42');
  assert.equal(real.$('repositoryCount').textContent, '31');
  const empty = await pageFor(t, status, null, false, {
    stats: { dashboards: 0, repositories: 0 },
  });
  assert.equal(empty.$('dashboardCount').textContent, '0');
  assert.equal(empty.$('publicStats').hidden, false);
  for (const stats of [
    undefined,
    { dashboards: 0, repositories: 2 },
    { dashboards: '12', repositories: 3 },
  ]) {
    const bad = await pageFor(t, status, null, false, { stats });
    assert.equal(bad.$('publicStats').hidden, true);
  }
});

test('later steps disappear if repository/branch readiness is lost, and retain draft on reload', async (t) => {
  const status = { oauth: true, github: true, discord: true, csrf: 'fixture' };
  const first = await pageFor(t, status);
  const { $, input, window } = first;
  assert.equal($('widgetsStep').hidden, true);
  input($('repoSelect'), 'example/repo');
  await tick();
  assert.equal($('widgetsStep').hidden, false);
  $('continueAppearance').click();
  $('continueInstall').click();
  assert.equal($('installStep').hidden, false);
  const draft = window.sessionStorage.getItem('gitmetrics-wizard-draft-v1');
  const restored = await pageFor(t, status, draft);
  assert.equal(restored.$('installStep').hidden, false);
  restored.input(restored.$('branchOptions').querySelector('input[value=main]'), false);
  assert.equal(restored.$('widgetsStep').hidden, true);
  assert.equal(restored.$('appearanceStep').hidden, true);
  assert.equal(restored.$('installStep').hidden, true);
  assert.equal(restored.$('previewPanel').hidden, true);
  assert.equal(restored.$('install').disabled, true);
  restored.input(restored.$('branchOptions').querySelector('input[value=main]'), true);
  assert.equal(restored.$('installStep').hidden, false);
  restored.input(restored.$('repoSelect'), '');
  await tick();
  assert.equal(restored.$('widgetsStep').hidden, true);
  assert.equal(restored.$('installStep').hidden, true);
  assert.equal(restored.$('install').disabled, true);
});

test('startup watchdog displays a recovery path if the wizard script fails, but not after success', (t) => {
  const startup = readFileSync(resolve(__dirname, '../docs/startup.js'), 'utf8');
  for (const success of [false, true]) {
    const dom = new JSDOM(html, { url: 'https://setup.example.test/', runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    let timeout;
    dom.window.setTimeout = (handler) => {
      timeout = handler;
      return 1;
    };
    dom.window.eval(startup);
    if (success) dom.window.dispatchEvent(new dom.window.Event('gitmetrics-started'));
    timeout();
    assert.equal(dom.window.document.getElementById('startupFallback').hidden, success);
    assert.equal(dom.window.document.getElementById('previewPanel').hidden, true);
    if (!success)
      assert.match(dom.window.document.getElementById('status').textContent, /could not start/);
  }
});

test('connected GitHub prioritizes repository access and refreshes when returning from GitHub', async (t) => {
  const options = { repos: [] };
  const page = await pageFor(
    t,
    {
      oauth: true,
      github: true,
      discord: false,
      csrf: 'fixture',
      appInstallUrl: 'https://github.com/apps/example/installations/new',
    },
    null,
    false,
    options,
  );
  const { $, window, requests } = page;
  assert.equal($('githubConnectStep').hidden, true);
  assert.equal($('githubAccountOptions').hidden, false);
  assert.equal($('githubAccountOptions').open, false);
  assert.match($('installApp').textContent, /Manage repositories/);
  assert.match($('repoAccessHelp').textContent, /Choose which repositories/);
  assert.equal($('repoAccessOptions').open, true);
  assert.equal($('repoSelect').disabled, true);
  assert.match($('repoHint').textContent, /No repositories/);
  $('installApp').dispatchEvent(
    new window.MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  options.repos = [{ name: 'example/repo', private: true, branch: 'main' }];
  window.dispatchEvent(new window.Event('focus'));
  await tick();
  assert.equal($('repoSelect').disabled, false);
  assert.equal($('repoAccessOptions').open, false);
  assert.ok([...$('repoSelect').options].some((option) => option.value === 'example/repo'));
  assert.equal(requests.filter((path) => path === '/api/repos').length, 2);
});

test('new and existing GitHub installations use separate connection routes', async (t) => {
  const page = await pageFor(t, { oauth: true, github: false, discord: false, csrf: 'test' });
  assert.equal(page.$('github').disabled, false);
  assert.equal(page.$('githubExisting').disabled, false);
  assert.equal(page.$('githubConnectStep').hidden, false);
  page.$('github').click();
  assert.ok(page.navigationErrors.some((error) => /navigation/.test(error)));
});

test('repository search filters case-insensitively and preserves selection', async (t) => {
  const options = {
    repos: [
      { name: 'zebra/Zoo', branch: 'main' },
      { name: 'Alpha/apricot', branch: 'main' },
      { name: 'alpha/Beta', branch: 'main' },
    ],
  };
  const page = await pageFor(
    t,
    { oauth: true, github: true, discord: false, csrf: 'fixture' },
    null,
    false,
    options,
  );
  const { $, input } = page;
  const values = () => [...$('repoSelect').options].map((option) => option.value);
  assert.deepEqual(values(), ['', 'Alpha/apricot', 'alpha/Beta', 'zebra/Zoo']);
  input($('repoSelect'), 'alpha/Beta');
  await tick();
  input($('repoSearch'), 'ZOO');
  assert.equal($('repoSelect').value, 'alpha/Beta');
  assert.deepEqual(values(), ['', 'alpha/Beta', 'zebra/Zoo']);
  input($('repoSearch'), 'missing');
  assert.match($('repoHint').textContent, /No repositories match/);
  assert.equal($('repoSelect').value, 'alpha/Beta');
  input($('repoSearch'), '');
  assert.equal($('repoSelect').value, 'alpha/Beta');
});

test('disconnect calls the session endpoint and clears the local draft', async (t) => {
  const page = await pageFor(t, { oauth: true, github: true, discord: false, csrf: 'fixture' });
  page.input(page.$('title'), 'A draft');
  assert.ok(page.window.sessionStorage.getItem('gitmetrics-wizard-draft-v1'));
  await page.$('githubDisconnect').onclick();
  assert.equal(page.requests.at(-1), '/api/disconnect');
  assert.equal(page.window.sessionStorage.getItem('gitmetrics-wizard-draft-v1'), null);
});

test('repository popup searches inside dropdown and supports keyboard selection and escape', async (t) => {
  const page = await pageFor(
    t,
    { oauth: true, github: true, discord: false, csrf: 'x' },
    null,
    false,
    {
      repos: [
        { name: 'Zed/one', branch: 'main' },
        { name: 'Alpha/two', branch: 'main' },
      ],
    },
  );
  const { $, input, window } = page;
  assert.equal($('repoPopup').hidden, true);
  $('repoTrigger').click();
  assert.equal($('repoPopup').hidden, false);
  assert.equal($('repoTrigger').getAttribute('aria-expanded'), 'true');
  assert.equal(window.document.activeElement, $('repoSearch'));
  input($('repoSearch'), 'TWO');
  assert.equal($('repoOptions').querySelectorAll('button').length, 1);
  $('repoSearch').dispatchEvent(
    new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
  );
  assert.equal(window.document.activeElement.textContent, 'Alpha/two');
  window.document.activeElement.click();
  await tick();
  assert.equal($('repoSelect').value, 'Alpha/two');
  assert.equal($('repoTriggerText').textContent, 'Alpha/two');
  assert.equal($('repoPopup').hidden, true);
  $('repoTrigger').click();
  $('repoSearch').dispatchEvent(
    new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  assert.equal($('repoPopup').hidden, true);
  assert.equal(window.document.activeElement, $('repoTrigger'));
});

test('repository options are grouped by visibility and filtered within groups', async (t) => {
  const repos = [
    { name: 'zeta/private', private: true, branch: 'main' },
    { name: 'beta/public', private: false, branch: 'main' },
    { name: 'alpha/private', private: true, branch: 'main' },
    { name: 'alpha/public', private: false, branch: 'main' },
  ];
  const page = await pageFor(
    t,
    { oauth: true, github: true, discord: false, csrf: 'x' },
    null,
    false,
    { repos },
  );
  const { $, input } = page;
  $('repoTrigger').click();
  const groups = () => [...$('repoOptions').querySelectorAll('[role=group]')];
  assert.deepEqual(
    groups().map((g) => g.getAttribute('aria-label')),
    ['Public repositories', 'Private repositories'],
  );
  assert.deepEqual(
    [...groups()[0].querySelectorAll('button')].map((b) => b.textContent),
    ['alpha/public', 'beta/public'],
  );
  assert.deepEqual(
    [...groups()[1].querySelectorAll('button')].map((b) => b.textContent),
    ['alpha/private', 'zeta/private'],
  );
  input($('repoSearch'), 'zeta');
  assert.deepEqual(
    groups().map((g) => g.getAttribute('aria-label')),
    ['Private repositories'],
  );
  assert.equal(groups()[0].querySelector('button').textContent, 'zeta/private');
  input($('repoSearch'), 'nothing');
  assert.equal(groups().length, 0);
  assert.equal($('repoEmpty').hidden, false);
});

test('Discord image-only choice survives redirect and is included in installation configuration', async (t) => {
  const status = { oauth: true, github: true, discord: true, csrf: 'test' };
  const page = await pageFor(t, status);
  page.input(page.$('repoSelect'), 'example/repo');
  await tick();
  page.$('continueAppearance').click();
  page.input(page.$('discordDisplay'), 'image');
  page.input(page.$('imageWidth'), '3072');
  const restored = await pageFor(
    t,
    status,
    page.window.sessionStorage.getItem('gitmetrics-wizard-draft-v1'),
  );
  assert.equal(restored.$('discordDisplay').value, 'image');
  assert.equal(restored.$('imageWidth').value, '3072');
  restored.$('continueInstall').click();
  await restored.$('install').onclick();
  assert.equal(restored.posts[0].config.discordDisplay, 'image');
  assert.equal(restored.posts[0].config.imageWidth, 3072);
  assert.match(restored.$('result').textContent, /first refresh/);
});

test('existing dashboard is detected and settings load without reconnecting Discord', async (t) => {
  const existing = {
    exists: true,
    sha: 'a'.repeat(40),
    minutes: 30,
    config: {
      repositories: [{ name: 'example/repo', branches: ['main'] }],
      timezone: 'Pacific/Auckland',
      theme: 'dark',
      periods: [1, 7, 30],
      metrics: ['commits', 'added', 'deleted', 'net'],
      sections: ['stats', 'chart'],
      discordDisplay: 'image',
      imageWidth: 1536,
      showCommitMessages: true,
      heatmapWeeks: 9,
      mode: 'combined',
    },
  };
  const page = await pageFor(
    t,
    { oauth: true, github: true, discord: false, csrf: 'test' },
    null,
    false,
    { dashboard: existing },
  );
  page.input(page.$('repoSelect'), 'example/repo');
  await tick();
  await tick();
  assert.match(page.$('dashboardStatus').textContent, /Existing dashboard found/);
  assert.equal(page.$('discordStep').hidden, true);
  assert.equal(page.$('widgetsStep').hidden, false);
  assert.equal(page.$('discordDisplay').value, 'image');
  assert.equal(page.$('imageWidth').value, '1536');
  assert.equal(page.$('weeks').value, '9');
  assert.equal(page.$('metrics').querySelector('input[value=deleted]').checked, true);
  page.$('continueAppearance').click();
  page.$('continueInstall').click();
  assert.match(page.$('install').textContent, /Save dashboard changes/);
  await page.$('install').onclick();
  assert.equal(page.posts[0].sha, 'a'.repeat(40));
  assert.equal(page.posts[0].config.discordDisplay, 'image');
  assert.ok(page.posts[0].config.metrics.includes('deleted'));
  assert.equal('messageId' in page.posts[0], false);
});

test('multiple dashboards can be selected and a new dashboard started', async (t) => {
  const existing = {
    exists: true,
    sha: 'a'.repeat(40),
    minutes: 30,
    config: {
      repositories: [{ name: 'example/repo', branches: ['main'] }],
      mode: 'combined',
    },
  };
  const page = await pageFor(
    t,
    { oauth: true, github: true, discord: false, csrf: 'test' },
    null,
    false,
    {
      dashboard: existing,
      dashboards: [
        { id: '', title: 'Original' },
        { id: '0123456789abcdef', title: 'Second' },
      ],
    },
  );
  page.input(page.$('repoSelect'), 'example/repo');
  await tick();
  await tick();
  assert.equal(page.$('dashboardSelect').options.length, 3);
  assert.equal(page.$('dashboardSelect').value, '__legacy');
  page.input(page.$('dashboardSelect'), '0123456789abcdef');
  await tick();
  await tick();
  assert.match(page.$('dashboardStatus').textContent, /Existing dashboard found/);
  assert.equal(page.$('moveDashboard').hidden, false);
  page.input(page.$('dashboardSelect'), '__new');
  await tick();
  await tick();
  assert.match(page.$('dashboardStatus').textContent, /Connect Discord/);
  assert.equal(page.$('discordStep').hidden, false);
});

test('moving a dashboard restores selected dashboard and requires selecting Discord', async (t) => {
  const existing = {
    exists: true,
    sha: 'a'.repeat(40),
    minutes: 30,
    config: {
      repositories: [{ name: 'example/repo', branches: ['main'] }],
      mode: 'combined',
    },
  };
  const options = {
    dashboard: existing,
    dashboards: [{ id: '0123456789abcdef', title: 'Dashboard' }],
  };
  const page = await pageFor(
    t,
    { oauth: true, github: true, discord: false, csrf: 'test' },
    null,
    false,
    options,
  );
  page.input(page.$('repoSelect'), 'example/repo');
  await tick();
  await tick();
  page.$('moveDashboard').click();
  assert.equal(page.$('discordStep').hidden, false);
  assert.equal(page.$('widgetsStep').hidden, true);
  const draft = page.window.sessionStorage.getItem('gitmetrics-wizard-draft-v1');
  const back = await pageFor(
    t,
    { oauth: true, github: true, discord: true, csrf: 'test' },
    draft,
    false,
    { ...options, url: 'https://setup.example.test/?connected=discord' },
  );
  await tick();
  await tick();
  assert.equal(back.$('dashboardSelect').value, '0123456789abcdef');
  assert.equal(back.$('widgetsStep').hidden, false);
  back.$('continueAppearance').click();
  back.$('continueInstall').click();
  assert.equal(back.$('currentMessageField').hidden, false);
  await back.$('install').onclick();
  assert.equal(back.posts.length, 0);
  assert.match(back.$('result').textContent, /message link/);
  back.input(back.$('replaceMissing'), true);
  assert.equal(back.$('currentMessageField').hidden, true);
  back.input(back.$('replaceMissing'), false);
  const link =
    'https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333';
  back.input(back.$('currentMessageLink'), link);
  await back.$('install').onclick();
  assert.equal(back.posts[0].move, true);
  assert.equal(back.posts[0].replaceMissing, false);
  assert.equal(back.posts[0].currentMessageLink, link);
  assert.equal(back.posts[0].dashboardId, '0123456789abcdef');
});

test('loading skeletons follow asynchronous operations and clear on success or failure', async (t) => {
  const gates = new Map();
  for (const path of [
    '/api/status',
    '/api/repos',
    '/api/dashboards',
    '/api/branches',
    '/api/install',
  ]) {
    let release;
    const promise = new Promise((resolve) => {
      release = resolve;
    });
    gates.set(path, { promise, release });
  }
  const page = await pageFor(
    t,
    { oauth: true, github: true, discord: true, csrf: 'test' },
    null,
    false,
    { waitFor: (path) => gates.get(path)?.promise },
  );
  assert.equal(page.$('startupSkeleton').hidden, false);
  gates.get('/api/status').release();
  await tick();
  assert.equal(page.$('startupSkeleton').hidden, true);
  assert.equal(page.$('repoSkeleton').hidden, false);
  assert.equal(page.$('repoTrigger').disabled, true);
  gates.get('/api/repos').release();
  await tick();
  await tick();
  assert.equal(page.$('repoSkeleton').hidden, true);
  page.input(page.$('repoSelect'), 'example/repo');
  await tick();
  assert.equal(page.$('dashboardSkeleton').hidden, false);
  assert.equal(page.$('previewPanel').hidden, true);
  gates.get('/api/dashboards').release();
  await tick();
  assert.equal(page.$('dashboardSkeleton').hidden, true);
  assert.equal(page.$('branchSkeleton').hidden, false);
  assert.equal(page.$('branchFilter').disabled, true);
  gates.get('/api/branches').release();
  await tick();
  assert.equal(page.$('branchSkeleton').hidden, true);
  assert.equal(page.$('branchFilter').disabled, false);
  page.$('continueAppearance').click();
  page.$('continueInstall').click();
  const pending = page.$('install').onclick();
  await tick();
  assert.equal(page.$('installSkeleton').hidden, false);
  assert.equal(page.$('install').disabled, true);
  gates.get('/api/install').release();
  await pending;
  assert.equal(page.$('installSkeleton').hidden, true);
  assert.match(page.$('result').textContent, /Installed/);
  const failed = await pageFor(
    t,
    { oauth: true, github: true, discord: false, csrf: 'test' },
    null,
    false,
    {
      waitFor: (path) => {
        if (path === '/api/dashboards') throw Error('offline');
      },
    },
  );
  failed.input(failed.$('repoSelect'), 'example/repo');
  await tick();
  assert.equal(failed.$('dashboardSkeleton').hidden, true);
  assert.match(failed.$('dashboardStatus').textContent, /offline/);
});

test('manual workflow download pins the published GitMetrics release', async (t) => {
  const page = await pageFor(t);
  const { window, $, input } = page;
  $('manualMode').click();
  input($('repos'), 'example/repo');
  input($('ids'), '123456789012345678');
  window.TextEncoder = TextEncoder;
  let downloaded;
  window.URL.createObjectURL = (blob) => {
    downloaded = blob;
    return 'blob:gitmetrics-test';
  };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = () => {};
  $('download').click();
  assert.equal($('result').textContent, 'Workflow downloaded.');
  assert.ok(downloaded);
  const yaml = await new Promise((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(downloaded);
  });
  assert.match(yaml, /Arniox\/GitMetrics@v0\.3\.1/);
});
