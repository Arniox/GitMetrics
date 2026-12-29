import { selectPending, assertResourcesAvailable, type PendingInstall } from './install-state';
import { validate, type Config } from '../../src/config.js';
import { workflow } from '../../src/workflow.js';
import { decrypt, digest, encrypt, random, seal } from './crypto';
import { providerFetch, ProviderRequestError } from './provider';
import { installationTotals, recordDashboard } from './public-stats';

type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  PUBLIC_URL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_APP_SLUG?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  SESSION_KEY?: string;
};
type Session = {
  csrf: string;
  github?: string;
  githubUser?: string;
  discord?: { url: string; guild: string; channel: string };
  oauth?: { provider: 'github' | 'discord'; state: string; verifier: string };
  pending?: PendingInstall;
  busy?: boolean;
};
type Stored = { id: string; version: number; expires: number; data: Session; sid: string };
type Repo = {
  id: number;
  full_name: string;
  private: boolean;
  default_branch: string;
  permissions?: { admin?: boolean };
};
const TTL = 30 * 60_000;
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
class PublicError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
const fail = (message: string, status = 400): never => {
  throw new PublicError(message, status);
};
function json(value: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });
}
function redirect(url: string) {
  return new Response(null, { status: 303, headers: { ...headers, Location: url } });
}
function cookie(sid: string, age = 1800) {
  return 'gm=' + sid + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + age;
}
function configured(e: Env) {
  return !!(
    e.PUBLIC_URL &&
    e.GITHUB_CLIENT_ID &&
    e.GITHUB_CLIENT_SECRET &&
    e.GITHUB_APP_SLUG &&
    e.DISCORD_CLIENT_ID &&
    e.DISCORD_CLIENT_SECRET &&
    e.SESSION_KEY &&
    /^[a-f0-9]{64}$/i.test(e.SESSION_KEY)
  );
}
function origin(e: Env) {
  const u = new URL(e.PUBLIC_URL!);
  if (
    u.protocol !== 'https:' ||
    u.pathname !== '/' ||
    u.search ||
    u.hash ||
    u.username ||
    u.password
  )
    fail('Invalid service origin');
  return u.origin;
}
function webhook(value: string) {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return fail('Invalid webhook');
  }
  if (
    u.protocol !== 'https:' ||
    u.hostname !== 'discord.com' ||
    u.port ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !/^\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(u.pathname)
  )
    fail('Invalid webhook');
  return u;
}
async function rate(e: Env, r: Request, scope: string, max: number) {
  const bucket = Math.floor(Date.now() / 600_000);
  const ip = r.headers.get('CF-Connecting-IP') ?? 'unknown';
  const id = await digest(e.SESSION_KEY + ':' + ip + ':' + scope + ':' + bucket);
  const row = await e.DB.prepare(
    'INSERT INTO rate_limits(key,hits,expires) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET hits=hits+1 RETURNING hits',
  )
    .bind(id, (bucket + 2) * 600_000)
    .first<{ hits: number }>();
  if (!row || row.hits > max) fail('Too many requests; try again in ten minutes');
}
async function load(e: Env, r: Request): Promise<Stored | null> {
  const sid = /\bgm=([a-f0-9]{64})\b/.exec(r.headers.get('Cookie') ?? '')?.[1];
  if (!sid) return null;
  const id = await digest(sid);
  const row = await e.DB.prepare(
    'SELECT blob,expires,version FROM sessions WHERE id=? AND expires>?',
  )
    .bind(id, Date.now())
    .first<{ blob: string; expires: number; version: number }>();
  if (!row) return null;
  try {
    return {
      id,
      sid,
      version: row.version,
      expires: row.expires,
      data: await decrypt<Session>(e.SESSION_KEY!, id, row.blob),
    };
  } catch {
    return null;
  }
}
async function fresh(e: Env): Promise<Stored> {
  const sid = random(),
    id = await digest(sid),
    data = { csrf: random() },
    expires = Date.now() + TTL;
  await e.DB.prepare('INSERT INTO sessions(id,blob,expires) VALUES (?,?,?)')
    .bind(id, await encrypt(e.SESSION_KEY!, id, data), expires)
    .run();
  return { sid, id, data, expires, version: 0 };
}
async function save(e: Env, s: Stored) {
  const result = await e.DB.prepare(
    'UPDATE sessions SET blob=?,version=version+1 WHERE id=? AND version=? AND expires>?',
  )
    .bind(await encrypt(e.SESSION_KEY!, s.id, s.data), s.id, s.version, Date.now())
    .run();
  if (result.meta.changes !== 1) fail('Session changed or expired; reload and try again');
  s.version++;
}
async function erase(e: Env, s: Stored) {
  await e.DB.prepare('DELETE FROM sessions WHERE id=?').bind(s.id).run();
}
async function provider(url: string, init: RequestInit = {}) {
  try {
    return await providerFetch(url, init);
  } catch (error) {
    return fail(
      error instanceof ProviderRequestError ? error.message : 'Provider connection failed',
    );
  }
}
async function response<T>(r: Response): Promise<T> {
  if (!r.ok) fail('Provider rejected request (HTTP ' + r.status + ')');
  return r.status === 204 ? (null as T) : ((await r.json()) as T);
}
function gh(token: string, path: string, init: RequestInit = {}) {
  return provider('https://api.github.com' + path, {
    ...init,
    headers: {
      'User-Agent': 'GitMetrics-Setup',
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
}
async function repos(token: string) {
  const items: Repo[] = [];
  let requests = 0;
  for (let p = 1; p <= 3; p++) {
    const data = await response<{ installations: { id: number }[] }>(
      await gh(token, '/user/installations?per_page=100&page=' + p),
    );
    for (const installation of data.installations) {
      if (!Number.isSafeInteger(installation.id)) continue;
      for (let n = 1; n <= 5; n++) {
        if (++requests > 30)
          fail('Too many installations; select fewer repositories for GitMetrics');
        const page = await response<{ repositories: Repo[] }>(
          await gh(
            token,
            '/user/installations/' + installation.id + '/repositories?per_page=100&page=' + n,
          ),
        );
        items.push(...page.repositories);
        if (page.repositories.length < 100) break;
      }
    }
    if (data.installations.length < 100) break;
  }
  return items
    .filter((r) => r.permissions?.admin)
    .map((r) => ({ id: r.id, name: r.full_name, private: r.private, branch: r.default_branch }));
}
async function oauthStart(e: Env, s: Stored, kind: 'github' | 'discord') {
  if (s.data.busy) fail('Installation in progress');
  if (kind === 'discord' && !s.data.github) fail('Connect GitHub first');
  // Preserve the existing Discord channel until a replacement callback succeeds.
  const state = random(),
    verifier = random();
  s.data.oauth = { provider: kind, state, verifier };
  await save(e, s);
  const gh = kind === 'github';
  const auth = new URL(
    gh ? 'https://github.com/login/oauth/authorize' : 'https://discord.com/oauth2/authorize',
  );
  auth.search = new URLSearchParams({
    client_id: (gh ? e.GITHUB_CLIENT_ID : e.DISCORD_CLIENT_ID)!,
    redirect_uri: origin(e) + '/oauth/' + kind + '/callback',
    state,
    response_type: 'code',
  }).toString();
  if (gh) {
    auth.searchParams.set('code_challenge', await digest(verifier));
    auth.searchParams.set('code_challenge_method', 'S256');
  } else auth.searchParams.set('scope', 'webhook.incoming');
  return redirect(auth.toString());
}
async function oauthCallback(e: Env, s: Stored, u: URL, kind: 'github' | 'discord') {
  const pending = s.data.oauth,
    code = u.searchParams.get('code');
  if (!pending || pending.provider !== kind || pending.state !== u.searchParams.get('state'))
    fail('Invalid or expired OAuth authorization; restart setup');
  if (u.searchParams.get('error')) {
    delete s.data.oauth;
    await save(e, s);
    return redirect('/?oauth_error=cancelled&provider=' + kind);
  }
  if (!code) fail('Invalid or expired OAuth authorization; restart setup');
  // Consume the state atomically before exchanging code. A concurrent replay fails the CAS.
  delete s.data.oauth;
  await save(e, s);
  const githubProvider = kind === 'github',
    body = new URLSearchParams({
      client_id: (githubProvider ? e.GITHUB_CLIENT_ID : e.DISCORD_CLIENT_ID)!,
      client_secret: (githubProvider ? e.GITHUB_CLIENT_SECRET : e.DISCORD_CLIENT_SECRET)!,
      code: code!,
      redirect_uri: origin(e) + '/oauth/' + kind + '/callback',
      grant_type: 'authorization_code',
    });
  if (githubProvider) body.set('code_verifier', pending!.verifier);
  const result = await response<{
    access_token?: string;
    webhook?: { url: string; guild_id: string; channel_id: string };
  }>(
    await provider(
      githubProvider
        ? 'https://github.com/login/oauth/access_token'
        : 'https://discord.com/api/v10/oauth2/token',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      },
    ),
  );
  if (!result.access_token) fail('Authorization failed');
  const accessToken = result.access_token!;
  if (githubProvider) {
    const me = await response<{ id?: number }>(await gh(accessToken, '/user'));
    if (!Number.isSafeInteger(me.id) || (me.id ?? 0) <= 0) fail('Could not verify GitHub account');
    const user = String(me.id);
    if (s.data.githubUser && s.data.githubUser !== user) delete s.data.discord;
    s.data.githubUser = user;
    s.data.github = accessToken;
  } else {
    const hook = result.webhook;
    if (!hook) return fail('No channel was selected');
    webhook(hook.url);
    s.data.discord = { url: hook.url, guild: hook.guild_id, channel: hook.channel_id };
  }
  await save(e, s);
  return redirect('/');
}
async function body(r: Request) {
  if (!(r.headers.get('Content-Type') ?? '').startsWith('application/json')) fail('Expected JSON');
  const reader = r.body?.getReader();
  if (!reader) fail('Missing request');
  let n = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader!.read();
    if (done) break;
    n += value.byteLength;
    if (n > 20000) {
      await reader!.cancel();
      fail('Configuration too large');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(n);
  let i = 0;
  for (const c of chunks) {
    all.set(c, i);
    i += c.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(all));
  } catch {
    return fail('Invalid configuration');
  }
}
async function install(e: Env, s: Stored, r: Request) {
  if (s.data.busy || !s.data.github || !s.data.discord) fail('Connect both accounts first');
  const b = (await body(r)) as {
    repository: string;
    config: Config;
    minutes: number;
    messageId?: string;
  };
  if (!b || typeof b.repository !== 'string' || !/^[-\w.]+\/[-\w.]+$/.test(b.repository))
    fail('Invalid repository');
  if (
    b.messageId !== undefined &&
    (typeof b.messageId !== 'string' || !/^\d{15,22}$/.test(b.messageId))
  )
    return fail('Enter a valid Discord message ID or leave it blank');
  const c = validate({
    ...b.config,
    repositories: [{ name: b.repository, branches: b.config?.repositories?.[0]?.branches }],
    mode: 'combined',
  });
  workflow(c, { combined: '123456789012345678' }, b.minutes);
  // Reject attempts to supply a different origin, arbitrary endpoint or a repository outside the installed app.
  const token = s.data.github!,
    hook = s.data.discord!;
  const repo = (await repos(token)).find((x) => x.name === b.repository);
  if (!repo) return fail('Install the GitHub App on a repository you administer first');
  const webhookHash = await digest(hook.url);
  let pending: PendingInstall;
  try {
    pending = selectPending(s.data.pending, repo.name, webhookHash, b.messageId);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Unable to resume installation');
  }
  s.data.busy = true;
  s.data.pending = pending;
  await save(e, s);
  const lock = await e.DB.prepare(
    'INSERT INTO install_locks(repo,owner,expires) VALUES (?,?,?) ON CONFLICT(repo) DO UPDATE SET owner=excluded.owner,expires=excluded.expires WHERE install_locks.expires<? RETURNING repo',
  )
    .bind(repo.name.toLowerCase(), s.id, Date.now() + 180000, Date.now())
    .first();
  if (!lock) {
    s.data.busy = false;
    await save(e, s);
    return fail('Another installation for this repository is running');
  }
  try {
    const base = '/repos/' + repo.name,
      file = base + '/contents/.github/workflows/gitmetrics.yml';
    const [f, k] = await Promise.all([
      gh(token, file),
      gh(token, base + '/actions/secrets/GITMETRICS_WEBHOOK'),
    ]);
    try {
      assertResourcesAvailable(f.status, k.status);
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'Existing resources found');
    }
    const key = await response<{ key: string; key_id: string }>(
      await gh(token, base + '/actions/secrets/public-key'),
    );
    const encrypted = seal(hook.url, key.key);
    const url = webhook(hook.url);
    const reusableId =
      s.data.pending?.repository.toLowerCase() === repo.name.toLowerCase()
        ? s.data.pending.messageId
        : undefined;
    const messageId = b.messageId ?? reusableId;
    let msg: { id: string };
    if (messageId) {
      url.pathname += '/messages/' + messageId;
      const existing = await provider(url.toString());
      if (!existing.ok)
        return fail(
          'That message is not accessible to the selected webhook. Leave the message ID blank to create a new dashboard.',
        );
      msg = await response<{ id: string }>(existing);
      if (msg.id !== messageId) return fail('Discord returned an unexpected message ID');
    } else {
      url.searchParams.set('wait', 'true');
      msg = await response<{ id: string }>(
        await provider(url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: 'GitMetrics • Awaiting first refresh',
            allowed_mentions: { parse: [] },
          }),
        }),
      );
    }
    if (!/^\d{15,22}$/.test(msg.id)) fail('Discord returned an invalid message ID');
    if (!s.data.pending?.messageId) {
      s.data.pending = { repository: repo.name, webhookHash, messageId: msg.id };
      await save(e, s);
    }
    try {
      if (k.status === 404) {
        await response(
          await gh(token, base + '/actions/secrets/GITMETRICS_WEBHOOK', {
            method: 'PUT',
            body: JSON.stringify({ key_id: key.key_id, encrypted_value: encrypted }),
          }),
        );
      }
      await response(
        await gh(token, file, {
          method: 'PUT',
          body: JSON.stringify({
            message: 'Install GitMetrics dashboard',
            content: Buffer.from(workflow(c, { combined: msg.id }, b.minutes)).toString('base64'),
            branch: repo.branch,
          }),
        }),
      );
    } catch {
      fail(
        'Setup partially completed. Check the GitHub secret, workflow and Discord placeholder before retrying.',
      );
    }
    // Marketing totals must never turn a successful installation into a failed one.
    try {
      await recordDashboard(e.DB, e.SESSION_KEY!, repo.id, msg.id);
    } catch {
      // No raw identifiers or provider credentials are emitted to logs.
      console.warn('GitMetrics installation count could not be recorded');
    }
    delete s.data.pending;
    await erase(e, s);
    s.data.busy = false;
    return json(
      { repository: repo.name, actions: 'https://github.com/' + repo.name + '/actions' },
      200,
      { 'Set-Cookie': cookie('', 0) },
    );
  } finally {
    await e.DB.prepare('DELETE FROM install_locks WHERE repo=? AND owner=?')
      .bind(repo.name.toLowerCase(), s.id)
      .run();
    if (s.data.busy) {
      s.data.busy = false;
      try {
        await save(e, s);
      } catch {
        /* success removed session */
      }
    }
  }
}
export default {
  async fetch(r: Request, e: Env): Promise<Response> {
    const u = new URL(r.url),
      path = u.pathname;
    try {
      if (path === '/health') return json({ ok: true, oauthConfigured: configured(e) });
      if (!path.startsWith('/api/') && !path.startsWith('/oauth/')) {
        const res = await e.ASSETS.fetch(r);
        const h = new Headers(res.headers);
        for (const [k, v] of Object.entries(headers)) h.set(k, v);
        return new Response(res.body, { status: res.status, headers: h });
      }
      if (!configured(e))
        return path === '/api/status'
          ? json({ oauth: false, github: false, discord: false })
          : json({ error: 'OAuth not configured' }, 503);
      if (u.origin !== origin(e)) return json({ error: 'Use the configured setup URL' }, 400);
      if (path === '/api/public-stats' && r.method === 'GET') {
        try {
          return json(await installationTotals(e.DB), 200, {
            'Cache-Control': 'public, max-age=120',
          });
        } catch {
          return json({ error: 'Statistics unavailable' }, 503, {
            'Cache-Control': 'no-store',
          });
        }
      }
      let s = await load(e, r);
      if (path === '/api/status' && r.method === 'GET') {
        let set: Record<string, string> = {};
        if (!s) {
          await rate(e, r, 'session', 12);
          s = await fresh(e);
          set = { 'Set-Cookie': cookie(s.sid) };
        }
        return json(
          {
            oauth: true,
            github: !!s.data.github,
            discord: !!s.data.discord,
            csrf: s.data.csrf,
            appInstallUrl: 'https://github.com/apps/' + e.GITHUB_APP_SLUG + '/installations/new',
          },
          200,
          set,
        );
      }
      if (!s) return fail('Session expired; reload setup');
      if (path === '/api/repos' && r.method === 'GET') {
        if (!s.data.github) return fail('Connect GitHub first');
        await rate(e, r, 'repos', 15);
        return json(
          (await repos(s.data.github)).map(({ name, private: isPrivate, branch }) => ({
            name,
            private: isPrivate,
            branch,
          })),
        );
      }
      if (path === '/api/branches' && r.method === 'GET') {
        if (!s.data.github) return fail('Connect GitHub first');
        await rate(e, r, 'branches', 30);
        const token = s.data.github;
        const repository = u.searchParams.get('repository');
        const repo = (await repos(token)).find((x) => x.name === repository);
        if (!repo) return fail('Choose an authorized repository you administer');
        const branches: string[] = [];
        for (let page = 1; page <= 10; page++) {
          const items = await response<{ name: string }[]>(
            await gh(token, '/repos/' + repo.name + '/branches?per_page=100&page=' + page),
          );
          branches.push(...items.map((item) => item.name));
          if (items.length < 100) break;
          if (branches.length > 1000) break;
        }
        return json(branches);
      }
      if (path === '/api/rate' && r.method === 'POST') {
        if (!s.data.github) return fail('Connect GitHub first');
        await rate(e, r, 'install', 5);
        return json({ ok: true });
      }
      if (path === '/api/install' && r.method === 'POST') {
        return install(e, s, r);
      }
      if (path === '/api/refresh' && r.method === 'POST') {
        if (!s.data.github) return fail('Connect GitHub first');
        const token = s.data.github;
        const repo = (await repos(token)).find((x) => x.name === u.searchParams.get('repository'));
        if (!repo) return fail('Choose an authorized repository you administer');
        const base = '/repos/' + repo.name,
          file = base + '/contents/.github/workflows/gitmetrics.yml';
        const [workflowFile, secret] = await Promise.all([
          gh(token, file),
          gh(token, base + '/actions/secrets/GITMETRICS_WEBHOOK'),
        ]);
        if (workflowFile.status === 404)
          return fail('Workflow not found; has GitMetrics been installed?');
        if (secret.status === 404) return fail('Webhook secret not found; re-install GitMetrics');
        return json({ ok: true });
      }
      if (path === '/api/uninstall' && r.method === 'POST') {
        if (!s.data.github) return fail('Connect GitHub first');
        await rate(e, r, 'uninstall', 5);
        const token = s.data.github;
        const repo = (await repos(token)).find((x) => x.name === u.searchParams.get('repository'));
        if (!repo) return fail('Choose an authorized repository you administer');
        s.data.busy = true;
        await save(e, s);
        try {
          await response(
            await gh(token, '/repos/' + repo.name + '/actions/secrets/GITMETRICS_WEBHOOK', {
              method: 'DELETE',
            }),
          );
          await response(
            await gh(token, '/repos/' + repo.name + '/contents/.github/workflows/gitmetrics.yml', {
              method: 'DELETE',
            }),
          );
        } catch {
          fail('Failed to remove GitMetrics artifacts; uninstall manually and try again');
        }
        await erase(e, s);
        s.data.busy = false;
        return json(
          { ok: true, message: 'GitMetrics uninstalled; dashboard will be removed shortly' },
          200,
          { 'Set-Cookie': cookie('', 0) },
        );
      }
      return fail('Not found', 404);
    } catch (error) {
      if (error instanceof PublicError) return json({ error: error.message }, error.status);
      return json({ error: 'Internal server error' }, 500);
    }
  },
};
