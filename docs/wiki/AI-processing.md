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

## Choosing an AI provider and model

AI processing does not necessarily require an expensive, high-end AI model. Smaller and faster models can provide good results for document classification, naming and tagging.

There are three common approaches:

- **Local inference:** Run a model yourself using Ollama, LM Studio or vLLM. This gives you control over your data but requires suitable hardware.
- **European inference providers:** A particularly attractive option for document archives. Several providers offer affordable, usage-based inference hosted in Europe and provide data processing agreements (DPAs). This allows you to process documents without operating your own AI hardware.
- **Other cloud providers:** Supported through the available AI adapters. Check their data processing terms before sending sensitive documents.

### Tested provider: Hetzner Inference API

Hetzner's GLM Flash model has been successfully tested with papra-ai by the project maintainer.

Hetzner is a particularly interesting option because of its:

- EU-based AI inference
- Usage-based pricing
- Zero data retention for prompts and responses
- No use of submitted content for model training
- Availability of a data processing agreement (DPA, German: AVV)
- OpenAI-compatible API

To configure Hetzner, use Papra's existing OpenAI adapter:

```yaml
ai:
  isEnabled: true
  adapters:
    openai:
      baseUrl: https://inference.hetzner.com/v1
      apiKey: YOUR_HETZNER_INFERENCE_TOKEN

aiProcessing:
  isEnabled: true
  defaultModelId: openai://zai-org/GLM-5.3-Flash
```

