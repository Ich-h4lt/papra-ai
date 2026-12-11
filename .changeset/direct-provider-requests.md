---
'@papra/app': patch
---

AI processing calls OpenAI-compatible providers directly: clear errors for refused API keys, unknown models, rate limits and answers cut off at the output token limit, retries for rate limits and server errors (`AI_PROCESSING_MAX_RETRIES`), and no provider texts or model output in errors or logs.
