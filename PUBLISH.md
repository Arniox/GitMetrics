# Publishing GitMetrics

GitMetrics is published from the public [Arniox/GitMetrics](https://github.com/Arniox/GitMetrics) repository under the MIT license.

## Verify a release

Run the same checks as CI from the repository root:

```powershell
npm ci --ignore-scripts
npm test
npm run test:wizard
npm ci --prefix worker
npm run check --prefix worker
npm test --prefix worker
```

Confirm the latest commit passed [CI](https://github.com/Arniox/GitMetrics/actions/workflows/ci.yml). Review the [existing releases](https://github.com/Arniox/GitMetrics/releases) and choose a new semantic version. Preserve existing tags and the `Arniox/GitMetrics@<version>` usage path. Keep the wizard and README pinned to a published compatible version until the new tag exists.

## Publish to GitHub Marketplace

1. Open [action.yml](https://github.com/Arniox/GitMetrics/blob/main/action.yml) and use the Marketplace release link, or open [Draft a new release](https://github.com/Arniox/GitMetrics/releases/new).
2. Enable **Publish this Action to the GitHub Marketplace**. The repository owner must accept the Marketplace Developer Agreement if prompted.
3. Confirm GitHub accepts the name, description and branding. Choose Reporting as the primary category and Utilities as the optional secondary category if offered.
4. Select a new version tag targeting the tested commit, enter a release title and summarize the changes. Review the release before publishing.
5. Publish manually and complete any authentication prompt. Verify the release and Marketplace listing.

GitHub's [official Marketplace publishing guide](https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace) describes the current requirements.

For a normal release without Marketplace publication, pushing a new `v*.*.*` tag triggers CI checks and the release workflow, which creates the release unless it already exists.

## Hosted setup site

The [hosted wizard](https://gitmetrics-setup.gitmetrics.workers.dev/) runs separately from the Action. Follow [SETUP.md](SETUP.md) and [worker/README.md](worker/README.md) for Cloudflare Worker deployment, migrations and secret configuration. GitHub Pages uses the Setup wizard workflow. Updating Marketplace metadata alone does not require deploying the Worker.

Test automatic installation against a disposable repository and Discord channel before inviting public users.
