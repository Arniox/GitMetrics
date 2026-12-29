import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { encrypt, digest } from '../src/crypto.ts';

test('real Worker routes start OAuth and enforce CSRF on installation', async (t) => {
  const bundle = await build({
    entryPoints: [new URL('../src/index.ts', import.meta.url).pathname],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    banner: {
      js: `import { createRequire } from 'node:module'; const require = createRequire(${JSON.stringify(import.meta.url)});`,
    },
  });
  const worker = (
    await import(
      'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.text).toString('base64')
    )
  ).default;
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../migrations/0001_sessions.sql', import.meta.url), 'utf8'));
  const db = {
    prepare(query: string) {
      return {
        bind(...params: any[]) {
          return {
            async run() {
              const r = sql.prepare(query).run(...params);
              return { meta: { changes: Number(r.changes) } };
            },
            async first() {
              return sql.prepare(query).get(...params) ?? null;
            },
          };
        },
      };
    },
  };
  const origin = 'https://setup.example.test';
  const env = {
    DB: db,
    PUBLIC_URL: origin,
    GITHUB_CLIENT_ID: 'fixture',
    GITHUB_CLIENT_SECRET: 'fixture',
    GITHUB_APP_SLUG: 'fixture',
    DISCORD_CLIENT_ID: 'fixture',
    DISCORD_CLIENT_SECRET: 'fixture',
    SESSION_KEY: 'a'.repeat(64),
  };
  const status = await worker.fetch(new Request(origin + '/api/status'), env);
  assert.equal(status.status, 200);
  const csrf = (await status.json()).csrf;
  const cookie = status.headers.get('set-cookie')!.split(';')[0];
  const req = (path: string, init: RequestInit = {}) =>
    new Request(origin + path, { ...init, headers: { Cookie: cookie, ...init.headers } });
  const bad = await worker.fetch(req('/oauth/github/start?csrf=wrong'), env);
  assert.equal(bad.status, 400);
  const installStart = await worker.fetch(req('/oauth/github/install?csrf=' + csrf), env);
  assert.equal(installStart.status, 303);
  const installUrl = new URL(installStart.headers.get('location')!);
  assert.equal(installUrl.pathname, '/apps/fixture/installations/new');
  const installState = installUrl.searchParams.get('state');
  assert.ok(installState);
  const rejected = await worker.fetch(req('/oauth/github/callback?state=wrong&code=fixture'), env);
  assert.equal(rejected.status, 400);
  const oldFetch = globalThis.fetch;
  let exchanged = false;
  globalThis.fetch = (async (input: RequestInfo | URL, options?: RequestInit) => {
    if (String(input) === 'https://github.com/login/oauth/access_token') {
      const body = new URLSearchParams(String(options?.body));
      assert.equal(body.has('code_verifier'), false);
      exchanged = true;
      return Response.json({ access_token: 'test-token' });
    }
    if (String(input) === 'https://api.github.com/user') return Response.json({ id: 42 });
    throw Error('Unexpected provider');
  }) as typeof fetch;
  try {
    const callback = await worker.fetch(
      req('/oauth/github/callback?state=' + installState + '&code=fixture'),
      env,
    );
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.get('location'), '/');
    assert.equal(exchanged, true);
    const replay = await worker.fetch(
      req('/oauth/github/callback?state=' + installState + '&code=fixture'),
      env,
    );
    assert.equal(replay.status, 400);
  } finally {
    globalThis.fetch = oldFetch;
  }
  const start = await worker.fetch(req('/oauth/github/start?csrf=' + csrf), env);
  assert.equal(start.status, 303);
  assert.equal(new URL(start.headers.get('location')!).hostname, 'github.com');
  const missing = await worker.fetch(req('/oauth/github/callback?state=wrong&code=fixture'), env);
  assert.equal(missing.status, 400);
  const install = await worker.fetch(
    req('/api/install', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'X-CSRF-Token': csrf },
    }),
    env,
  );
  assert.equal(install.status, 400);
  assert.match((await install.json()).error, /Invalid session/);
  const sid = cookie!.slice(3);
  const sessionId = await digest(sid);
  const blob = await encrypt(env.SESSION_KEY, sessionId, { csrf, github: 'fixture-token' });
  sql.prepare('UPDATE sessions SET blob=? WHERE id=?').run(blob, sessionId);
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const conf = {
    repositories: [{ name: 'owner/repo', branches: ['main'] }],
    metrics: ['commits', 'deleted'],
    mode: 'combined',
  };
  const encoded = Buffer.from(JSON.stringify(conf)).toString('base64');
  const fixture = [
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
    `          config-base64: '${encoded}'`,
    '          webhook: ${{ secrets.GITMETRICS_WEBHOOK }}',
    `          message-ids: '{"combined":"123456789012345678"}'`,
    '          token: ${{ secrets.GITMETRICS_READ_TOKEN || github.token }}',
    '',
  ].join('\n');
  let written: any = null;
  let modified = false;
  globalThis.fetch = (async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = String(input);
    if (url.includes('/contents/.github/workflows/gitmetrics.yml')) {
      if (options?.method === 'PUT') {
        written = JSON.parse(String(options.body));
        return Response.json({});
      }
      const text = modified ? fixture + '# extra\n' : fixture;
      return Response.json({
        sha: 'a'.repeat(40),
        content: Buffer.from(text).toString('base64'),
        encoding: 'base64',
        size: text.length,
      });
    }
    if (url.includes('/user/installations?')) return Response.json({ installations: [{ id: 1 }] });
    if (url.includes('/user/installations/1/repositories'))
      return Response.json({
        repositories: [
          {
            id: 2,
            full_name: 'owner/repo',
            private: false,
            default_branch: 'main',
            permissions: { admin: true },
          },
        ],
      });
    if (url.includes('/repos/owner/repo/branches?'))
      return Response.json([{ name: 'main' }, { name: 'develop' }]);
    throw Error('Unexpected provider URL');
  }) as typeof fetch;
  const branches = await worker.fetch(req('/api/branches?repository=owner%2Frepo'), env);
  assert.equal(branches.status, 200);
  assert.deepEqual(await branches.json(), { branches: ['main', 'develop'], defaultBranch: 'main' });
  const dashboard = await worker.fetch(req('/api/dashboard?repository=owner%2Frepo'), env);
  assert.equal(dashboard.status, 200);
  assert.deepEqual((await dashboard.json()).config, conf);
  const updateBody = {
    repository: 'owner/repo',
    sha: 'a'.repeat(40),
    config: { ...conf, discordDisplay: 'image' },
    minutes: 30,
  };
  const sendUpdate = (body: unknown, requestOrigin = origin) =>
    worker.fetch(
      req('/api/dashboard', {
        method: 'POST',
        headers: {
          Origin: requestOrigin,
          'X-CSRF-Token': csrf,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
      env,
    );
  assert.equal((await sendUpdate(updateBody, 'https://evil.example')).status, 400);
  assert.equal((await sendUpdate({ ...updateBody, sha: 'b'.repeat(40) })).status, 409);
  assert.equal(written, null);
  const okUpdate = await sendUpdate(updateBody);
  assert.equal(okUpdate.status, 200);
  assert.equal(written.sha, 'a'.repeat(40));
  const decodedWorkflow = Buffer.from(written.content, 'base64').toString('utf8');
  assert.match(decodedWorkflow, /123456789012345678/);
  assert.match(decodedWorkflow, /secrets.GITMETRICS_WEBHOOK/);
  assert.match(decodedWorkflow, /Arniox\/GitMetrics@v0.2.0/);
  modified = true;
  written = null;
  const unsupported = await sendUpdate(updateBody);
  assert.equal(unsupported.status, 400);
  assert.equal(written, null);
  const deniedDisconnect = await worker.fetch(
    req('/api/disconnect', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'X-CSRF-Token': csrf },
    }),
    env,
  );
  assert.equal(deniedDisconnect.status, 400);
  const legacy = await worker.fetch(req('/api/uninstall', { method: 'POST' }), env);
  assert.equal(legacy.status, 404);
  const disconnect = await worker.fetch(
    req('/api/disconnect', { method: 'POST', headers: { Origin: origin, 'X-CSRF-Token': csrf } }),
    env,
  );
  assert.equal(disconnect.status, 200);
  assert.match(disconnect.headers.get('set-cookie')!, /Max-Age=0/);
  const after = await worker.fetch(req('/api/repos'), env);
  assert.equal(after.status, 400);
  assert.match((await after.json()).error, /Session expired/);
});
