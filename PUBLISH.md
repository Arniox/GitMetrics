# First publication

The initial source distribution is ready to publish as `Arniox/GitMetrics`, MIT, public. No remote repository or tag is assumed to exist until you publish it.

From the extracted GitMetrics directory, with [GitHub CLI](https://cli.github.com/) installed:

```powershell
gh auth login
gh api user --jq .login  # Verify this is Arniox before proceeding.
npm ci --ignore-scripts
npm test
git init -b main
git add .
git commit -m "Initial GitMetrics implementation"
gh repo create Arniox/GitMetrics --public --source=. --remote=origin --push
git tag v0.1.0
git push origin v0.1.0
```

If the repository already exists, stop and inspect it; do not force-push. Ensure your GitHub CLI authorization permits workflow changes; if needed use `gh auth refresh -s workflow`. The release workflow creates a release from the pushed tag.

Enable GitHub Pages in the new repository at Settings → Pages → Build and deployment → Source → GitHub Actions. Then use the Actions tab to run the Setup wizard workflow. The static wizard will appear at https://arniox.github.io/GitMetrics/ after a successful deployment.

For the optional OAuth wizard, follow the README to register both applications and either run locally or deploy a reviewed secure backend. The static website cannot securely host OAuth secrets. The Action itself does not need this server once installed.

Review CI, release and Pages logs. Test the Action on a throwaway repository and webhook before installing against sensitive private projects.
