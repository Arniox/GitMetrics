# GitMetrics

<img src="docs/icon.png" align="right" width="96" alt="GitMetrics logo" />

**Your development. Always in view.**

GitMetrics turns GitHub repository activity into a living Discord dashboard. Track commits, line changes and contribution trends in one automatically refreshed message, using a customizable PNG dashboard or a native Discord embed with the image.

[![Open setup wizard](https://img.shields.io/badge/Setup%20wizard-Get%20started-00b894?style=for-the-badge&logo=discord&logoColor=white)](https://gitmetrics-setup.gitmetrics.workers.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Arniox/GitMetrics/actions/workflows/ci.yml/badge.svg)](https://github.com/Arniox/GitMetrics/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/Arniox/GitMetrics)](https://github.com/Arniox/GitMetrics/releases/latest)

Created and maintained by [@Arniox](https://github.com/Arniox). Open source under the MIT license.

![Example dashboard, dark theme](examples/dashboard-dark.png)

[Light theme preview](examples/dashboard-light.png) · [Setup wizard](https://gitmetrics-setup.gitmetrics.workers.dev/) · [Deployment and maintenance guide](SETUP.md) · [Terms of Service](https://gitmetrics-setup.gitmetrics.workers.dev/terms.html) · [Privacy Policy](https://gitmetrics-setup.gitmetrics.workers.dev/privacy.html)

## Features

- Rolling 24-hour, 7-day and 30-day commit, line-change and contributor statistics, with comparisons against previous periods.
- Contribution heatmaps, daily activity charts and optional recent commit details.
- Selectable widgets, light, dark and custom colour themes, timezones and PNG widths up to 3072 pixels.
- Automatic refresh on pushes and schedules, with image-only or full Discord embed display.
- Multiple dashboards per repository, configurable branch and author filters, and file exclusions.
- Edit existing dashboards, move them to another Discord channel or replace a deleted message through the setup wizard.
- Public and private repositories, with combined or separate multi-repository dashboards through manual configuration.
- No always-running Discord bot or paid service required for the Action itself. GitHub Actions usage limits apply.

## Quick start

1. Open the [hosted setup wizard](https://gitmetrics-setup.gitmetrics.workers.dev/) and connect GitHub. Authorize the app for selected repositories, then choose a repository and one or more branches.
2. Connect Discord and select a server and channel in Discord’s authorization dialog. Leave the optional message ID empty to create a dashboard. Customize the widgets, time windows, theme, filters and refresh rate, then install. Alternatively, use the manual workflow generator.
3. The installation commits the workflow, which triggers a first run on push. GitHub Actions may queue or delay it; check the Actions tab if the placeholder remains. Pin the resulting Discord message if desired. Each run **edits that exact message**; it does not post a new message.

### Edit, add, or move a dashboard

Select a repository, then choose an existing dashboard to load its settings or choose **Create a new dashboard**. Each dashboard has an independent workflow and webhook secret. To move or recover one, choose **Change channel or replace deleted message**, reconnect Discord, select the destination and save. A replacement message is created; the old message is left in place. If a message is deleted, GitHub Actions reports the problem rather than posting duplicates; use the same replacement flow. Regular edits to a supported GitMetrics-generated dashboard retain its existing message ID and webhook secret. The wizard refuses to overwrite customized workflows it cannot safely parse. Alternatively, update the workflow manually to an Action version that supports image-only display and set `discordDisplay` to `image` in its configuration. Wizard-generated `config-base64` is base64-encoded JSON: decode it, edit the JSON, re-encode it, and commit the updated workflow. Set `discordDisplay` to `embed` to restore the full embed. The next run edits the same message and removes the previous embed when switching to image-only.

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
      - uses: Arniox/GitMetrics@v0.3.0
        with:
          webhook: ${{ secrets.GITMETRICS_WEBHOOK }}
          message-ids: '{"combined":"123456789012345678"}'
          config: '{"theme":"dark","timezone":"Pacific/Auckland","showCommitMessages":false}'
          token: ${{ secrets.GITMETRICS_READ_TOKEN || github.token }}
```

Replace the placeholder ID with your actual message ID. For stronger supply-chain controls, pin Actions by reviewed immutable commit SHA. The wizard uses base64 UTF-8 JSON configuration to prevent GitHub expression injection via custom labels; it is **not** encryption. Direct JSON may be used for trusted hand-authored configuration (avoid expression syntax in arbitrary data).

The schedule is UTC and Actions may delay runs. Pushes run when the workflow exists on the pushed branch; use `push.branches` if desired. Scheduled runs use the workflow on the default branch. In public inactive repositories, GitHub may disable schedules; re-enable from Actions. Each refresh uses runner minutes; private repo quotas apply.

## Widget and configuration reference

All data widgets can be disabled or enabled independently, and all metrics and time windows individually selected. Compare is an optional sub-widget of statistics.

| Setting            | Options / default                                                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| repositories       | Array of `{name:"owner/repo",branches:["main","develop"]}`; defaults to current repository's default branch.                            |
| title              | Optional display title, max 100 characters.                                                                                             |
| periods            | Array of 1, 7, 30; defaults to all three.                                                                                               |
| metrics            | `commits`, `added`, `deleted`, `net`, `churn`, `files`, `contributors`; defaults to first four.                                         |
| sections           | `stats`, `comparison`, `heatmap`, `chart`, `recent`; defaults to all.                                                                   |
| theme              | `dark`, `light`, or object of hex colors: background, panel, text, muted, accent, negative.                                             |
| timezone           | IANA zone, e.g. `Pacific/Auckland`; default UTC in the Action; the wizard detects your browser timezone.                                |
| heatmapWeeks       | Integer 1–26, default 12.                                                                                                               |
| exclude            | Glob array, e.g. `["**/package-lock.json","**/dist/**","**/*.generated.cs"]`.                                                           |
| authors            | Case-insensitive email glob array; empty means all authors.                                                                             |
| showCommitMessages | Boolean, false by default.                                                                                                              |
| discordDisplay     | `embed` (default) or `image` (PNG attachment only, no extra Discord embed).                                                             |
| imageWidth         | PNG width: `1024`, `1536`, `2048` (default), or `3072` pixels. Discord controls display size; opening the image shows the extra detail. |
| mode               | `combined` (default) or `separate`.                                                                                                     |

Example configuration:

```json
{
  "repositories": [
    { "name": "Arniox/project-api", "branches": ["main"] },
    { "name": "Arniox/project-web", "branches": ["main", "develop"] }
  ],
  "title": "Development activity",
  "periods": [1, 7, 30],
  "metrics": ["commits", "added", "deleted", "net", "churn", "files", "contributors"],
  "sections": ["stats", "comparison", "chart", "heatmap", "recent"],
  "theme": "dark",
  "mode": "combined",
  "timezone": "Pacific/Auckland",
  "exclude": ["**/package-lock.json", "**/dist/**", "**/*.generated.cs"],
  "heatmapWeeks": 16,
  "showCommitMessages": false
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

The public [GitHub Pages wizard](https://arniox.github.io/GitMetrics/) opens the hosted setup service automatically. The hosted edition serves the wizard and its OAuth endpoints from a single Cloudflare Worker origin. For offline or multi-repository workflow generation, select manual setup or open the [manual wizard](https://arniox.github.io/GitMetrics/?manual=1). Live automatic installation is still undergoing end-to-end validation. The hosted wizard displays cumulative counts of successful hosted installations (distinct dashboard messages and repositories); it does not track active dashboards or manual installs.

For automatic setup, click Connect GitHub and install and authorize the GitMetrics GitHub App for selected repositories in GitHub’s flow; then select a repository you administer and one or more branches. If an existing installation does not return to the wizard, use the existing-installation sign-in option. Connect Discord using its native server/channel picker, configure widgets and confirm installation. Leave the optional message ID empty to create one Discord placeholder. To reuse a message, enter its ID only if the connected webhook owns it; a newly authorized webhook usually cannot edit messages created by another webhook. GitMetrics verifies access before installation. To reuse an older dashboard with its original webhook, use manual setup. GitMetrics stores the webhook as an encrypted GitHub Actions secret and creates a workflow on the default branch. Existing GitMetrics-generated dashboards can be edited through the wizard. It refuses to overwrite workflows it cannot safely parse. If setup fails partway through, inspect both providers before retrying.

Each automatic dashboard tracks **one repository**. You can create several independent dashboards for that repository, including in different Discord channels. A single dashboard combining multiple repositories is supported through the manual workflow generator. No OAuth user token or Cloudflare service is required by the installed workflow: the Action uses its own repository token and Discord webhook secret.

### Hosting and development

See [Cloudflare deployment guide](worker/README.md) for Worker configuration, an isolated D1 database, GitHub App registration, Discord OAuth configuration, secrets and health checks. The Worker stores encrypted temporary sessions for at most 30 minutes and periodically removes expired records. The GitHub App limits access to selected repositories. A live provider test and security review are required before inviting public users.

The original Node OAuth server remains available for local development only; it uses the broader GitHub OAuth App scopes `repo workflow` and should not be publicly deployed. See [local development guide](worker/README.md#legacy-local-node-server).

## Security and troubleshooting

- Never expose a webhook token, API token, client secret or credential in a workflow, generated config, screenshot or commit.
- Stats, repo names, short hashes and links are shared to the chosen Discord channel even when messages are hidden. Set sections to exclude recent commits for higher privacy. Private repo access does not grant Discord members access to GitHub.
- Only trust workflows on protected branches maintained by trusted collaborators. Avoid exposing secrets on untrusted pull requests; do not use pull_request_target with untrusted code.
- A Discord 404 may mean the message or webhook was deleted. In the hosted wizard select the dashboard, choose **Change channel or replace deleted message**, reconnect Discord and save. This creates one replacement and updates the workflow; GitMetrics does not repeatedly create messages on failed refreshes.
- If concurrent updates may occur, use one writer per dashboard with workflow concurrency enabled. Multiple independent workflows cannot share a concurrency group across repos.
- Test first in a private Discord channel. The live OAuth/provider integration requires actual credentials and is not exercised by default tests.

## Development

```bash
npm ci --ignore-scripts
npm test
npm run test:wizard
npm run demo
```

CI builds strict TypeScript and runs unit/integration tests (local Git fixtures, render metadata, mocked Discord API), plus DOM-based wizard regression tests. Tags matching `v*.*.*` trigger the release workflow. The example images are deterministic fixtures, not real user data.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contributions. GitMetrics is an independent open-source project and is not affiliated with GitHub or Discord.
