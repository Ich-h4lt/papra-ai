**papra-ai** is a fork of [Papra](https://github.com/papra-hq/papra), the minimalistic document management and archiving platform. It follows Papra's releases and adds a few features and fixes on top. AI processing, duplicate detection and database backups are **opt-in** by configuration. The fixes, the page count and the OCR action work without configuration.

This wiki documents what papra-ai adds. For everything else (installation, storage, authentication, API, …) the [Papra documentation](https://docs.papra.app) applies.

> This wiki is published from the [documentation sources in the papra-ai repository](https://github.com/Ich-h4lt/papra-ai/tree/main/docs/wiki). Submit documentation changes through pull requests against that directory. Direct wiki edits may be overwritten by the publishing workflow.

## What papra-ai adds

| Feature | Since | Page |
| --- | --- | --- |
| **AI processing:** reviewed AI suggestions for date, name, type, tags and a summary, for many documents at once | 26.7.1-ai.3 | [[AI processing]] |
| **Duplicate detection:** finds documents that are almost the same, e.g. a letter scanned twice | 26.7.1-ai.3 | [[Duplicate detection]] |
| **Page count and OCR:** page count of PDFs, re-read the text of a PDF with OCR | 26.7.1-ai.4 | [[Page count and OCR]] |
| **Database backups:** scheduled, verified backups of the SQLite database | 26.7.1-ai.2 | [[Database backups]] |
| **Fixes:** sign-in with OIDC providers without a `name` claim, tagging rules with API keys | 26.7.1-ai.1 | [[Fixes to Papra]] |

## Getting started

1. [[Installation and updates]]: images, versions, release candidates, how to update.
2. [[Configuration]]: how the configuration file and environment variables work, with an example for all papra-ai features.
3. Enable the features you want, one at a time.

## Links

- [Releases and release notes](https://github.com/Ich-h4lt/papra-ai/releases)
- [Roadmap](https://github.com/Ich-h4lt/papra-ai/issues/14)
- [Issues](https://github.com/Ich-h4lt/papra-ai/issues): bugs, questions and ideas
- [Contributing](https://github.com/Ich-h4lt/papra-ai/blob/main/CONTRIBUTING.md)
