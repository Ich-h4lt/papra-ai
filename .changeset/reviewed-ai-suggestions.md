---
'@papra/app': patch
---

Added the server part of AI processing: AI suggestions for document date, name, type, tags and a summary, created in the background with a bounded number of parallel requests and applied only after review. The prompt and the field mapping are configurable per organization, the AI provider stays in the instance configuration. Disabled by default (`AI_PROCESSING_ENABLED`).
