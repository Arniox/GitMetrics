import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import nacl from 'tweetnacl';
import { digest, encrypt } from '../src/crypto.ts';

test('real Worker routes start OAuth and enforce CSRF on installation', async (t) => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../src/index.ts', import.meta.url))],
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
  sql.exec(
    readFileSync(new URL('../migrations/0003_dashboard_destinations.sql', import.meta.url), 'utf8'),
  );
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
  let failWrite = false;
  let discordPosts = 0;
  let secretWrites = 0;
  const publicKey = Buffer.from(nacl.box.keyPair().publicKey).toString('base64');
  globalThis.fetch = (async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = String(input);
    if (url.includes('/contents/.github/workflows?'))
      return Response.json([{ name: 'gitmetrics.yml', type: 'file' }]);
    if (url.includes('/actions/secrets/public-key'))
      return Response.json({ key: publicKey, key_id: 'key' });
    if (/\/actions\/secrets\/GITMETRICS_WEBHOOK_[A-F0-9]{16}/.test(url)) {
      if (options?.method === 'PUT') {
        secretWrites++;
        return new Response(null, { status: 201 });
      }
      return new Response(null, { status: 404 });
    }
    if (url.startsWith('https://discord.com/api/webhooks/')) {
      assert.equal(options?.method, 'POST');
      discordPosts++;
      return Response.json({ id: '987654321098765432' });
    }
    if (url.includes('/contents/.github/workflows/gitmetrics.yml')) {
      if (options?.method === 'PUT') {
        written = JSON.parse(String(options.body));
        if (failWrite) return new Response(null, { status: 500 });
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
  const dashboards = await worker.fetch(req('/api/dashboards?repository=owner%2Frepo'), env);
  assert.equal(dashboards.status, 200);
  assert.equal((await dashboards.json()).dashboards[0].id, '');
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
  assert.match(decodedWorkflow, /Arniox\/GitMetrics@v0.3.1/);
  const moveBlob = await encrypt(env.SESSION_KEY, sessionId, {
    csrf,
    github: 'fixture-token',
    discord: {
      url: 'https://discord.com/api/webhooks/123/token',
      guild: '111111111111111111',
      channel: '222222222222222222',
    },
  });
  sql.prepare('UPDATE sessions SET blob=? WHERE id=?').run(moveBlob, sessionId);
  const move = { ...updateBody, move: true };
  const link =
    'https://discord.com/channels/111111111111111111/222222222222222222/123456789012345678';
  assert.equal((await sendUpdate(move)).status, 400, 'legacy dashboard needs a link');
  assert.equal((await sendUpdate({ ...move, currentMessageLink: link })).status, 409);
  sql
    .prepare('INSERT INTO dashboard_destinations VALUES (?,?,?)')
    .run(2, '123456789012345678', '222222222222222222');
  written = null;
  const sameChannel = await sendUpdate(move);
  assert.equal(sameChannel.status, 409);
  assert.match((await sameChannel.json()).error, /already in that Discord channel/);
  assert.equal(discordPosts, 0);
  assert.equal(secretWrites, 0);
  assert.equal(written, null);
  sql.exec('DELETE FROM rate_limits');

  sql.prepare('UPDATE dashboard_destinations SET channel_id=?').run('333333333333333333');
  failWrite = true;
  assert.equal((await sendUpdate(move)).status, 400);
  assert.equal(discordPosts, 1);
  failWrite = false;
  const moved = await sendUpdate(move);
  assert.equal(moved.status, 200);
  assert.equal(discordPosts, 1, 'retry reuses the replacement message');
  assert.equal(secretWrites, 2, 'same prepared secret can be written again safely');
  const movedWorkflow = Buffer.from(written.content, 'base64').toString('utf8');
  assert.match(movedWorkflow, /987654321098765432/);
  assert.match(movedWorkflow, /secrets.GITMETRICS_WEBHOOK_[A-F0-9]{16}/);
  assert.doesNotMatch(movedWorkflow, /discord.com/);
  assert.deepEqual(
    sql
      .prepare('SELECT channel_id FROM dashboard_destinations WHERE message_id=?')
      .get('987654321098765432')?.channel_id,
    '222222222222222222',
  );
  sql.prepare('UPDATE dashboard_destinations SET channel_id=?').run('222222222222222222');
  const replaced = await sendUpdate({ ...move, replaceMissing: true });
  assert.equal(replaced.status, 200);
  assert.equal(
    discordPosts,
    2,
    'explicit recovery can recreate a deleted post in the same channel',
  );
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

test('two installations in one repository use independent workflows and secrets', async (t) => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../src/index.ts', import.meta.url))],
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
  sql.exec(
    readFileSync(
      new URL('../migrations/0002_dashboard_installations.sql', import.meta.url),
      'utf8',
    ),
  );
  sql.exec(
    readFileSync(new URL('../migrations/0003_dashboard_destinations.sql', import.meta.url), 'utf8'),
  );
  const DB = {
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
    DB,
    PUBLIC_URL: origin,
    GITHUB_CLIENT_ID: 'x',
    GITHUB_CLIENT_SECRET: 'x',
    GITHUB_APP_SLUG: 'x',
    DISCORD_CLIENT_ID: 'x',
    DISCORD_CLIENT_SECRET: 'x',
    SESSION_KEY: 'a'.repeat(64),
  };
  const publicKey = Buffer.from(nacl.box.keyPair().publicKey).toString('base64');
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const workflows: { url: string; body: any }[] = [];
  const secrets: string[] = [];
  let discordPosts = 0;
  let failFirstWorkflow = true;
  globalThis.fetch = (async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = String(input);
    if (url.includes('/user/installations?')) return Response.json({ installations: [{ id: 1 }] });
    if (url.includes('/user/installations/1/repositories'))
      return Response.json({
        repositories: [
          { id: 2, full_name: 'owner/repo', default_branch: 'main', permissions: { admin: true } },
        ],
      });
    if (url.includes('/actions/secrets/public-key'))
      return Response.json({ key: publicKey, key_id: 'key' });
    if (url.includes('/actions/secrets/GITMETRICS_WEBHOOK_')) {
      if (options?.method === 'PUT') {
        secrets.push(url);
        return new Response(null, { status: 201 });
      }
      return new Response(null, { status: secrets.includes(url) ? 200 : 404 });
    }
    if (url.includes('/contents/.github/workflows/gitmetrics-')) {
      if (options?.method === 'PUT') {
        if (failFirstWorkflow) {
          failFirstWorkflow = false;
          return new Response(null, { status: 500 });
        }
        workflows.push({ url, body: JSON.parse(String(options.body)) });
        return Response.json({});
      }
      return new Response(null, { status: 404 });
    }
    if (url.startsWith('https://discord.com/api/webhooks/')) {
      if (options?.method !== 'POST') return Response.json({ id: '123456789012345678' });
      discordPosts++;
      return Response.json({
        id: discordPosts === 1 ? '123456789012345678' : '987654321098765432',
      });
    }
    throw Error('Unexpected provider route');
  }) as typeof fetch;
  for (let n = 0; n < 2; n++) {
    const status = await worker.fetch(new Request(origin + '/api/status'), env);
    const { csrf } = await status.json();
    const cookie = status.headers.get('set-cookie')!.split(';')[0];
    const sessionId = await digest(cookie!.slice(3));
    const blob = await encrypt(env.SESSION_KEY, sessionId, {
      csrf,
      github: 'token',
      discord: {
        url: `https://discord.com/api/webhooks/${n + 1}/token`,
        guild: '1',
        channel: String(n + 1),
      },
    });
    sql.prepare('UPDATE sessions SET blob=? WHERE id=?').run(blob, sessionId);
    const request = new Request(origin + '/api/install', {
      method: 'POST',
      headers: {
        cookie: cookie!,
        origin,
        'x-csrf-token': csrf,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        repository: 'owner/repo',
        config: { repositories: [{ name: 'owner/repo', branches: ['main'] }], mode: 'combined' },
        minutes: 30,
      }),
    });
    const result = await worker.fetch(request.clone(), env);
    if (n === 0) {
      assert.equal(result.status, 400);
      const retry = await worker.fetch(request, env);
      assert.equal(retry.status, 200, await retry.text());
    } else assert.equal(result.status, 200, await result.text());
  }
  assert.equal(discordPosts, 2);
  assert.equal(workflows.length, 2);
  assert.equal(secrets.length, 2);
  assert.notEqual(workflows[0]!.url, workflows[1]!.url);
  assert.notEqual(secrets[0], secrets[1]);
  for (const item of workflows) {
    const contents = Buffer.from(item.body.content, 'base64').toString('utf8');
    assert.match(contents, /GitMetrics@v0.3.1/);
    assert.match(contents, /secrets.GITMETRICS_WEBHOOK_[A-F0-9]{16}/);
  }
});
