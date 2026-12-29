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
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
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
