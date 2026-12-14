papra-ai is configured exactly like Papra: with a configuration file, with environment variables, or both. This page explains how that works and shows the settings of the papra-ai features. The complete list of Papra's own settings is in the [Papra configuration reference](https://docs.papra.app/self-hosting/configuration).

## Configuration file

Papra reads a file named `papra.config.<ext>` with [c12](https://github.com/unjs/c12). YAML is the most readable choice: `papra.config.yaml`. JSON, TOML, JS and TS work too.

| Where | Directory |
| --- | --- |
| Docker image | `/app/app-data/` (the data volume), so `/app/app-data/papra.config.yaml` |
| Any other directory | set `PAPRA_CONFIG_DIR`, e.g. `PAPRA_CONFIG_DIR=/config` with a volume mounted at `/config` |
| Without Docker | the working directory of the server |

The file is read **once at start**. See [Applying configuration changes](#applying-configuration-changes) for how to apply changes.

Keep the file private: it usually holds secrets such as `auth.secret`, OAuth client secrets and AI provider API keys. With the rootless image, the file must be readable by the user running Papra.

### Default Docker paths

Both the standard and rootless Docker images use `/app` as their working directory.

| Purpose | Default container path |
| --- | --- |
| Persistent application data | `/app/app-data/` |
| Configuration file | `/app/app-data/papra.config.yaml` |
| SQLite database | `/app/app-data/db/db.sqlite` |
| Document storage | `/app/app-data/documents/` |
| Database backups | `/app/app-data/db/backups/` |

The default data directory should be mounted as a persistent volume.

The Docker images already define the following environment variables:

| Environment variable | Value |
| --- | --- |
| `PAPRA_CONFIG_DIR` | `./app-data` |
| `DATABASE_URL` | `file:./app-data/db/db.sqlite` |
| `DOCUMENT_STORAGE_FILESYSTEM_ROOT` | `./app-data/documents` |

These environment variables take precedence over corresponding configuration file settings.

For rootless installations, ensure that the container user has the necessary read and write permissions for the mounted data directory.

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

### Configuration precedence

Configuration values are resolved in the following order, from highest to lowest priority:

1. Environment variables
2. Values from the configuration file
3. Built-in defaults

You can combine both configuration methods. For example, keep general settings in `papra.config.yaml` and provide sensitive API keys through environment variables.

If a setting in the configuration file appears to have no effect, check whether the corresponding environment variable is already set.

### Configuration value types

Use the appropriate value types in YAML:

| Type | Example |
| --- | --- |
| Boolean | `true` or `false` |
| Integer | `180` |
| Decimal | `0.55` |
| String | `'openai://gpt-4o-mini'` |
| Cron expression | `'0 4 * * *'` |
| List | `[low, medium, high]` |

Boolean environment variables also accept values such as `1` and `0`.

The duplicate detection similarity thresholds must be between 0 and 1. Concurrency, timeouts, token limits and backup retention counts must be positive integers.

AI processing retries can be set to `0` to disable automatic retries.

The configuration file loader does not automatically load `.env` files. Docker Compose can read `.env` files for variable substitution, but the variables must still be passed into the container.

### Applying configuration changes

The configuration is loaded at application startup. Changes are not applied dynamically.

The required action depends on how the configuration was changed:

| Change | Required action |
| --- | --- |
| Mounted configuration file | Restart the container |
| Environment variables in Docker Compose | Recreate the container |
| Volume mappings | Recreate the container |
| Organization settings in the web interface | No container restart required |

After editing a mounted configuration file:

```bash
docker compose restart papra
```

After changing environment variables or volume mappings:

```bash
docker compose up -d papra
```

These examples assume that the Compose service is named `papra`. Adjust the service name to match your installation.

Recreating a container does not delete its persistent data, provided the existing data volumes remain attached. Do not remove the data volumes when applying configuration changes.

## Feature dependencies

All additional papra-ai features are disabled by default and can be enabled independently.

| Feature | Required configuration |
| --- | --- |
| AI processing | `ai.isEnabled: true`, `aiProcessing.isEnabled: true`, a usable AI provider and model |
| Papra auto tagging | `ai.isEnabled: true`, `autoTagging.isEnabled: true`, organization-level activation |
| Duplicate detection | `duplicateDetection.isEnabled: true` |
| Database backups | `databaseBackup.isEnabled: true`, a local, unencrypted SQLite database |

Duplicate detection and database backups do not require an AI provider.

AI processing and Papra's automatic AI tagging are separate features. They can be used together or independently.

Note that Papra's auto tagging is available by default when global AI features are enabled. If you only want manually reviewed AI suggestions, explicitly disable `autoTagging.isEnabled`.

AI processing and duplicate detection rely on extracted document text. Ensure that document content extraction and OCR are working correctly before using these features.

### Shared and feature-specific AI models

The AI provider configuration is shared between Papra's auto tagging and papra-ai's AI processing.

You can define a global default model or configure a separate model for each feature.

| Configuration key | Environment variable |
| --- | --- |
| `ai.defaultModelId` | `AI_DEFAULT_MODEL` |
| `aiProcessing.defaultModelId` | `AI_PROCESSING_MODEL` |
| `autoTagging.modelId` | `AUTO_TAGGING_MODEL` |

Example:

```yaml
ai:
  isEnabled: true
  defaultModelId: openai://gpt-4o-mini

aiProcessing:
  isEnabled: true
  defaultModelId: openai://gpt-4o-mini

autoTagging:
  isEnabled: false
```

If no AI processing-specific model is configured, AI processing falls back to the global default model.

Model identifiers use the format `<adapter>://<model>`.

For provider recommendations, European inference providers, local models and tested configurations, see [[AI processing]].

Reasoning effort settings are optional and should only be configured if the selected provider and model support them. Leaving the reasoning effort levels empty prevents AI processing from sending the reasoning effort parameter.

## Managing secrets

Configuration files may contain sensitive information, including:

- Authentication secrets
- OAuth client secrets
- AI provider API keys
- Database credentials
- Email service credentials

Do not commit configuration files containing real credentials to a public or private source code repository.

You can keep non-sensitive configuration in `papra.config.yaml` and supply secrets through environment variables.

For example, in an existing Docker Compose service:

```yaml
environment:
  OPENAI_API_KEY: ${OPENAI_API_KEY}
```

The corresponding local `.env` file can contain:

```dotenv
OPENAI_API_KEY=your-provider-api-key
```

Protect the `.env` file and exclude it from version control.

Environment variables are not an encrypted secret store. Users with sufficient access to the Docker host may still be able to inspect them.

When sharing configuration files or troubleshooting information, remove credentials and other sensitive values first.

## Example: all papra-ai features

The following example enables all additional papra-ai features. Add the relevant sections to your existing Papra configuration.

All numerical values shown are the built-in defaults unless otherwise noted.

```yaml
# Shared AI provider configuration.
# Replace the endpoint and model with those of your chosen provider.
ai:
  isEnabled: true
  adapters:
    openai:
      baseUrl: https://api.openai.com/v1
      # Provide OPENAI_API_KEY through the container environment.

# Papra's automatic AI tagging.
# Disabled here to use reviewed AI suggestions only.
autoTagging:
  isEnabled: false

# Reviewed AI suggestions.
aiProcessing:
  isEnabled: true
  defaultModelId: openai://gpt-4o-mini

  maxOutputTokens: 8000
  maxContentChars: 20000
  timeoutSeconds: 180
  concurrency: 5
  maxRetries: 2
  pollIntervalMs: 2000
  modelListCacheSeconds: 600

  # Optional, only for compatible providers and models:
  # reasoningEffortLevels: [low, medium, high]
  # defaultReasoningEffort: medium

# Near-duplicate document detection.
duplicateDetection:
  isEnabled: true
  textThreshold: 0.55
  numberThreshold: 0.9
  maxCandidates: 50

# Scheduled SQLite database backups.
databaseBackup:
  isEnabled: true
  cron: '0 4 * * *'
  retentionCount: 14
  # Optional custom backup directory:
  # directory: /app/app-data/db/backups
```

Set `TZ` on the container, for example `TZ=Europe/Berlin`, to configure the server time zone used for backup scheduling.

Database backups cover the database only. Back up the document storage and configuration separately.

You do not need to explicitly configure every setting shown above. Omitted settings use their built-in defaults.

See the individual feature pages for detailed explanations:

- [[AI processing]]
- [[Duplicate detection]]
- [[Database backups]]

## Settings that are not in the file

Some papra-ai settings are made per organization in the interface, by owners and admins:

- **Organization settings → AI processing:** prompt, name template, tag prefixes, required fields (see [[AI processing]]).

The configuration file only decides whether a feature is available on the instance and how it runs.

## Checking the configuration

Papra validates its configuration during startup. Invalid values can prevent the application from starting.

To inspect the startup logs of a Docker Compose installation:

```bash
docker compose logs --tail=100 papra
```

To follow the logs while restarting the application:

```bash
docker compose logs -f papra
```

Look for configuration errors and feature-specific startup messages, such as:

- `Invalid configuration`
- `AI processing queue started`
- `Database backup task registered`

The `GET /api/config` endpoint exposes selected public configuration values, including the availability of AI processing, auto tagging and duplicate detection.

For example:

```bash
curl -fsS http://localhost:1221/api/config
```

Adjust the URL to match your installation.

The public configuration endpoint does not expose API keys or authentication secrets. It is not a complete dump of the effective server configuration.

An enabled AI processing flag does not confirm that the configured AI provider is reachable, that its credentials are valid or that the selected model works.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| Application fails to start | YAML syntax, invalid configuration values and startup logs |
| Configuration file changes have no effect | `PAPRA_CONFIG_DIR`, file permissions, environment variable overrides and container restart |
| Environment variable changes have no effect | Recreate the container with the updated environment |
| AI processing is missing | Both `ai.isEnabled` and `aiProcessing.isEnabled` |
| AI suggestions fail | Provider URL, API key, model identifier and extracted document text |
| Local AI provider is unreachable | Docker networking; `localhost` refers to the Papra container |
| Unexpected automatic tagging | `autoTagging.isEnabled` and organization settings |
| Duplicate detection is missing | `duplicateDetection.isEnabled` |
| Database backups do not appear | Backup activation, database type, directory permissions, schedule and server logs |
| Backups run at an unexpected time | Container time zone and cron expression |

Change one setting at a time when troubleshooting. This makes it easier to identify which change resolves or causes a problem.
