# GitMetrics — Infrastructure & Deployment Reference

Owner: Arniox
Repository: https://github.com/Arniox/GitMetrics
License: MIT
Public operator and self-hosting documentation. Keep your account IDs, database IDs, credentials and private keys in local configuration or a password manager, not in this repository.

## 1. Local project

Repository: %USERPROFILE%\Github\GitMetrics
Worker directory: %USERPROFILE%\Github\GitMetrics\worker
Local configuration: worker\wrangler.jsonc
Configuration template: worker\wrangler.example.jsonc

## 2. Cloudflare infrastructure

The URLs below identify the official Arniox-hosted instance. If you are self-hosting, use your own Cloudflare account, Worker origin, D1 database, and OAuth apps. Normal users of the hosted setup wizard do not need to deploy their own backend. See [fresh deployment](#fresh-deployment) below.

Account name: GitMetrics
Account ID: use the ID of your own GitMetrics Cloudflare account (see `npx wrangler whoami`).
Plan: Free (subject to Cloudflare usage limits)
Workers subdomain: gitmetrics.workers.dev
Worker name: gitmetrics-setup
Production URL: https://gitmetrics-setup.gitmetrics.workers.dev
Health endpoint: https://gitmetrics-setup.gitmetrics.workers.dev/health
D1 database: gitmetrics-sessions
D1 database ID: use the ID returned when creating your own GitMetrics database.
D1 binding: DB
Database region: Oceania (OC)
Migration directory: worker\migrations
Initial migration: 0001_sessions.sql
Database purpose: encrypted temporary OAuth sessions, rate limits, installation locks and pseudonymous cumulative installation statistics.
Statistics migration: 0002_dashboard_installations.sql (apply before deploying the version that displays counters).
Destination migration: 0003_dashboard_destinations.sql (apply before deploying same-channel move protection). It stores repository, message, and channel IDs in private D1 storage, not webhook credentials or public statistics.
Scheduled cleanup: 19 \* \* \* \* (hourly, at 19 minutes past the hour, UTC).

## 3. GitHub App

Registered name: Arniox-GitMetrics
Application slug: arniox-gitmetrics
Management: https://github.com/settings/apps/arniox-gitmetrics
Public application: https://github.com/apps/arniox-gitmetrics
Homepage: https://gitmetrics-setup.gitmetrics.workers.dev
Redirect URI: https://gitmetrics-setup.gitmetrics.workers.dev/oauth/github/callback

### Authorization configuration

Allow wildcard matching: OFF
Expire user authorization tokens: ON
Request user authorization during installation: ON
Enable Device Flow: OFF
Setup URL: empty
Redirect on update: OFF
Webhook Active: OFF
Installation availability: Any account

### Repository permissions

Contents: Read and write
Workflows: Read and write
Secrets: Read and write
Metadata: Read-only
Organization permissions: None
Account permissions: None
Enterprise permissions: None
Event subscriptions: None

### Credentials

GITHUB_CLIENT_ID: encrypted local storage
GITHUB_CLIENT_SECRET: encrypted local storage
If GitHub displays a registration banner requiring a private key for app installation, generate it and store the downloaded PEM securely outside the repository. The current backend uses user-authorized OAuth access tokens and does not need the PEM uploaded to Cloudflare.

## 4. Discord application

Application name: GitMetrics
Terms of Service URL (Discord Developer Portal): https://arniox.github.io/GitMetrics/terms.html
Privacy Policy URL (Discord Developer Portal): https://arniox.github.io/GitMetrics/privacy.html
Developer portal: https://discord.com/developers/applications
OAuth2 redirect: https://gitmetrics-setup.gitmetrics.workers.dev/oauth/discord/callback
OAuth2 scope: webhook.incoming
Public Client: OFF
No bot token, running bot or privileged gateway intents required.
DISCORD_CLIENT_ID: encrypted local storage
DISCORD_CLIENT_SECRET: encrypted local storage

## 5. Cloudflare Worker secrets

PUBLIC_URL = https://gitmetrics-setup.gitmetrics.workers.dev
GITHUB_APP_SLUG = arniox-gitmetrics
GITHUB_CLIENT_ID = stored encrypted locally
GITHUB_CLIENT_SECRET = stored encrypted locally
DISCORD_CLIENT_ID = stored encrypted locally
DISCORD_CLIENT_SECRET = stored encrypted locally
SESSION_KEY = random 32-byte cryptographic key encoded as 64 hexadecimal characters.
SESSION_KEY encrypts OAuth sessions using AES-GCM. Rotating it invalidates outstanding sessions.

## 6. Encrypted local credentials

Optional Windows-only local backup. The IDs are stored as credential usernames, and the secrets are stored as encrypted passwords. To create or update the file (do not do this on Linux or macOS):

```powershell
$privateDir = Join-Path $env:LOCALAPPDATA "GitMetrics"
New-Item -ItemType Directory -Path $privateDir -Force | Out-Null
$credentials = @{
    GitHub = [pscredential]::new((Read-Host "GITHUB_CLIENT_ID"), (Read-Host "GITHUB_CLIENT_SECRET" -AsSecureString))
    Discord = [pscredential]::new((Read-Host "DISCORD_CLIENT_ID"), (Read-Host "DISCORD_CLIENT_SECRET" -AsSecureString))
}
$credentials | Export-Clixml -Depth 4 -Path "$privateDir\credentials.xml"
Remove-Variable credentials
```

Location: %LOCALAPPDATA%\GitMetrics\credentials.xml
Contains all four GitHub and Discord OAuth credential variables.
Encryption: Windows DPAPI.
Only the same Windows user on the same computer can normally decrypt the secrets.
Use a password manager for portable encrypted backups. Never upload credentials.xml to GitHub.

## Fresh deployment

Use Node.js 22 or later. From the repository root:

```powershell
npm ci --ignore-scripts
cd worker
npm ci
npx wrangler login
npx wrangler whoami
```

Choose the intended account before creating resources; create a separate free account or reserve a dedicated Workers subdomain if necessary. Obtain the account ID from the output above. Build a temporary account-pinned configuration before creating a database:

```powershell
$accountId = Read-Host "GitMetrics Cloudflare account ID"
@{ name = "gitmetrics-setup"; account_id = $accountId; main = "src/index.ts"; compatibility_date = "2025-06-01" } | ConvertTo-Json | Set-Content -Encoding utf8 wrangler.jsonc
npx wrangler d1 list --config wrangler.jsonc
npx wrangler d1 create gitmetrics-sessions --config wrangler.jsonc
```

If the database already exists, use its ID instead of creating it again. Replace the temporary config with the full template, keeping the required DB binding and account ID:

```powershell
$dbId = Read-Host "GitMetrics D1 database ID"
[void][guid]::Parse($dbId)
$config = Get-Content wrangler.example.jsonc -Raw | ConvertFrom-Json
$config | Add-Member -NotePropertyName account_id -NotePropertyValue $accountId
$config.d1_databases[0].database_id = $dbId
$config | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8 wrangler.jsonc
npx wrangler d1 migrations apply gitmetrics-sessions --remote --config wrangler.jsonc
npx wrangler deploy --config wrangler.jsonc
```

Record the resulting Worker HTTPS origin and use its exact URL for both OAuth registrations. Register your own GitHub App and Discord application as described above. If GitHub reserves your preferred name, use a unique name such as your username followed by GitMetrics and record the actual slug. In Discord, use OAuth2 > Client information, copy the Client ID and click Reset Secret if needed to reveal a new secret. Leave the Public Client toggle off. The OAuth2 URL Generator is not needed.

Set the first six secret values via Wrangler prompts:

```powershell
npx wrangler secret put PUBLIC_URL --config wrangler.jsonc
npx wrangler secret put GITHUB_APP_SLUG --config wrangler.jsonc
npx wrangler secret put GITHUB_CLIENT_ID --config wrangler.jsonc
npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.jsonc
npx wrangler secret put DISCORD_CLIENT_ID --config wrangler.jsonc
npx wrangler secret put DISCORD_CLIENT_SECRET --config wrangler.jsonc
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" | npx wrangler secret put SESSION_KEY --config wrangler.jsonc
```

Use the actual Worker origin (no path or trailing slash) and the actual GitHub App slug. Verify the health endpoint and test OAuth before advertising your hosted instance.

## 7. Routine deployment

From PowerShell:

    cd "$HOME\Github\GitMetrics"
    git pull --ff-only origin main
    cd worker
    npm ci
    npm run check
    npx wrangler whoami
    npx wrangler deploy --config wrangler.jsonc

Always verify wrangler.jsonc specifies the GitMetrics account ID and correct D1 database ID. Never target an unrelated Cloudflare account.

## 8. Database migrations

    npx wrangler d1 migrations list gitmetrics-sessions --remote --config wrangler.jsonc
    npx wrangler d1 migrations apply gitmetrics-sessions --remote --config wrangler.jsonc

Review migration names and target database ID before confirming. Never delete production D1 during routine deployment. The new dashboard statistics table counts successful hosted installations only. Counts start at zero, are not backfilled, and do not reflect active or manually installed dashboards. The HMAC fingerprints use the existing SESSION_KEY with separate domains; rotating that key preserves historical counts but deduplication across key rotations is not possible. No extra secrets are required.

## 9. Health checks

    $workerUrl = "https://gitmetrics-setup.gitmetrics.workers.dev"
    Invoke-RestMethod "$workerUrl/health"
    npx wrangler secret list

Expected: ok=True, oauthConfigured=True. All seven secret names should be present. This confirms configuration presence, not successful upstream authentication. If GitHub authorizes successfully but the callback reports a provider connection error, pull and redeploy the latest Worker, then begin a fresh connection. Older Cloudflare compatibility dates reject fetch redirect:error; GitMetrics uses manual handling and explicitly blocks redirects. Never share a callback URL containing a code or state.

## 10. Restore OAuth credentials from encrypted storage

Run exclusively from the GitMetrics worker directory:

    $creds = Import-Clixml "$env:LOCALAPPDATA\GitMetrics\credentials.xml"
    $creds.GitHub.UserName | npx wrangler secret put GITHUB_CLIENT_ID
    $creds.GitHub.GetNetworkCredential().Password | npx wrangler secret put GITHUB_CLIENT_SECRET
    $creds.Discord.UserName | npx wrangler secret put DISCORD_CLIENT_ID
    $creds.Discord.GetNetworkCredential().Password | npx wrangler secret put DISCORD_CLIENT_SECRET
    Remove-Variable creds

## 11. Restore public configuration

    "https://gitmetrics-setup.gitmetrics.workers.dev" | npx wrangler secret put PUBLIC_URL
    "arniox-gitmetrics" | npx wrangler secret put GITHUB_APP_SLUG

Generate a new session key only if required:

    node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" | npx wrangler secret put SESSION_KEY

## 12. Credential rotation

GitHub: Open GitHub App settings, generate a replacement client secret, upload it through Wrangler, test OAuth and revoke the old secret.
Discord: Open Developer Portal > GitMetrics > OAuth2 > Client information > Reset Secret. Upload the replacement through Wrangler.
Update credentials.xml whenever credentials change. Cloudflare secret list does not expose secret values.

## 13. End-to-end testing

Run the local tests first from the repository root: `npm ci --ignore-scripts`, `npm test`, `npm run test:wizard`, then `cd worker`, `npm ci`, `npm run check`, and `npm test`. These do not prove live provider integration.

1. Create a disposable GitHub repository.
2. Create a private Discord test channel.
3. Open the production Worker URL.
4. Click Connect GitHub. On GitHub, install and authorize the app for the test repository only.
5. Return to the wizard and select the repository and one or more branches. If GitHub does not return after updating an existing installation, use the existing-installation sign-in fallback.
6. Click Connect Discord and select the server and test channel in Discord’s native authorization dialog. Leave the optional message ID blank for this first installation.
7. After both accounts and the repository/branches are connected, choose widgets, continue to appearance and refresh settings, then continue to installation. Verify the preview updates when changing commit-message visibility, heatmap length and timezone.
8. Install the dashboard.
9. Verify the generated GitHub Actions workflow and repository secret.
10. Manually trigger the workflow.
11. Verify the Discord dashboard is rendered.
12. Run the workflow again and confirm the existing message is edited, not duplicated.

Each automatic dashboard tracks one repository; choose **Create a new dashboard** to add another dashboard for the same repository. Manual workflows can combine multiple repositories. To move or recover a deleted dashboard post, select the dashboard, choose **Change channel or replace deleted message**, connect Discord, select the target channel and save. The previous post is left in place. If a post is deleted, updates fail with recovery instructions rather than repeatedly posting new messages. The optional message ID can only reuse a message owned by the webhook returned by Discord. Newly authorized webhooks normally cannot edit older messages; use manual setup with the original webhook in that case. No channel-history permission or bot is required.

## 14. Public frontend

GitHub Pages: https://arniox.github.io/GitMetrics/
Hosted setup: https://gitmetrics-setup.gitmetrics.workers.dev
Source files: docs/index.html, docs/app.js, docs/style.css, docs/hosted.json
The official hosted setup is linked in docs/hosted.json. GitHub Pages opens that secure Worker origin automatically; append ?manual=1 to the Pages URL for explicit manual setup. Live end-to-end provider installation must still be verified before announcing a public launch.

## 15. Security and privacy

Never commit client secrets, webhook URLs, private keys or OAuth tokens. Keep redirect URIs exact. Grant GitHub App access only to selected repositories. Review widgets before sharing private repository activity with Discord members. Cloudflare is only required for automatic setup; installed dashboards refresh independently through GitHub Actions. Monitor free-tier usage and GitHub Actions quotas.