See the [Hetzner Inference API](https://www.hetzner.com/ai/inference-api/) for available models and current pricing, and the [data protection documentation](https://docs.hetzner.com/ai/inference-api/data-protection/) for information about data processing agreements.

### Local models

For example, to use Ollama:

```yaml
ai:
  isEnabled: true
  adapters:
    ollama:
      baseUrl: http://ollama:11434/v1

aiProcessing:
  isEnabled: true
  defaultModelId: ollama://qwen3:8b
  concurrency: 1
  timeoutSeconds: 300
```

Make sure that the model is installed and that the provider is reachable from the Papra container. Inside a Docker container, `localhost` refers to the container itself.

Start with a low concurrency when using local models and increase it according to your available hardware.

### Model selection

The model selector lists models from the adapter of the configured default model and from additional adapters configured with their own API keys.

Not every model is equally suitable for AI processing. A model should reliably follow instructions and return structured JSON responses.

Test a small set of representative documents before processing your entire archive. Compare the quality of the suggestions, response times and processing costs.

## Settings of an organization

**Organization settings → AI processing**, changed by owners and admins, read-only for members.

- **Prompt:** instructions for the AI, in any language. The answer format, the existing types, people and tags are added automatically. "Restore default" brings back the built-in prompt.
- **Name template:** how the new document name is built, with the placeholders `{date}`, `{sender}`, `{type}`, `{subject}` and `{who}`, e.g. `{date}-{sender}-{type}-{subject}-{who}` → `20260301-ACME-Invoice-Car-Jane.pdf`. The date is written as `YYYYMMDD`, the file extension is kept. Empty: names are not changed.
- **Type tag prefix:** tags starting with this prefix are document types, e.g. `Type:` for `Type: Invoice`. A document gets exactly one type. Empty: no type field.
- **Person and group tag prefixes:** e.g. `Person:, Group:`. The AI picks who the document concerns from these tags. "Who" follows the selected person and group tags until you edit it; a person who is also part of a selected group is left out, so `Person: Jane` and `Group: Jane and John` give `Jane John`. Empty: no "who" field.
- **Sender tag prefixes:** e.g. `Company:, Authority:`. The AI picks the sender from the existing tags with these prefixes, like it picks the type, and the "Sender" field shows that tag. If none fits, it suggests a new one with one of the prefixes (only when new tags are allowed, otherwise the sender stays empty).
  - **Several senders:** if a document clearly comes from more than one sender (e.g. an insurer and its broker), the AI adds the further ones as tags, at most three. The "Sender" field and `{sender}` in the name keep the main sender. Choosing a sender in the field replaces the main sender; a sender tag added from the tag list is a further sender. If the main sender is deselected, the first selected sender tag takes its place.
  - `{sender}` in the name is the tag name without prefix. Empty: the sender is free text.
- **Ignored tag prefixes:** e.g. `Status:`. The AI neither sees nor suggests these tags.
- Each prefix list (persons and groups, senders, ignored) takes up to 20 prefixes.
- **Summary in the notes:** appends the AI's summary to the notes of the document when applying.
- **New tags:** allows the AI to suggest up to three new regular tags per document and, if necessary, an additional document type tag and sender tags (the main sender and up to three further senders). New tags are only created when you apply the suggestion.
- **Required fields:** a suggestion can only be applied when these fields are filled (date, type, sender, subject, who, new name).
- **Take over reviewed documents:** once, when you switch from an earlier workflow that marked reviewed documents with a tag: all documents with that tag are marked as reviewed. The tag itself stays.

**Tip:** the quality of the suggestions depends mostly on the prompt and on good tag names. Describe your rules in the prompt (which date counts, how to name senders, when a tag applies) and give tags a description.

### How the default prompt works

The built-in prompt is designed for a personal document archive and follows these rules:

- **Date:** The issue date of the document, not a payment deadline, delivery date, service period or date of birth. If only the month and year are known, the first day of that month is used and marked as a month-only date. The date is taken from the document text, not from its file name.
- **Sender:** A short name of the sender or issuer, without its legal form.
- **Type:** The kind of document, preferably using an existing document type.
- **Subject:** A short, specific description of what the document is about, usually one to three words.
- **Who:** The person or group the document concerns, rather than people who are merely mentioned in it.
- **Summary:** One to three short sentences in the language of the document, covering its purpose, important amounts, deadlines and reference numbers. The default prompt instructs the model not to include bank account numbers or tax IDs.
- **Tags:** Existing tags that clearly apply to the document. New tags are suggested only when a relevant tag is missing.

You can customize these rules to match your own filing conventions. The required response format and the available tags are added automatically by papra-ai.

### Example: organizing a personal document archive

The following example provides a starting point for a consistent naming and tagging scheme.

| Setting | Example |
| --- | --- |
| Name template | `{date}-{sender}-{type}-{subject}-{who}` |
| Type tag prefix | `Type: ` |
| Person and group tag prefixes | `Person: `, `Group: ` |
| Sender tag prefixes | `Company: `, `Authority: ` |
| Ignored tag prefixes | `Status: ` |
| Required fields | Date, sender, type, new name |
| Summary in the notes | Enabled |
| New tags | Disabled initially |

Create a few existing tags before processing your documents, for example:

- `Type: Invoice`
- `Type: Contract`
- `Type: Notice`
- `Person: Jane`
- `Group: Family`
- `Company: ACME`
- `Insurance`
- `Household`
- `Taxes`

Add descriptions to tags wherever their meaning is not obvious.

A possible resulting document name is:

`20261201-ACME-Invoice-Car-Insurance-Jane.pdf`

Start with a small selection of documents and review the suggestions. Adjust the prompt and naming conventions until the results meet your expectations before processing larger parts of your archive.

Disabling new tags initially helps establish a consistent tagging scheme and avoids unnecessary tag proliferation.

### Summaries and existing notes

When **Summary in the notes** is enabled, the reviewed summary is appended to the document's notes instead of replacing existing notes.

- AI-generated summaries are limited to 600 characters.
- Document notes have a total limit of 2048 characters.
- Existing notes are preserved and separated from the new summary.
- An identical summary already contained in the notes is not added again.
- If there is not enough space, the summary is shortened or skipped.

The summary is only written to the document when the suggestion is applied.

## Using it

### AI processing page

- **Lists:** **Open** (not reviewed yet), **Rework** (reviewed, but the notes are still empty) and, for owners and admins, **Reviewed** (to request a new suggestion). 25, 50 or 100 documents per page.
- **Model and reasoning effort** at the top, remembered by the browser.
- Select documents and **Get suggestions**. Suggestions are created on the server in the background: you can leave the page, the state is kept. **Cancel** stops queued and running requests.
- Each document shows its status: *No suggestion*, *Queued*, *Running*, *Ready to review*, *Failed* (with the reason), *Cancelled*, *Applied*, *Dismissed*.
- **Review:** date, type, sender, subject, who, the new name (follows the fields until you edit it), the summary and the tags (existing, suggested and new). Missing required fields are highlighted and block applying.
- **Apply** one document, or **Apply selected** for all complete suggestions; incomplete ones are skipped and stay. **Dismiss** throws a suggestion away.
- An overview above the list counts the suggestions (ready, failed, running), the senders, types and the most frequent tags. Long lines show the first five values; "+ N more" expands the full list.

### Background processing and restarts

AI processing uses a separate, persistent queue. Long-running AI requests do not block Papra's regular content extraction and tagging tasks.

You can close the browser or leave the AI processing page while suggestions are being generated.

The queue and its state are stored in the database. If papra-ai is restarted while requests are running, those requests are queued again after startup.

The configured concurrency limit applies to the entire instance, not to individual users or organizations.

The AI processing runner is designed for a single worker process.

### AI suggestion on a document

The **AI suggestion** button on the document page does the same for one document, in a dialog. You can close it while the suggestion is created.

### Reviewed documents

A document counts as reviewed once a suggestion was applied. This is stored by papra-ai, no tag is needed.

## Privacy

AI processing sends the following information to the configured AI provider:

- The current document file name
- Extracted document text, up to `maxContentChars`
- The configured system prompt and response instructions
- Relevant existing tags, including their names and descriptions
- Available document types, people and groups

The original document file is not sent by AI processing. Instead, it works with the text already extracted by Papra.

If the document text exceeds `maxContentChars`, only the beginning of the text is sent. Information appearing later in the document may therefore be missing from the suggestions.

The default prompt instructs the model not to include bank account numbers or tax IDs in summaries. This does not anonymize or redact the text sent to the provider.

When choosing an AI provider, consider its processing location, retention policy, model training policy and availability of a data processing agreement (DPA).

A fully local inference setup can keep document data within your own infrastructure. European inference providers with suitable data processing agreements and privacy policies are an alternative if you do not want to operate your own AI hardware.

AI processing logs and stored error messages do not intentionally include document content, prompts or raw model responses. They contain operational information such as error types, HTTP status codes, document and organization identifiers, model identifiers, token counts and processing durations.

Using a particular provider or signing a DPA does not automatically make an installation GDPR-compliant. The operator remains responsible for assessing the complete processing setup.

## Limits

| Item | Limit |
| --- | ---: |
| Documents per suggestion request | 100 |
| Custom prompt length | 20000 characters |
| Name template length | 200 characters |
| Generated document name | 255 characters |
| Sender | 60 characters |
| Document type | 40 characters |
| Subject | 40 characters |
| Generated summary | 600 characters |
| Document notes | 2048 characters |
| New regular tags per suggestion | 3 |
| Tag prefix length | 32 characters |
| Person/group, sender or ignored tag prefixes | 20 per list |

An additional document type tag may be suggested if the document type does not exist yet and new tags are allowed.

The amount of document text sent to the provider and the maximum number of output tokens can be configured at instance level.

## Errors

| Message | What to do |
| --- | --- |
| API key refused (HTTP 401/403) | Check the API key of the adapter. |
| Model not found (HTTP 404) | Check the model name; the model list comes from the provider. |
| Too many requests (HTTP 429) | Lower `concurrency`; requests are retried automatically. |
| Provider error (HTTP 5xx), connection error | Usually temporary, retried automatically. |
| Answer cut off at the output token limit | Choose a lower reasoning effort or raise `maxOutputTokens`. |
| Answer could not be read | The model did not return valid JSON; try another model or a lower reasoning effort. |
| The model could not find the required information | Check the extracted document text and OCR quality. |
| The AI provider did not answer within the configured timeout | Increase `timeoutSeconds`, reduce concurrency or try a faster model. |

Error messages stored with failed suggestions are in English.

### Missing or incomplete document text

AI processing relies on Papra's extracted document text. It does not perform OCR itself.

If a scanned document contains no usable text or the extracted text is incomplete, the model may fail to find the required information and report an error or return an incomplete suggestion.

If this happens:

1. Check whether Papra has successfully extracted the document text.
2. Check the scan quality and OCR configuration.
3. Reprocess the document's content extraction if necessary. If the PDF has an incomplete text layer, use **Re-read text (OCR)**, see [[Page count and OCR]].
4. Request a new AI suggestion once usable text is available.

Increasing the output token limit or switching to a more powerful model does not resolve missing input text.
