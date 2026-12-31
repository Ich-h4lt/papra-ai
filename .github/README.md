# papra-ai

An unofficial variant of [Papra](https://github.com/papra-hq/papra), the open-source document archiving platform, with AI-assisted document review and a few fixes on top.

> **papra-ai is not affiliated with or endorsed by the Papra project.** All credit for Papra goes to its authors and contributors. papra-ai is licensed under AGPL-3.0, like Papra.

## What is different

| Change                                                                                                                                                                  | Since       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Fix: sign-in with OAuth providers that send no `name` claim, e.g. Synology SSO ([papra-hq/papra#1561](https://github.com/papra-hq/papra/issues/1561))                   | 26.7.1-ai.1 |
| Fix: tagging rule routes accept API keys ([papra-hq/papra#1594](https://github.com/papra-hq/papra/issues/1594))                                                         | 26.7.1-ai.1 |
| Scheduled database backups, verified and caught up after downtime ([guide](../apps/docs/src/content/docs/03-guides/14-database-backups.mdx))                            | 26.7.1-ai.2 |
| AI processing: suggestions for date, name, type, tags and a summary, checked by a human before saving ([wiki](https://github.com/Ich-h4lt/papra-ai/wiki/AI-processing)) | 26.7.1-ai.3 |
| Duplicate detection: finds documents that are almost the same, e.g. a letter scanned twice ([wiki](https://github.com/Ich-h4lt/papra-ai/wiki/Duplicate-detection))      | 26.7.1-ai.3 |
| Page count of PDFs, and re-reading the text of a PDF with OCR; the file stays unchanged ([wiki](https://github.com/Ich-h4lt/papra-ai/wiki/Page-count-and-OCR))          | 26.7.1-ai.4 |

AI processing, duplicate detection and database backups are opt-in by configuration. The fixes, the page count and the OCR action work without configuration.

## Versions

papra-ai only builds on Papra **releases**. Each papra-ai release is one Papra release plus the changes above:
`<papra version>-ai.<n>`, for example `26.7.1-ai.4`.

## Docker

```
ghcr.io/ich-h4lt/papra-ai:26.7.1-ai.4-rootless
```

Tags: `<version>-rootless` (= `<version>`), `<version>-root`, `latest-rootless` (= `latest`), `latest-root`.
Configuration is the same as for Papra, see the [Papra documentation](https://docs.papra.app). Settings added by papra-ai are documented in the [wiki](https://github.com/Ich-h4lt/papra-ai/wiki/Configuration).

## Contributing

Contributions are welcome, including AI-assisted ones under clear rules. See [CONTRIBUTING.md](../CONTRIBUTING.md).
Bugs in Papra itself (not caused by papra-ai) belong to [papra-hq/papra](https://github.com/papra-hq/papra/issues).

## Security

Please report vulnerabilities privately, see [SECURITY.md](../SECURITY.md).

## License

[AGPL-3.0](../LICENSE), like Papra.
