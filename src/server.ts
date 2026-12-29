import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sodium from 'libsodium-wrappers';
import { workflow } from './workflow.js';
import { validate, type Config } from './core.js';
import { webhookUrl } from './discord.js';
const origin = new URL(process.env.PUBLIC_URL ?? 'http://localhost:8787');
if (
  origin.protocol !== 'https:' &&
  !(origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname))
)
  throw Error('PUBLIC_URL must use HTTPS or localhost');
if (origin.pathname !== '/' || origin.search || origin.hash)
  throw Error('PUBLIC_URL must be an origin without a path');
const port = Number(process.env.PORT ?? 8787);
const token = () => randomBytes(32).toString('hex');
type Session = {
  expires: number;
  csrf: string;
  github?: string;
  discord?: { url: string; guild: string; channel: string };
  state?: string;
  verifier?: string;
  provider?: 'github' | 'discord';
  busy?: boolean;
};
const sessions = new Map<string, Session>();
const env = (k: string) => {
  const x = process.env[k];
  if (!x) throw Error('OAuth is not configured on the server');
  return x;
};
async function call(url: string, init: RequestInit = {}) {
  const r = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw Error('Provider request failed (HTTP ' + r.status + ')');
  return r.status === 204 ? null : await r.json();
}
function api(s: Session, path: string, init: RequestInit = {}) {
  return call('https://api.github.com' + path, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + s.github,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}
function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}
function redirect(res: ServerResponse, url: string) {
  res.writeHead(303, { Location: url });
  res.end();
}
async function body(req: IncomingMessage) {
  let data = '';
  for await (const part of req) {
    data += part;
    if (data.length > 32000) throw Error('Request too large');
  }
  return JSON.parse(data);
}
async function repos(s: Session) {
  const result = [];
  for (let page = 1; page <= 10; page++) {
    const items = (await api(
      s,
      '/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&per_page=100&page=' +
        page,
    )) as {
      full_name: string;
      private: boolean;
      default_branch: string;
      permissions?: { admin?: boolean };
    }[];
    result.push(
      ...items
        .filter((r) => r.permissions?.admin)
        .map((r) => ({ name: r.full_name, private: r.private, branch: r.default_branch })),
    );
    if (items.length < 100) break;
  }
  return result;
}
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  );
  try {
    const u = new URL(req.url ?? '/', origin);
    const path = u.pathname;
    if (req.method === 'GET' && ['/', '/app.js', '/style.css'].includes(path)) {
      const file = path === '/' ? 'index.html' : path.slice(1);
      res.setHeader(
        'Content-Type',
        file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html',
      );
      res.end(readFileSync(resolve('docs', file)));
      return;
    }
    for (const [k, v] of sessions) if (v.expires < Date.now()) sessions.delete(k);
    let sid = /\bgm=([a-f0-9]{64})\b/.exec(req.headers.cookie ?? '')?.[1];
    let s = sid ? sessions.get(sid) : undefined;
    if (!s) {
      if (sessions.size >= 1000) throw Error('Too many sessions; try again later');
      sid = token();
      s = { expires: Date.now() + 30 * 60000, csrf: token() };
      sessions.set(sid, s);
      res.setHeader(
        'Set-Cookie',
        `gm=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1800${origin.protocol === 'https:' ? '; Secure' : ''}`,
      );
    }
    if (path === '/api/status' && req.method === 'GET') {
      json(res, 200, {
        oauth: !!(
          process.env.GITHUB_CLIENT_ID &&
          process.env.GITHUB_CLIENT_SECRET &&
          process.env.DISCORD_CLIENT_ID &&
          process.env.DISCORD_CLIENT_SECRET
        ),
        github: !!s.github,
        discord: !!s.discord,
        csrf: s.csrf,
      });
      return;
    }
    if (path === '/api/repos' && req.method === 'GET') {
      if (!s.github) throw Error('Connect GitHub first');
      json(res, 200, await repos(s));
      return;
    }
    if (path === '/api/branches' && req.method === 'GET') {
      if (!s.github) throw Error('Connect GitHub first');
      const repository = u.searchParams.get('repository');
      const repo = (await repos(s)).find((x) => x.name === repository);
      if (!repo) throw Error('Choose an authorized repository you administer');
      const branches: string[] = [];
      for (let page = 1; page <= 10; page++) {
        const items = (await api(
          s,
          '/repos/' + repo.name + '/branches?per_page=100&page=' + page,
        )) as { name: string }[];
        branches.push(...items.map((item) => item.name));
        if (items.length < 100) break;
        if (page === 10) throw Error('Repository has more than 1000 branches; use manual setup');
      }
      json(res, 200, { branches, defaultBranch: repo.branch });
      return;
    }
    const m = /^\/oauth\/(github|discord)\/(start|callback)$/.exec(path);
    if (m && req.method === 'GET') {
      const provider = m[1] as 'github' | 'discord';
      const gh = provider === 'github',
        prefix = gh ? 'GITHUB' : 'DISCORD',
        callback = origin.origin + '/oauth/' + provider + '/callback';
      if (m[2] === 'start') {
        if (u.searchParams.get('csrf') !== s.csrf) throw Error('Invalid session');
        s.state = token();
        s.provider = provider;
        const auth = new URL(
          gh ? 'https://github.com/login/oauth/authorize' : 'https://discord.com/oauth2/authorize',
        );
        auth.search = new URLSearchParams({
          client_id: env(prefix + '_CLIENT_ID'),
          redirect_uri: callback,
          state: s.state,
          scope: gh ? 'repo workflow' : 'webhook.incoming',
          response_type: 'code',
        }).toString();
        if (gh) {
          s.verifier = token();
          auth.searchParams.set(
            'code_challenge',
            createHash('sha256').update(s.verifier).digest('base64url'),
          );
          auth.searchParams.set('code_challenge_method', 'S256');
        }
        redirect(res, auth.toString());
        return;
      }
      if (!s.state || s.provider !== provider || u.searchParams.get('state') !== s.state)
        throw Error('Invalid OAuth state');
      delete s.state;
      delete s.provider;
      const code = u.searchParams.get('code');
      if (!code) throw Error('Authorization cancelled');
      const data = (await call(
        gh
          ? 'https://github.com/login/oauth/access_token'
          : 'https://discord.com/api/v10/oauth2/token',
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            client_id: env(prefix + '_CLIENT_ID'),
            client_secret: env(prefix + '_CLIENT_SECRET'),
            code,
            redirect_uri: callback,
            grant_type: 'authorization_code',
            ...(gh && s.verifier ? { code_verifier: s.verifier } : {}),
          }),
        },
      )) as {
        access_token?: string;
        webhook?: { url: string; guild_id: string; channel_id: string };
      };
      delete s.verifier;
      if (!data.access_token) throw Error('OAuth authorization failed');
      if (gh) s.github = data.access_token;
      else {
        if (!data.webhook) throw Error('No Discord channel selected');
        webhookUrl(data.webhook.url);
        s.discord = {
          url: data.webhook.url,
          guild: data.webhook.guild_id,
          channel: data.webhook.channel_id,
        };
      }
      redirect(res, '/');
      return;
    }
    if (path === '/api/install' && req.method === 'POST') {
      if (
        req.headers.origin !== origin.origin ||
        req.headers['x-csrf-token'] !== s.csrf ||
        !s.github ||
        !s.discord ||
        s.busy
      )
        throw Error('Invalid or expired session');
      s.busy = true;
      try {
        const b = (await body(req)) as {
          repository: string;
          config: Config;
          minutes: number;
          messageId?: string;
        };
        if (
          b.messageId !== undefined &&
          (typeof b.messageId !== 'string' || !/^\d{15,22}$/.test(b.messageId))
        )
          throw Error('Enter a valid Discord message ID or leave it blank');
        const repo = (await repos(s)).find((r) => r.name === b.repository);
        if (!repo) throw Error('Select a repository you administer');
        const config = validate({
          ...b.config,
          repositories: [{ name: repo.name, branches: b.config.repositories?.[0]?.branches }],
          mode: 'combined',
        });
        const base = '/repos/' + repo.name;
        const file = base + '/contents/.github/workflows/gitmetrics.yml';
        const exists = await fetch('https://api.github.com' + file, {
          headers: { Authorization: 'Bearer ' + s.github, Accept: 'application/vnd.github+json' },
          redirect: 'error',
          signal: AbortSignal.timeout(20000),
        });
        if (exists.status !== 404)
          throw Error('Workflow already exists or cannot be checked; no files overwritten');
        const secretCheck = await fetch(
          'https://api.github.com' + base + '/actions/secrets/GITMETRICS_WEBHOOK',
          {
            headers: { Authorization: 'Bearer ' + s.github, Accept: 'application/vnd.github+json' },
            redirect: 'error',
            signal: AbortSignal.timeout(20000),
          },
        );
        if (secretCheck.status !== 404)
          throw Error('Webhook secret already exists or cannot be checked');
        workflow(config, { combined: 'placeholder' }, b.minutes);
        const key = (await api(s, base + '/actions/secrets/public-key')) as {
          key: string;
          key_id: string;
        };
        await sodium.ready;
        const encrypted = sodium.crypto_box_seal(
          sodium.from_string(s.discord.url),
          sodium.from_base64(key.key, sodium.base64_variants.ORIGINAL),
        );
        const url = webhookUrl(s.discord.url);
        let message: { id: string };
        if (b.messageId) {
          url.pathname += '/messages/' + b.messageId;
          try {
            message = (await call(url.toString())) as { id: string };
            if (message.id !== b.messageId) throw Error('Unexpected message ID');
          } catch {
            throw Error(
              'That message is not accessible to the selected webhook. Leave the ID blank to create a new dashboard.',
            );
          }
        } else {
          url.searchParams.set('wait', 'true');
          message = (await call(url.toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              content: 'GitMetrics • Awaiting first dashboard refresh',
              allowed_mentions: { parse: [] },
            }),
          })) as { id: string };
        }
        if (!/^\d{15,22}$/.test(message.id)) throw Error('Discord returned an invalid message ID');
        try {
          await api(s, base + '/actions/secrets/GITMETRICS_WEBHOOK', {
            method: 'PUT',
            body: JSON.stringify({
              key_id: key.key_id,
              encrypted_value: sodium.to_base64(encrypted, sodium.base64_variants.ORIGINAL),
            }),
          });
          await api(s, file, {
            method: 'PUT',
            body: JSON.stringify({
              message: 'Install GitMetrics dashboard',
              content: Buffer.from(workflow(config, { combined: message.id }, b.minutes)).toString(
                'base64',
              ),
              branch: repo.branch,
            }),
          });
        } catch {
          throw Error(
            'Setup partially completed. Check repository secret, workflow and Discord placeholder before retrying. No existing files were overwritten.',
          );
        }
        sessions.delete(sid!);
        res.setHeader('Set-Cookie', 'gm=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
        json(res, 200, {
          repository: repo.name,
          actions: 'https://github.com/' + repo.name + '/actions',
        });
        return;
      } finally {
        s.busy = false;
      }
    }
    json(res, 404, { error: 'Not found' });
  } catch (e) {
    json(res, 400, { error: e instanceof Error ? e.message : 'Request failed' });
  }
});
server.listen(port, process.env.HOST ?? '127.0.0.1', () =>
  console.log('GitMetrics setup server listening on port ' + port),
);
