papra-ai is configured exactly like Papra: with a configuration file, with environment variables, or both. This page explains how that works and shows the settings of the papra-ai features. The complete list of Papra's own settings is in the [Papra configuration reference](https://docs.papra.app/self-hosting/configuration).

## Configuration file

Papra reads a file named `papra.config.<ext>` with [c12](https://github.com/unjs/c12). YAML is the most readable choice: `papra.config.yaml`. JSON, TOML, JS and TS work too.

| Where | Directory |
| --- | --- |
| Docker image | `/app/app-data/` (the data volume), so `/app/app-data/papra.config.yaml` |
| Any other directory | set `PAPRA_CONFIG_DIR`, e.g. `PAPRA_CONFIG_DIR=/config` with a volume mounted at `/config` |
| Without Docker | the working directory of the server |

The file is read **once at start**. After a change, restart the container; recreating it is not needed.

Keep the file private: it usually holds secrets such as `auth.secret`, OAuth client secrets and AI provider API keys. With the rootless image, the file must be readable by the user running Papra.

## Environment variables

Every setting also has an environment variable. **Environment variables win over the file.** The keys of the file follow the structure of the settings, the environment variables have their own names:

| `papra.config.yaml` | Environment variable |
| --- | --- |
| `ai.isEnabled` | `AI_IS_ENABLED` |
| `ai.adapters.openai.apiKey` | `OPENAI_API_KEY` |
| `aiProcessing.isEnabled` | `AI_PROCESSING_ENABLED` |
| `duplicateDetection.numberThreshold` | `DUPLICATE_DETECTION_NUMBER_THRESHOLD` |
| `databaseBackup.cron` | `DATABASE_BACKUP_CRON` |

The tables on the feature pages list both names for every setting.

Some variables are already set by the Docker image (e.g. the database URL, the document storage path and `PAPRA_CONFIG_DIR`). Since they win over the file, change those paths through your volumes, not in the file.

If a value is invalid, Papra logs which setting is wrong and does not start.

## Example: all papra-ai features

Only the papra-ai parts are shown; add them to your existing configuration. The values are examples or the defaults.

```yaml
# AI provider, shared by Papra's auto tagging and papra-ai's AI processing.
# Any OpenAI-compatible provider works through the openai adapter.
ai:
  isEnabled: true
  adapters:
    openai:
      baseUrl: https://api.openai.com/v1
      apiKey: sk-...

# Papra's own auto tagging. It is available as soon as ai.isEnabled is true
# (organizations still have to switch it on). Disable it if you only want
# reviewed suggestions from AI processing.
autoTagging:
  isEnabled: false

# AI processing, see the "AI processing" page
aiProcessing:
  isEnabled: true
  defaultModelId: openai://gpt-4o-mini
  reasoningEffortLevels: low,medium,high   # optional
  defaultReasoningEffort: medium           # optional
  maxOutputTokens: 8000
  timeoutSeconds: 180
  concurrency: 5
  maxRetries: 2

# Duplicate detection, see the "Duplicate detection" page
duplicateDetection:
  isEnabled: true
  textThreshold: 0.55
  numberThreshold: 0.9

# Database backups, see the "Database backups" page
databaseBackup:
  isEnabled: true
  cron: '0 4 * * *'
  retentionCount: 14
```

Set `TZ` (e.g. `TZ=Europe/Berlin`) on the container so that cron schedules and dates in the logs use your time zone.

## Settings that are not in the file

Some papra-ai settings are made per organization in the interface, by owners and admins:

- **Organization settings → AI processing:** prompt, name template, tag prefixes, required fields (see [[AI processing]]).

The configuration file only decides whether a feature is available on the instance and how it runs.

## Checking the configuration

- `GET /api/config` shows the public part of the configuration, e.g. whether `aiProcessing` and `duplicateDetection` are enabled. Secrets are never included.
- The start of the log shows errors in the configuration, and feature messages such as `AI processing queue started` or `Database backup task registered`.
