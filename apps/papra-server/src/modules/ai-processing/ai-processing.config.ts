import * as v from 'valibot';
import type { AppConfigDefinition } from '../config/config.types';
import { AI_DEFAULT_MODEL_ENV_KEY } from '../ai/ai.constants';
import { aiModelIdSchema } from '../ai/ai.schemas';
import { booleanishSchema } from '../config/config.schemas';
import {
  coercedPositiveIntegerSchema,
  coercedStrictlyPositiveIntegerSchema,
} from '../shared/schemas/number.schemas';

const reasoningEffortSchema = v.pipe(v.string(), v.trim(), v.regex(/^[a-z]{1,16}$/));

const reasoningEffortLevelsSchema = v.union([
  v.array(reasoningEffortSchema),
  v.pipe(
    v.string(),
    v.transform((value) =>
      value
        .split(',')
        .map((level) => level.trim())
        .filter(Boolean),
    ),
    v.array(reasoningEffortSchema),
  ),
]);

export const aiProcessingConfig = {
  isEnabled: {
    doc: 'Whether AI processing (reviewed AI suggestions for document date, name and tags) is available. Needs global AI features too, with `AI_IS_ENABLED`, and a configured AI adapter.',
    schema: booleanishSchema,
    env: 'AI_PROCESSING_ENABLED',
    default: false,
  },
  defaultModelId: {
    doc: 'Default AI model for AI processing, the format is <adapterId>://<modelName>, e.g. "ollama://llama3.1:8b". Users can pick another model of a configured adapter.',
    schema: v.optional(aiModelIdSchema),
    env: ['AI_PROCESSING_MODEL', AI_DEFAULT_MODEL_ENV_KEY],
    default: undefined,
  },
  concurrency: {
    doc: 'Maximum number of AI processing requests running at the same time, for the whole instance.',
    schema: coercedStrictlyPositiveIntegerSchema,
    env: 'AI_PROCESSING_CONCURRENCY',
    default: 5,
  },
  timeoutSeconds: {
    doc: 'Maximum duration of a single AI request, in seconds.',
    schema: coercedStrictlyPositiveIntegerSchema,
    env: 'AI_PROCESSING_TIMEOUT_SECONDS',
    default: 180,
  },
  maxContentChars: {
    doc: 'Maximum number of characters of the document text sent to the AI provider.',
    schema: coercedStrictlyPositiveIntegerSchema,
    env: 'AI_PROCESSING_MAX_CONTENT_CHARS',
    default: 20_000,
  },
  maxOutputTokens: {
    doc: 'Maximum number of output tokens per request (reasoning tokens included).',
    schema: coercedStrictlyPositiveIntegerSchema,
    env: 'AI_PROCESSING_MAX_OUTPUT_TOKENS',
    default: 8_000,
  },
  maxRetries: {
    doc: "How often a request to an OpenAI-compatible provider is retried after a rate limit (HTTP 429), a server error (HTTP 5xx) or a connection error. The provider's retry-after header is respected, at most 30 seconds.",
    schema: coercedPositiveIntegerSchema,
    env: 'AI_PROCESSING_MAX_RETRIES',
    default: 2,
  },
  reasoningEffortLevels: {
    doc: 'Reasoning effort levels users can choose from, comma separated (e.g. "low,medium,high"). Sent as `reasoning_effort` to OpenAI-compatible providers. Empty: no reasoning effort is sent.',
    schema: reasoningEffortLevelsSchema,
    env: 'AI_PROCESSING_REASONING_EFFORT_LEVELS',
    default: [],
  },
  defaultReasoningEffort: {
    doc: 'Default reasoning effort, one of the configured levels. Unset: no reasoning effort is sent unless the user picks one.',
    schema: v.optional(reasoningEffortSchema),
    env: 'AI_PROCESSING_DEFAULT_REASONING_EFFORT',
    default: undefined,
  },
  pollIntervalMs: {
    doc: 'How often the AI processing queue looks for new requests, in milliseconds.',
    schema: coercedStrictlyPositiveIntegerSchema,
    env: 'AI_PROCESSING_POLL_INTERVAL_MS',
    default: 2_000,
  },
  modelListCacheSeconds: {
    doc: 'How long the list of models fetched from the AI providers is cached, in seconds.',
    schema: coercedStrictlyPositiveIntegerSchema,
    env: 'AI_PROCESSING_MODEL_LIST_CACHE_SECONDS',
    default: 600,
  },
} as const satisfies AppConfigDefinition;
