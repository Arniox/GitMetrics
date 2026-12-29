# GitMetrics

**One Discord message. A live development dashboard.** GitMetrics is a reusable GitHub Action that calculates repository activity directly from Git history and renders customizable PNG and native Discord embeds. No always-running Discord bot, database, paid API or AI service is needed for the dashboard itself.

![Example dashboard, dark theme](examples/dashboard-dark.png)

[Light theme preview](examples/dashboard-light.png) · [Setup wizard (once Pages is enabled)](https://arniox.github.io/GitMetrics/) · [MIT license](LICENSE)

## Quick start

1. Open the setup wizard. Choose your repository, display widgets, time windows, theme, filters and refresh rate.
2. For fully automatic installation, use the OAuth-enabled setup server described below. Otherwise, follow the manual steps below and download the generated workflow.
3. Pin the resulting Discord message if you want it at the top of your channel. Each run **edits that exact message**; it does not post a new message.

## Manual installation

Create a Discord webhook in **Server Settings → Integrations → Webhooks** or the target channel's settings. Copy the webhook URL. Anyone with the URL can post using that webhook; never paste it into a public repository or share it with a third-party service.

Create one placeholder message per dashboard. On a secure local terminal (bash), enter your URL without echoing it:

```bash
read -rsp "Discord webhook URL: " WEBHOOK; echo
curl --silent --show-error --fail-with-body --request POST "${WEBHOOK}?wait=true" \
  --header 'Content-Type: application/json' \
  --data '{"content":"GitMetrics dashboard — awaiting refresh","allowed_mentions":{"parse":[]}}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])'
unset WEBHOOK
```

The returned ID is not a secret. Keep it. If you have several dashboards, repeat for every one. The webhook must own the message.

In the repository where the workflow is installed, open **Settings → Secrets and variables → Actions → New repository secret**. Name it `GITMETRICS_WEBHOOK` and enter the webhook URL. If reading other private repositories, add `GITMETRICS_READ_TOKEN` with read-only Contents access to those exact repositories. The normal workflow token can read its own repository; it is not sufficient for other private repos. Public repositories can be cloned without credentials if the action is supplied an empty token.

Commit the wizard-generated file at `.github/workflows/gitmetrics.yml`, or use this example:

```yaml
name: GitMetrics dashboard
on:
  push:
  schedule:
    - cron: '17,47 * * * *'
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: gitmetrics-dashboard
  cancel-in-progress: false
jobs:
  dashboard:
    runs-on: ubuntu-latest
    steps:
      - uses: Arniox/GitMetrics@v0.1.0
        with:
          webhook: ${{ secrets.GITMETRICS_WEBHOOK }}
          message-ids: '{"combined":"123456789012345678"}'
          config: '{"theme":"dark","timezone":"Pacific/Auckland","showCommitMessages":false}'
          token: ${{ secrets.GITMETRICS_READ_TOKEN || github.token }}
```

Replace the placeholder ID with your actual message ID. The initial release tag must exist before running this example. For stronger supply-chain controls, pin Actions by reviewed immutable commit SHA. The wizard uses base64 UTF-8 JSON configuration to prevent GitHub expression injection via custom labels; it is **not** encryption. Direct JSON may be used for trusted hand-authored configuration (avoid expression syntax in arbitrary data).

The schedule is UTC and Actions may delay runs. Pushes run when the workflow exists on the pushed branch; use `push.branches` if desired. Scheduled runs use the workflow on the default branch. In public inactive repositories, GitHub may disable schedules; re-enable from Actions. Each refresh uses runner minutes; private repo quotas apply.

## Widget and configuration reference

All data widgets can be disabled or enabled independently, and all metrics and time windows individually selected. Compare is an optional sub-widget of statistics.

| Setting | Options / default |
| --- | --- |
| repositories | Array of `{name:"owner/repo",branches:["main","develop"]}`; defaults to current repository's default branch. |
| title | Optional display title, max 100 characters. |
| periods | Array of 1, 7, 30; defaults to all three. |
| metrics | `commits`, `added`, `deleted`, `net`, `churn`, `files`, `contributors`; defaults to first four. |
| sections | `stats`, `comparison`, `heatmap`, `chart`, `recent`; defaults to all. |
| theme | `dark`, `light`, or object of hex colors: background, panel, text, muted, accent, negative. |
| timezone | IANA zone, e.g. `Pacific/Auckland`; default UTC. |
| heatmapWeeks | Integer 1–26, default 12. |
| exclude | Glob array, e.g. `["**/package-lock.json","**/dist/**","**/*.generated.cs"]`. |
| authors | Case-insensitive email glob array; empty means all authors. |
| showCommitMessages | Boolean, false by default. |
| mode | `combined` (default) or `separate`. |

Example configuration:

```json
{
  "repositories": [
    {"name":"Arniox/project-api","branches":["main"]},
    {"name":"Arniox/project-web","branches":["main","develop"]}
  ],
  "title":"Development activity",
  "periods":[1,7,30],
  "metrics":["commits","added","deleted","net","churn","files","contributors"],
  "sections":["stats","comparison","chart","heatmap","recent"],
  "theme":"dark",
  "mode":"combined",
  "timezone":"Pacific/Auckland",
  "exclude":["**/package-lock.json","**/dist/**","**/*.generated.cs"],
  "heatmapWeeks":16,
  "showCommitMessages":false
}
```

For separate mode use `message-ids: '{"Arniox/project-api":"123...","Arniox/project-web":"456..."}'` with actual Discord IDs. All selected messages must belong to the configured webhook. Use individual workflows/webhooks for distinct Discord channels. For combined mode, all repos are summed; overlapping commit hashes across different repositories are counted separately. The action can also render locally on the runner with no Discord URL using input `output: dashboard` (writes `dashboard.png` or per-repo PNG files). Upload artifacts separately if desired.

### How statistics are calculated

- Rolling duration windows are exactly 24 hours, 7×24 hours and 30×24 hours, with exclusive start and inclusive end; comparisons are absolute differences against preceding, nonoverlapping windows.
- Counts use Git committer timestamps; author email filters use authored identity.
- Only non-merge commits reachable from selected branches count. Shared history within a repository is counted once; merge-only conflict resolutions are excluded. Squashed commits count as one.
- Added and deleted lines are summed per non-merge commit (churn = adds + deletes; net = adds − deletes), not the net diff from range start to end. Binary files have no line counts, but may count as modified files.
- Exclusion patterns remove file-level line and unique-file statistics, not commits or contributor counts. Renames count as removal/addition of paths; generated assets/lockfiles can be excluded.
- Unique files are distinct repository/path pairs, contributors are distinct case-insensitive author emails.
- Heatmap uses calendar days in configured timezone, Monday–Sunday, with blanks for future dates. The exact rolling windows are unaffected by daylight saving. The daily chart uses the latest 30 calendar days. Recent commit date labels are UTC.
- History is cloned in full (no working-tree checkout). Very large repos or highly active histories can take time; results only represent selected branches at refresh time.

## Automatic OAuth setup

**GitHub Pages is static**: it cannot securely exchange Discord OAuth authorization codes with a client secret. The Pages wizard therefore works in manual mode; the identical UI is served by the optional Node backend for fully automatic setup. Deploy this backend on your own trusted HTTPS host or run it locally. It is not needed after installation. Account connections are not operational until you register OAuth apps and provide credentials.

### Local setup (recommended before hosting publicly)

1. Register a GitHub OAuth app at [GitHub developer settings](https://github.com/settings/developers) with homepage `http://localhost:8787` and authorization callback `http://localhost:8787/oauth/github/callback`.
2. Register a Discord application at [Discord Developer Portal](https://discord.com/developers/applications). Under OAuth2, add redirect `http://localhost:8787/oauth/discord/callback`.
3. Copy the client IDs and secrets into the environment of **your own server**. Do not commit, share or embed these in the Pages frontend. For local development use `.env` (git-ignored) and Node's env-file option.
4. Run:

```bash
npm ci --ignore-scripts
npm run build
node --env-file=.env dist/src/server.js
```

Example `.env` (placeholder values only):

```dotenv
PUBLIC_URL=http://localhost:8787
HOST=127.0.0.1
PORT=8787
GITHUB_CLIENT_ID=replace
GITHUB_CLIENT_SECRET=replace
DISCORD_CLIENT_ID=replace
DISCORD_CLIENT_SECRET=replace
```

Open http://localhost:8787. Click **Connect GitHub** to authorize repository/workflow access, then **Connect Discord** and choose your server and text channel using Discord's native webhook consent flow. Pick a repository you administer, configure widgets and click Install. The server creates a placeholder Discord message, encrypts the webhook URL using GitHub's repository public key (libsodium sealed box), and commits the workflow to the selected default branch. It will refuse to intentionally overwrite an existing workflow or webhook secret. If a partial setup occurs, inspect both providers before retrying.

GitHub's OAuth app scopes `repo workflow` are broad: they allow reading and modifying repositories and workflows the user can access. Only connect to a backend you operate or explicitly trust. A future hosted public service should move to a repository-scoped GitHub App, add infrastructure-level rate limits, managed secret storage, session protections and a security review. The current backend is designed for local/self-hosted use, single process, short-lived in-memory sessions, not multi-tenant production operation. It temporarily keeps OAuth tokens in memory and clears the session after setup or expiry. No user tokens are put into GitHub Actions; the workflow uses its own token. Revoke OAuth app access when finished if desired.

For HTTPS deploy set `PUBLIC_URL=https://your-setup-host.example`, configure both OAuth callback URLs accordingly, and serve the Node process behind a trusted TLS reverse proxy. Do not deploy unconfigured public OAuth. See [GitHub OAuth best practices](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/best-practices-for-creating-an-oauth-app) and [Discord webhook OAuth](https://discord.com/developers/docs/topics/oauth2#webhooks).

Automatic setup currently installs **one repository / one combined dashboard**; multi-repo and separate dashboards are supported via workflow download and manual setup, particularly to avoid automatically granting persistent access to additional private repositories. Pages deployment is enabled by selecting **Settings → Pages → Build and deployment → GitHub Actions** in the GitMetrics repository, then running Setup wizard workflow. For a hosted OAuth service link its URL from Pages. Account registration and server deployment are separate operator tasks.

## Security and troubleshooting

- Never expose a webhook token, API token, client secret or credential in a workflow, generated config, screenshot or commit.
- Stats, repo names, short hashes and links are shared to the chosen Discord channel even when messages are hidden. Set sections to exclude recent commits for higher privacy. Private repo access does not grant Discord members access to GitHub.
- Only trust workflows on protected branches maintained by trusted collaborators. Avoid exposing secrets on untrusted pull requests; do not use pull_request_target with untrusted code.
- A 404 on Discord means the message or webhook may have been deleted or be inaccessible; create a new placeholder and replace its ID. GitMetrics never silently creates a duplicate.
- If concurrent updates may occur, use one writer per dashboard with workflow concurrency enabled. Multiple independent workflows cannot share a concurrency group across repos.
- Test first in a private Discord channel. The live OAuth/provider integration requires actual credentials and is not exercised by default tests.

## Development

```bash
npm ci --ignore-scripts
npm test
npm run demo
```

CI builds strict TypeScript and runs unit/integration tests (local Git fixtures, render metadata, mocked Discord API). Tags matching `v*.*.*` trigger the release workflow. The example images are deterministic fixtures, not real user data.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contributions. GitMetrics is an independent open-source project and is not affiliated with GitHub or Discord.
