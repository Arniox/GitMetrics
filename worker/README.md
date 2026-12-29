# Hosted GitMetrics setup

See the detailed [deployment and maintenance guide](../SETUP.md) for current setup fields, Windows credential storage, account isolation and production troubleshooting.

Cloudflare Workers serves the setup wizard and OAuth endpoints on the same HTTPS origin. D1 stores short-lived AES-GCM encrypted setup sessions, rate counters and installation locks, plus pseudonymous fingerprints for cumulative hosted installation statistics (migration 0002). The public GET /api/public-stats endpoint exposes only aggregate counts, starting at zero. The database is not needed by the installed GitHub Action. Deploy using the Free plan within its usage limits.

## Deploy a new Worker

From the repository root, using Node 22+ and Wrangler:

```sh
cd worker
npm ci
npx wrangler login
npx wrangler d1 create gitmetrics-sessions
```

Copy `wrangler.example.jsonc` to `wrangler.jsonc` and replace the database ID placeholder with the new database's ID. Do not reuse an unrelated database. If Wrangler offers to change project files, decline and use the example configuration.

```sh
npx wrangler d1 migrations apply gitmetrics-sessions --remote --config wrangler.jsonc
npx wrangler deploy --config wrangler.jsonc
```

Record the resulting HTTPS Worker origin, e.g. `https://gitmetrics-setup.example.workers.dev`. GET `/health` should return `{"ok":true,"oauthConfigured":false}` until credentials are configured.

## Register the apps

