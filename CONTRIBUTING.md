# Contributing

Thank you for contributing to GitMetrics!

- Open an issue for major changes, describing the problem and expected behaviour.
- Use Node 22+, npm, and Git. Run `npm ci --ignore-scripts`, `npm test` and `npm run demo`.
- Add tests for new functionality, including time boundary cases, empty data, malformed configuration, and privacy or permission effects.
- Never include real tokens/webhook URLs, private commit data, or personal information in tests or examples.
- Keep configuration backwards compatible within a release and update README/wizard controls when changing settings.
- Use pull requests against main; maintainers tag semantic versions after CI passes. Pin a reviewed release SHA in production.
- Report vulnerabilities privately to the maintainer using GitHub private vulnerability reporting if enabled. Do not include secret values in public issues.

Contributions are licensed under the MIT license.
