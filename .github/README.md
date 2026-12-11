# papra-ai

An unofficial variant of [Papra](https://github.com/papra-hq/papra), the open-source document archiving platform, with AI-assisted document review and a few fixes on top.

> **papra-ai is not affiliated with or endorsed by the Papra project.** All credit for Papra goes to its authors and contributors. papra-ai is licensed under AGPL-3.0, like Papra.

## What is different

| Change                                                                                                                                                | Status      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Fix: sign-in with OAuth providers that send no `name` claim, e.g. Synology SSO ([papra-hq/papra#1561](https://github.com/papra-hq/papra/issues/1561)) | 26.7.1-ai.1 |
| Fix: tagging rule routes accept API keys ([papra-hq/papra#1594](https://github.com/papra-hq/papra/issues/1594))                                       | 26.7.1-ai.1 |
| Scheduled database backups, verified and caught up after downtime ([guide](../apps/docs/src/content/docs/03-guides/14-database-backups.mdx))          | 26.7.1-ai.2 |
| AI review: suggestions for date, name, subject, summary, document type and tags, checked by a human before saving                                     | planned     |
| Forced OCR reprocessing: re-reads every page and replaces the file with a searchable PDF, keeping the document                                        | planned     |

All additions are opt-in. Without the extra configuration, papra-ai behaves like Papra.

## Versions

papra-ai only builds on Papra **releases**. Each papra-ai release is one Papra release plus the changes above:
`<papra version>-ai.<n>`, for example `26.7.1-ai.1`.

## Docker

```
ghcr.io/ich-h4lt/papra-ai:26.7.1-ai.1-rootless
```

Tags: `<version>-rootless` (= `<version>`), `<version>-root`, `latest-rootless` (= `latest`), `latest-root`.
Configuration is the same as for Papra, see the [Papra documentation](https://docs.papra.app). Settings added by papra-ai are documented in this repository.

## Contributing

Contributions are welcome, including AI-assisted ones under clear rules. See [CONTRIBUTING.md](../CONTRIBUTING.md).
Bugs in Papra itself (not caused by papra-ai) belong to [papra-hq/papra](https://github.com/papra-hq/papra/issues).

## Security

Please report vulnerabilities privately, see [SECURITY.md](../SECURITY.md).

## License

[AGPL-3.0](../LICENSE), like Papra.