Create a public [GitHub App](https://github.com/settings/apps/new). Use the Worker HTTPS origin for its homepage, and `<origin>/oauth/github/callback` as the user authorization callback. Disable webhook delivery (not used), enable Request user authorization (OAuth) during installation, keep user token expiration enabled, and allow installation on any account. Set repository permissions: Contents read/write, Workflows read/write, Secrets read/write (Metadata read is automatic). No organization or account permissions are needed. If GitHub requires a private key before installation, generate it and store it securely outside the repository. Do not upload it to the Worker: the service uses the signed-in user's access token. Install the app only on selected repositories. Note the app slug, client ID and generate a client secret.

Create a [Discord application](https://discord.com/developers/applications) and add `<origin>/oauth/discord/callback` under OAuth2 redirects. Note its client ID and client secret. The Worker requests only `webhook.incoming`; no bot token is needed.

Store these values through Wrangler prompts (never commit actual values):

```sh
npx wrangler secret put PUBLIC_URL
npx wrangler secret put GITHUB_APP_SLUG
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put DISCORD_CLIENT_ID
npx wrangler secret put DISCORD_CLIENT_SECRET
npx wrangler secret put SESSION_KEY
```

For SESSION_KEY use 32 cryptographically random bytes encoded as 64 hex characters (e.g. generate by running `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` privately, never share the output). Rotating this value invalidates outstanding sessions. PUBLIC_URL is the HTTPS origin only, with no path.

Confirm `/health` now reports `oauthConfigured:true` (configuration presence only). Test installation with a disposable repository and private Discord channel. Connect GitHub, install and authorize the app on the selected repository in GitHub’s flow, then select the repo and branches and connect Discord and select its server and channel. Leave the optional message ID blank to create a new dashboard. Existing message IDs are accepted only if the connected webhook can access the message; use manual setup with the original webhook for an older dashboard. Verify that the workflow runs and edits the same message, that secrets never appear in logs, and that a duplicate install does not overwrite an existing workflow. The hosted flow requires real provider testing and review before public launch.

For the Pages entry point, set `docs/hosted.json` to the intended HTTPS Worker origin (trailing slash optional) and commit to main; Pages automatically opens it, while `?manual=1` preserves explicit offline manual setup. The upstream project is configured for the official Worker, so self-hosters should change this value to their own URL or empty it. Redeploy the Worker if updating the served wizard files.

## OAuth troubleshooting

If the authorization page succeeds but the callback returns a provider connection error, update and redeploy the Worker, then restart authorization from the wizard (codes and state values are single-use). Cloudflare compatibility dates before 2026-12-22 do not support fetch's redirect:error mode by default; the Worker now uses manual redirect handling and rejects all upstream redirects before any credentials can be forwarded. Do not enable unrestricted redirect following or paste callback URLs into support requests.

## Tests

From the repository root: `npm ci --ignore-scripts`, `npm run test:wizard`, then `cd worker && npm ci && npm run check && npm test`. The cryptography tests verify encrypted state, PKCE and compatibility with libsodium sealed boxes. They do not exercise real OAuth accounts. Cloudflare's free limits and upstream limits apply; monitor usage. Expired sessions are rejected immediately and cleaned hourly.

## Legacy local Node server

For local development only, create a separate GitHub OAuth App and Discord app with callbacks at `http://localhost:8787/oauth/github/callback` and `http://localhost:8787/oauth/discord/callback`. In a git-ignored root `.env`, set `PUBLIC_URL=http://localhost:8787`, `HOST=127.0.0.1`, `PORT=8787`, and the four provider client ID/secret variables listed above. Run `npm ci --ignore-scripts`, `npm run build`, and `node --env-file=.env dist/src/server.js` from the root. This legacy server uses broad OAuth scopes and is not intended for public deployment.

### Recovering from a partial installation

A placeholder created during setup is remembered only for the current encrypted setup session and webhook. A retry can reuse it and a secret recorded as created by that same setup session. Setup refuses to overwrite unrelated existing resources. Inspect the generated GitMetrics workflow, its `GITMETRICS_WEBHOOK_…` secret, and the Discord channel before retrying. Remove resources only after confirming they are leftovers and are not in use. Sessions expire after 30 minutes; an interrupted operation may require manual cleanup.

The installation-first flow validates GitHub’s returned state against the encrypted session. GitHub initiates this authorization, so this path does not send a PKCE challenge; direct sign-in for existing installations retains PKCE. Existing installations or organization approvals may require the existing-installation fallback. Test real provider callbacks before public launch.

### Disconnecting GitHub during setup

The setup wizard's **Disconnect GitHub** button deletes the current temporary server-side setup session and its browser draft. Discord's selected destination and unfinished configuration in that session are also cleared. It does not log the user out of GitHub, revoke the GitHub App, or remove installed workflows, repository secrets, or Discord messages. To choose a different account, use GitHub's account chooser during sign-in; existing installations may need the existing-installation sign-in option.

### First dashboard refresh

The installer commits the workflow to the target repository's default branch. Its `push` trigger queues the first update using the GitHub App user token, without a separate workflow dispatch. This avoids duplicate runs and does not require the App's Actions write permission. GitHub Actions scheduling, repository policy, permissions, or runner availability can delay or prevent the run; the setup success message indicates installation, not verified job success. Check the target repository's Actions tab for status.

### Editing an existing dashboard

Selecting a repository with a supported generated GitMetrics workflow loads its configuration and schedule automatically. Saving requires GitHub authorization and an explicit confirmation; it preserves the existing message ID and repository secret, without requesting Discord OAuth again. The Worker checks the workflow content against the generator and uses GitHub's file SHA to reject concurrent edits. Customized, separate-dashboard, or otherwise unsupported workflows must be edited manually. The resulting commit normally triggers a GitHub Actions refresh.

### Multiple destinations and deleted posts

Apply migration `0003_dashboard_destinations.sql` before deploying this Worker. Ordinary moves reject the current channel without posting a replacement. For dashboards installed before destination tracking, paste the current Discord message link when prompted; GitMetrics checks that the message ID matches the workflow. If the old message is gone, select **The old dashboard message is gone** to explicitly create a replacement, including in the same channel. A real move leaves the old post in place for manual cleanup.

Each hosted dashboard has a separate generated workflow, concurrency group, and encrypted webhook secret. Choose a dashboard after selecting a repository, or create another. To change its channel or replace a deleted post, select it and choose **Change channel or replace deleted message**, complete Discord authorization and save. The old post and old secret are retained; remove them manually only after verifying the replacement. During a failed move, retries in the same setup session reuse the placeholder. A deleted post is not recreated automatically by scheduled jobs: the job reports recovery instructions, avoiding repeated posts. The existing legacy `gitmetrics.yml` remains supported.
