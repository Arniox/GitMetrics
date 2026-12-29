const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { JSDOM } = require('jsdom');

const html = readFileSync(resolve(__dirname, '../docs/index.html'), 'utf8');
const js = readFileSync(resolve(__dirname, '../docs/app.js'), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function pageFor(t, status = { oauth: false }, draft = null, fallback = false) {
  const dom = new JSDOM(html, { url: 'https://setup.example.test/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const original = window.Intl.DateTimeFormat;
  window.Intl.DateTimeFormat = function (locales, options) {
    return new original(locales, options || { timeZone: 'Pacific/Auckland' });
  };
  if (fallback) window.Intl.supportedValuesOf = undefined;
  if (draft) window.sessionStorage.setItem('gitmetrics-wizard-draft-v1', draft);
  const posts = [];
  window.confirm = () => true;
  window.fetch = async (url, options) => {
    const path = new URL(url, window.location.href).pathname;
    const payload = {
      '/api/status': status,
      '/api/repos': [{ name: 'example/repo', private: true, branch: 'main' }],
      '/api/branches': { branches: ['main', 'feature/one', 'release'], defaultBranch: 'main' },
      '/hosted.json': { url: '' },
      '/api/install': {
        repository: 'example/repo',
        actions: 'https://github.com/example/repo/actions',
      },
    }[path];
    if (path === '/api/install') posts.push(JSON.parse(options.body));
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
  return { window, $, input, posts };
}
test('timezone auto-detects and selects UTC or local zone, including enumeration fallback', async (t) => {
  for (const fallback of [false, true]) {
    const { $, input } = await pageFor(t, { oauth: false }, null, fallback);
    assert.equal($('timezone').value, 'Pacific/Auckland');
    assert.equal($('timezone').tagName, 'SELECT');
    input($('timezone'), 'UTC');
    assert.match($('preview').textContent, /Preview time:.*UTC/);
    input($('timezone'), 'Pacific/Auckland');
    assert.match($('preview').textContent, /Preview time:.*Pacific\/Auckland/);
  }
});
test('dependent options enable their widgets and update the preview', async (t) => {
  const { $, input } = await pageFor(t);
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
  input($('title'), 'Saved draft');
  const connected = await pageFor(
    t,
    { ...status, github: true, discord: true },
    window.sessionStorage.getItem('gitmetrics-wizard-draft-v1'),
  );
  assert.equal(connected.$('messageStep').hidden, false);
  assert.equal(connected.$('title').value, 'Saved draft');
  assert.equal(
    connected.$('branchOptions').querySelector('input[value="feature/one"]').checked,
    true,
  );
  connected.input(connected.$('existingMessageId'), '123456789012345678');
  await connected.$('install').onclick();
  assert.deepEqual(connected.posts[0].config.repositories, [
    { name: 'example/repo', branches: ['main', 'feature/one'] },
  ]);
  assert.equal(connected.posts[0].messageId, '123456789012345678');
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
  input($('existingMessageId'), 'not-an-id');
  await $('install').onclick();
  assert.equal(posts.length, 0);
  assert.match($('result').textContent, /valid Discord message ID/);
  input($('existingMessageId'), '');
  await $('install').onclick();
  assert.equal(posts.length, 1);
  assert.equal(Object.hasOwn(posts[0], 'messageId'), false);
});
