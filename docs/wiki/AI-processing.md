AI processing lets an AI model suggest the **date, name, type, tags and a summary** of your documents. You review every suggestion and apply it, or dismiss it. **Nothing changes in a document before you apply a suggestion.**

It is different from Papra's auto tagging, which tags new documents directly. AI processing is made for working through an archive: many documents at once, reviewed side by side, with a consistent naming scheme.

## Enabling it

1. Configure an AI provider as described in Papra's [LLM configuration guide](https://docs.papra.app/guides/llm-configuration). Any OpenAI-compatible provider works, local ones (Ollama, LM Studio, vLLM) included, and Anthropic.
2. Enable AI processing in the [[Configuration]] and restart:

```yaml
ai:
  isEnabled: true
autoTagging:
  isEnabled: false        # optional: keep Papra's auto tagging off
aiProcessing:
  isEnabled: true
  defaultModelId: openai://gpt-4o-mini
```

3. As owner or admin, open **Organization settings → AI processing** and set up the prompt and fields (see below).

The menu entry **AI processing** and the **AI suggestion** button on documents appear once it is enabled.

## Settings of the instance

| `papra.config.yaml` | Environment variable | Default | Meaning |
| --- | --- | --- | --- |
| `aiProcessing.isEnabled` | `AI_PROCESSING_ENABLED` | `false` | Enables AI processing. Needs `ai.isEnabled` and a configured provider. |
| `aiProcessing.defaultModelId` | `AI_PROCESSING_MODEL` (or `AI_DEFAULT_MODEL`) | – | Default model, `<adapter>://<model>`. Users can pick another model of a configured provider. |
| `aiProcessing.reasoningEffortLevels` | `AI_PROCESSING_REASONING_EFFORT_LEVELS` | empty | Reasoning effort levels users can choose, comma separated, e.g. `low,medium,high`. Sent as `reasoning_effort` to OpenAI-compatible providers. Empty: never sent. |
| `aiProcessing.defaultReasoningEffort` | `AI_PROCESSING_DEFAULT_REASONING_EFFORT` | – | Preselected level, one of the levels above. |
| `aiProcessing.maxOutputTokens` | `AI_PROCESSING_MAX_OUTPUT_TOKENS` | `8000` | Maximum output per suggestion. **Reasoning tokens count too**: with high reasoning effort, raise it. |
| `aiProcessing.maxContentChars` | `AI_PROCESSING_MAX_CONTENT_CHARS` | `20000` | How much of the document text is sent. |
| `aiProcessing.concurrency` | `AI_PROCESSING_CONCURRENCY` | `5` | Requests running at the same time, for the whole instance. |
| `aiProcessing.timeoutSeconds` | `AI_PROCESSING_TIMEOUT_SECONDS` | `180` | Maximum duration of one request. |
| `aiProcessing.maxRetries` | `AI_PROCESSING_MAX_RETRIES` | `2` | Retries after HTTP 429, 5xx or a connection error (OpenAI-compatible providers), respecting the provider's retry-after, at most 30 s. |
| `aiProcessing.pollIntervalMs` | `AI_PROCESSING_POLL_INTERVAL_MS` | `2000` | How often the queue looks for new requests. |
| `aiProcessing.modelListCacheSeconds` | `AI_PROCESSING_MODEL_LIST_CACHE_SECONDS` | `600` | How long the list of available models is cached. |

## Settings of an organization

**Organization settings → AI processing**, changed by owners and admins, read-only for members.

- **Prompt:** instructions for the AI, in any language. The answer format, the existing types, people and tags are added automatically. "Restore default" brings back the built-in prompt.
- **Name template:** how the new document name is built, with the placeholders `{date}`, `{sender}`, `{type}`, `{subject}` and `{who}`, e.g. `{date}-{sender}-{type}-{subject}-{who}` → `20260301-ACME-Invoice-Car-Jane.pdf`. The date is written as `YYYYMMDD`, the file extension is kept. Empty: names are not changed.
- **Type tag prefix:** tags starting with this prefix are document types, e.g. `Type:` for `Type: Invoice`. A document gets exactly one type. Empty: no type field.
- **Person and group tag prefixes:** e.g. `Person:, Group:`. The AI picks who the document concerns from these tags. Empty: no "who" field.
- **Ignored tag prefixes:** e.g. `Status:`. The AI neither sees nor suggests these tags.
- **Summary in the notes:** appends the AI's summary to the notes of the document when applying.
- **New tags:** allows the AI to suggest new tags and types, at most 3 per document. They are only created when you apply them.
- **Required fields:** a suggestion can only be applied when these fields are filled (date, type, sender, subject, who, new name).
- **Take over reviewed documents:** once, when you switch from an earlier workflow that marked reviewed documents with a tag: all documents with that tag are marked as reviewed. The tag itself stays.

**Tip:** the quality of the suggestions depends mostly on the prompt and on good tag names. Describe your rules in the prompt (which date counts, how to name senders, when a tag applies) and give tags a description.

## Using it

### AI processing page

- **Lists:** **Open** (not reviewed yet), **Rework** (reviewed, but the notes are still empty) and, for owners and admins, **Reviewed** (to request a new suggestion). 25, 50 or 100 documents per page.
- **Model and reasoning effort** at the top, remembered by the browser.
- Select documents and **Get suggestions**. Suggestions are created on the server in the background: you can leave the page, the state is kept. **Cancel** stops queued and running requests.
- Each document shows its status: *No suggestion*, *Queued*, *Running*, *Ready to review*, *Failed* (with the reason), *Cancelled*, *Applied*, *Dismissed*.
- **Review:** date, type, sender, subject, who, the new name (follows the fields until you edit it), the summary and the tags (existing, suggested and new). Missing required fields are highlighted and block applying.
- **Apply** one document, or **Apply selected** for all complete suggestions; incomplete ones are skipped and stay. **Dismiss** throws a suggestion away.
- An overview above the list counts the suggestions (ready, failed, running), the senders, types and the most frequent tags.

### AI suggestion on a document

The **AI suggestion** button on the document page does the same for one document, in a dialog. You can close it while the suggestion is created.

### Reviewed documents

A document counts as reviewed once a suggestion was applied. This is stored by papra-ai, no tag is needed.

## Privacy

- The document text (up to `maxContentChars`) and the names and descriptions of your tags are sent to the configured provider. Choose the provider accordingly; a local model keeps everything on your server.
- Logs and stored errors only contain the kind of error and HTTP status, counters and durations, never document content, prompts or model output.

## Errors

| Message | What to do |
| --- | --- |
| API key refused (HTTP 401/403) | Check the API key of the adapter. |
| Model not found (HTTP 404) | Check the model name; the model list comes from the provider. |
| Too many requests (HTTP 429) | Lower `concurrency`; requests are retried automatically. |
| Provider error (HTTP 5xx), connection error | Usually temporary, retried automatically. |
| Answer cut off at the output token limit | Choose a lower reasoning effort or raise `maxOutputTokens`. |
| Answer could not be read | The model did not return valid JSON; try another model or a lower reasoning effort. |

Error messages stored with failed suggestions are in English.
