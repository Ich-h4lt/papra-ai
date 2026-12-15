import type { ChatMiddleware } from '@tanstack/ai';
import type { EventServices } from '../app/events/events.services';
import type { Config } from '../config/config.types';
import type { CustomPropertiesRepository } from '../custom-properties/custom-properties.repository';
import type { DocumentsRepository } from '../documents/documents.repository';
import type { OrganizationsRepository } from '../organizations/organizations.repository';
import type { Logger } from '../shared/logger/logger';
import type { TagsRepository } from '../tags/tags.repository';
import type { AiProcessingField } from './ai-processing.constants';
import type { AiProcessingRepository } from './ai-processing.repository';
import type {
  AiProcessingModel,
  AiProcessingSettings,
  AiProcessingSuggestion,
  AiProcessingTag,
} from './ai-processing.types';
import { EventType, chat as tanstackChat } from '@tanstack/ai';
import { toStandardJsonSchema } from '@valibot/to-json-schema';
import { parseModelId } from '../ai/ai.models';
import { modelAdapterFactories } from '../ai/adapters/ai-adapters.registry';
import { resolveTextAdapter } from '../ai/adapters/ai-adapters.usecases';
import {
  AiProviderRequestError,
  requestOpenAiCompatibleJson,
  toAiProviderRequestError,
} from './ai-processing.provider-client';
import { OPENAI_COMPATIBLE_ADAPTERS } from '../ai/adapters/openai-compatible/openai-compatible.providers';
import { enrichAndFormatDocumentForApi, updateDocument } from '../documents/documents.usecases';
import { createDocumentNotFoundError } from '../documents/documents.errors';
import { ORGANIZATION_ROLES } from '../organizations/organizations.constants';
import { createLogger } from '../shared/logger/logger';
import { createTagNotFoundError } from '../tags/tags.errors';
import { applyTagsToDocuments, createTag } from '../tags/tags.usecases';
import { AI_PROCESSING_FIELDS, AI_PROCESSING_MAX_ERROR_LENGTH } from './ai-processing.constants';
import {
  createAiProcessingDisabledError,
  createAiProcessingMissingRequiredFieldsError,
  createAiProcessingModelNotAvailableError,
  createAiProcessingModelNotConfiguredError,
  createAiProcessingReasoningEffortNotAvailableError,
  createAiProcessingSeveralTypeTagsError,
  createUserNotOrganizationOwnerOrAdminError,
} from './ai-processing.errors';
import {
  AI_PROCESSING_RESPONSE_JSON_SCHEMA,
  aiProcessingResponseSchema,
  appendSummaryToNotes,
  buildAiProcessingSystemPrompt,
  buildAiProcessingUserPrompt,
  cleanAiProcessingResponse,
  filterModelNames,
  getMissingRequiredFields,
  isSenderTag,
  isTypeTag,
  isWhoTag,
  resolveAiProcessingSettings,
} from './ai-processing.models';

const MODEL_LIST_TIMEOUT_MS = 15_000;
const ANTHROPIC_DEFAULT_BASE_URL = 'https://api.anthropic.com';

export function isAiProcessingEnabled({ config }: { config: Config }) {
  return config.ai.isEnabled && config.aiProcessing.isEnabled;
}

export function ensureAiProcessingIsEnabled({ config }: { config: Config }) {
  if (!isAiProcessingEnabled({ config })) {
    throw createAiProcessingDisabledError();
  }
}

export async function ensureUserIsOwnerOrAdminOfOrganization({
  userId,
  organizationId,
  organizationsRepository,
}: {
  userId: string;
  organizationId: string;
  organizationsRepository: OrganizationsRepository;
}) {
  const { member } = await organizationsRepository.getOrganizationMemberByUserId({
    userId,
    organizationId,
  });

  if (
    !member ||
    ![ORGANIZATION_ROLES.OWNER, ORGANIZATION_ROLES.ADMIN].includes(member.role as 'owner' | 'admin')
  ) {
    throw createUserNotOrganizationOwnerOrAdminError();
  }
}

export async function getOrganizationAiProcessingSettings({
  organizationId,
  aiProcessingRepository,
}: {
  organizationId: string;
  aiProcessingRepository: AiProcessingRepository;
}) {
  const { settings: rawSettings } = await aiProcessingRepository.getOrganizationSettings({
    organizationId,
  });

  return { settings: resolveAiProcessingSettings({ rawSettings }) };
}

// ---------------------------------------------------------------------------
// Models

export function getAiProcessingDefaultModelId({ config }: { config: Config }) {
  return config.aiProcessing.defaultModelId ?? config.ai.defaultModelId;
}

type AdapterEndpoint = {
  adapterId: string;
  kind: 'openai-compatible' | 'anthropic';
  baseUrl: string;
  apiKey: string;
};

// Adapters that can be used: the one of the default model, and every adapter with its own API key
export function getConfiguredAdapterEndpoints({ config }: { config: Config }): AdapterEndpoint[] {
  const defaultModelId = getAiProcessingDefaultModelId({ config });
  const defaultAdapterId = defaultModelId ? parseModelId(defaultModelId).adapterId : undefined;
  const endpoints: AdapterEndpoint[] = [];

  for (const [adapterId, definition] of Object.entries(OPENAI_COMPATIBLE_ADAPTERS)) {
    const adapterConfig = config.ai.adapters[adapterId as keyof typeof OPENAI_COMPATIBLE_ADAPTERS];
    const defaultApiKey = 'defaultApiKey' in definition ? definition.defaultApiKey : '';
    const hasOwnApiKey = Boolean(adapterConfig.apiKey) && adapterConfig.apiKey !== defaultApiKey;

    if (adapterId === defaultAdapterId || hasOwnApiKey) {
      endpoints.push({
        adapterId,
        kind: 'openai-compatible',
        baseUrl: adapterConfig.baseUrl.replace(/\/+$/, ''),
        apiKey: adapterConfig.apiKey,
      });
    }
  }

  const anthropic = config.ai.adapters.anthropic;

  if (defaultAdapterId === 'anthropic' || anthropic.apiKey) {
    endpoints.push({
      adapterId: 'anthropic',
      kind: 'anthropic',
      baseUrl: (anthropic.baseUrl ?? ANTHROPIC_DEFAULT_BASE_URL).replace(/\/+$/, ''),
      apiKey: anthropic.apiKey,
    });
  }

  return endpoints;
}

type ModelListCacheEntry = { modelNames: string[]; expiresAt: number };

export function createModelListCache() {
  return new Map<string, ModelListCacheEntry>();
}

const defaultModelListCache = createModelListCache();

async function fetchAdapterModelNames({
  endpoint,
  fetch,
  logger,
}: {
  endpoint: AdapterEndpoint;
  fetch: typeof globalThis.fetch;
  logger: Logger;
}): Promise<{ modelNames: string[]; isSuccess: boolean }> {
  const isAnthropic = endpoint.kind === 'anthropic';
  const url = isAnthropic
    ? `${endpoint.baseUrl}/v1/models?limit=1000`
    : `${endpoint.baseUrl}/models`;
  const headers: Record<string, string> = isAnthropic
    ? {
        'x-api-key': endpoint.apiKey,
        'anthropic-version': '2023-06-01',
        'accept': 'application/json',
      }
    : { authorization: `Bearer ${endpoint.apiKey}`, accept: 'application/json' };

  try {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS),
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      logger.warn(
        { adapterId: endpoint.adapterId, status: response.status },
        'Could not fetch the AI model list',
      );

      return { modelNames: [], isSuccess: false };
    }

    const body = (await response.json()) as { data?: { id?: unknown }[] };
    const modelNames = (Array.isArray(body?.data) ? body.data : [])
      .map((model) => model?.id)
      .filter((id): id is string => typeof id === 'string');

    return { modelNames, isSuccess: true };
  } catch (error) {
    logger.warn(
      { adapterId: endpoint.adapterId, errorName: error instanceof Error ? error.name : 'unknown' },
      'Could not fetch the AI model list',
    );

    return { modelNames: [], isSuccess: false };
  }
}

export async function listAiProcessingModels({
  config,
  fetch = globalThis.fetch,
  cache = defaultModelListCache,
  now = Date.now(),
  logger = createLogger({ namespace: 'ai-processing' }),
}: {
  config: Config;
  fetch?: typeof globalThis.fetch;
  cache?: Map<string, ModelListCacheEntry>;
  now?: number;
  logger?: Logger;
}): Promise<{ models: AiProcessingModel[] }> {
  const defaultModelId = getAiProcessingDefaultModelId({ config });
  const endpoints = getConfiguredAdapterEndpoints({ config });
  const cacheDurationMs = config.aiProcessing.modelListCacheSeconds * 1000;
  const models: AiProcessingModel[] = [];

  for (const endpoint of endpoints) {
    const cacheKey = `${endpoint.adapterId}|${endpoint.baseUrl}`;
    let entry = cache.get(cacheKey);

    if (!entry || entry.expiresAt <= now) {
      const { modelNames, isSuccess } = await fetchAdapterModelNames({ endpoint, fetch, logger });

      // Failures are only cached for a short time
      entry = {
        modelNames,
        expiresAt: now + (isSuccess ? cacheDurationMs : Math.min(cacheDurationMs, 30_000)),
      };
      cache.set(cacheKey, entry);
    }

    const defaultModel = defaultModelId ? parseModelId(defaultModelId) : undefined;
    const modelNames = filterModelNames({
      modelNames: entry.modelNames,
      defaultModelName:
        defaultModel?.adapterId === endpoint.adapterId ? defaultModel.modelName : undefined,
    });

    for (const modelName of modelNames) {
      const id = `${endpoint.adapterId}://${modelName}`;

      models.push({ id, isDefault: id === defaultModelId });
    }
  }

  models.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));

  return { models };
}

export async function resolveAiProcessingModelChoice({
  modelId,
  reasoningEffort,
  config,
  listModels = async () => listAiProcessingModels({ config }),
}: {
  modelId?: string | null;
  reasoningEffort?: string | null;
  config: Config;
  listModels?: () => Promise<{ models: AiProcessingModel[] }>;
}) {
  const defaultModelId = getAiProcessingDefaultModelId({ config });
  const chosenModelId = modelId || defaultModelId;

  if (!chosenModelId) {
    throw createAiProcessingModelNotConfiguredError();
  }

  if (chosenModelId !== defaultModelId) {
    const { models } = await listModels();

    if (!models.some(({ id }) => id === chosenModelId)) {
      throw createAiProcessingModelNotAvailableError();
    }
  }

  const levels = config.aiProcessing.reasoningEffortLevels;
  const defaultReasoningEffort = config.aiProcessing.defaultReasoningEffort;
  const chosenReasoningEffort =
    reasoningEffort ??
    (defaultReasoningEffort && levels.includes(defaultReasoningEffort)
      ? defaultReasoningEffort
      : null);

  if (chosenReasoningEffort !== null && !levels.includes(chosenReasoningEffort)) {
    throw createAiProcessingReasoningEffortNotAvailableError();
  }

  return { modelId: chosenModelId, reasoningEffort: chosenReasoningEffort };
}

// ---------------------------------------------------------------------------
// Suggestions

export type GenerateAiProcessingResponse = (args: {
  modelId: string;
  reasoningEffort: string | null;
  systemPrompt: string;
  userPrompt: string;
  signal: AbortSignal;
}) => Promise<{ response: unknown; inputTokens: number | null; outputTokens: number | null }>;

export function buildOpenAiCompatibleRequestBody({
  modelName,
  reasoningEffort,
  systemPrompt,
  userPrompt,
  maxOutputTokens,
}: {
  modelName: string;
  reasoningEffort: string | null;
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
}) {
  return {
    model: modelName,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'document_suggestion',
        schema: AI_PROCESSING_RESPONSE_JSON_SCHEMA,
        strict: true,
      },
    },
    temperature: 0,
    max_tokens: maxOutputTokens,
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  };
}

export function createGenerateAiProcessingResponse({
  config,
  fetch = globalThis.fetch,
}: {
  config: Config;
  fetch?: typeof globalThis.fetch;
}): GenerateAiProcessingResponse {
  return async ({ modelId, reasoningEffort, systemPrompt, userPrompt, signal }) => {
    const { adapterId, modelName } = parseModelId(modelId);

    if (!(adapterId in modelAdapterFactories)) {
      throw createAiProcessingModelNotAvailableError();
    }

    if (adapterId in OPENAI_COMPATIBLE_ADAPTERS) {
      const { baseUrl, apiKey } =
        config.ai.adapters[adapterId as keyof typeof OPENAI_COMPATIBLE_ADAPTERS];
      const { response, inputTokens, outputTokens } = await requestOpenAiCompatibleJson({
        baseUrl,
        apiKey,
        body: buildOpenAiCompatibleRequestBody({
          modelName,
          reasoningEffort,
          systemPrompt,
          userPrompt,
          maxOutputTokens: config.aiProcessing.maxOutputTokens,
        }),
        signal,
        maxRetries: config.aiProcessing.maxRetries,
        fetch,
      });

      return { response, inputTokens, outputTokens };
    }

    return generateWithTanstack({ modelId, systemPrompt, userPrompt, signal, config });
  };
}

// Other adapters (Anthropic) go through Papra's TanStack AI adapters
async function generateWithTanstack({
  modelId,
  systemPrompt,
  userPrompt,
  signal,
  config,
}: {
  modelId: string;
  systemPrompt: string;
  userPrompt: string;
  signal: AbortSignal;
  config: Config;
}) {
  const adapter = resolveTextAdapter({ modelId, config });
  const abortController = new AbortController();
  const abort = () => abortController.abort(signal.reason);

  if (signal.aborted) {
    abort();
  }

  signal.addEventListener('abort', abort, { once: true });

  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  const runError: { message: string | null; code: string | null } = { message: null, code: null };

  const middleware: ChatMiddleware = {
    name: 'ai-processing',
    onUsage: (_ctx, usage) => {
      inputTokens = usage.promptTokens;
      outputTokens = usage.completionTokens;
    },
    onChunk: (_ctx, chunk) => {
      if (chunk.type === EventType.RUN_ERROR) {
        const { message, code } = chunk as { message?: unknown; code?: unknown };

        runError.message = typeof message === 'string' ? message : null;
        runError.code = typeof code === 'string' ? code : null;
      }
    },
  };

  try {
    const response: unknown = await tanstackChat({
      adapter,
      messages: [{ role: 'user', content: userPrompt }],
      systemPrompts: [systemPrompt],
      outputSchema: toStandardJsonSchema(aiProcessingResponseSchema),
      stream: false,
      abortController,
      modelOptions: { temperature: 0, max_tokens: config.aiProcessing.maxOutputTokens },
      middleware: [middleware],
    } as Parameters<typeof tanstackChat>[0]);

    return { response, inputTokens, outputTokens };
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }

    throw toAiProviderRequestError({
      error,
      runErrorMessage: runError.message,
      runErrorCode: runError.code,
    });
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export async function generateAiProcessingSuggestion({
  document,
  tags,
  settings,
  modelId,
  reasoningEffort,
  config,
  signal,
  generateResponse,
  now = new Date(),
}: {
  document: { name: string; content: string };
  tags: AiProcessingTag[];
  settings: AiProcessingSettings;
  modelId: string;
  reasoningEffort: string | null;
  config: Config;
  signal: AbortSignal;
  generateResponse: GenerateAiProcessingResponse;
  now?: Date;
}): Promise<{
  suggestion: AiProcessingSuggestion;
  inputTokens: number | null;
  outputTokens: number | null;
}> {
  const { response, inputTokens, outputTokens } = await generateResponse({
    modelId,
    reasoningEffort,
    systemPrompt: buildAiProcessingSystemPrompt({ settings, tags }),
    userPrompt: buildAiProcessingUserPrompt({
      document,
      maxContentChars: config.aiProcessing.maxContentChars,
    }),
    signal,
  });

  const suggestion = cleanAiProcessingResponse({
    response: response && typeof response === 'object' ? response : {},
    tags,
    settings,
    documentName: document.name,
    now,
  });

  return { suggestion, inputTokens, outputTokens };
}

function describeAiProviderRequestError({ error }: { error: AiProviderRequestError }) {
  const { kind, status } = error;

  if (kind === 'max_tokens') {
    return 'The answer was cut off at the output token limit: raise AI_PROCESSING_MAX_OUTPUT_TOKENS or choose less reasoning effort';
  }

  if (kind === 'unreadable') {
    return 'The answer of the AI provider could not be read';
  }

  if (kind === 'connection') {
    return 'The AI provider could not be reached';
  }

  if (kind !== 'http' || !status) {
    return 'The AI request failed';
  }

  if (status === 401 || status === 403) {
    return `The AI provider refused the API key (HTTP ${status})`;
  }

  if (status === 404) {
    return 'The AI provider does not know the model or the address (HTTP 404)';
  }

  if (status === 429) {
    return 'The AI provider received too many requests (HTTP 429)';
  }

  if (status >= 500) {
    return `The AI provider had an internal error (HTTP ${status})`;
  }

  return `The AI provider returned an error (HTTP ${status})`;
}

// Only error kinds and status codes, never provider messages: they may quote the document
export function describeAiProcessingError({
  error,
  isTimeout,
  timeoutSeconds,
}: {
  error: unknown;
  isTimeout: boolean;
  timeoutSeconds: number;
}) {
  if (isTimeout) {
    return `The AI provider did not answer within ${timeoutSeconds} seconds`;
  }

  if (error instanceof AiProviderRequestError) {
    return describeAiProviderRequestError({ error });
  }

  const code = (error as { code?: unknown })?.code;

  if (typeof code === 'string' && code.startsWith('ai_processing.')) {
    return (error as Error).message.slice(0, AI_PROCESSING_MAX_ERROR_LENGTH);
  }

  if (
    error instanceof SyntaxError ||
    /json|schema|valid|parse|structured output/i.test((error as Error)?.message ?? '')
  ) {
    return 'The answer of the AI provider could not be read';
  }

  return 'The AI request failed';
}

// ---------------------------------------------------------------------------
// Apply

export type ApplyAiProcessingChanges = {
  name?: string;
  documentDate?: Date | null;
  addTagIds: string[];
  removeTagIds: string[];
  newTags: { name: string; description?: string; color: string }[];
  summary?: string;
};

export async function applyAiProcessingChanges({
  documentId,
  organizationId,
  userId,
  changes,
  config,
  documentsRepository,
  tagsRepository,
  aiProcessingRepository,
  customPropertiesRepository,
  eventServices,
  now = new Date(),
}: {
  documentId: string;
  organizationId: string;
  userId?: string;
  changes: ApplyAiProcessingChanges;
  config: Config;
  documentsRepository: DocumentsRepository;
  tagsRepository: TagsRepository;
  aiProcessingRepository: AiProcessingRepository;
  customPropertiesRepository: CustomPropertiesRepository;
  eventServices: EventServices;
  now?: Date;
}) {
  const { document } = await documentsRepository.getDocumentById({ documentId, organizationId });

  if (!document || document.isDeleted) {
    throw createDocumentNotFoundError();
  }

  const { settings } = await getOrganizationAiProcessingSettings({
    organizationId,
    aiProcessingRepository,
  });
  const [{ tags: organizationTags }, { tagsByDocumentId }] = await Promise.all([
    tagsRepository.getOrganizationTags({ organizationId }),
    tagsRepository.getTagsByDocumentIds({ documentIds: [documentId] }),
  ]);

  const tagsById = new Map(organizationTags.map((tag) => [tag.id, tag]));

  // Checked before anything is written: tags of other organizations are not found
  if ([...changes.addTagIds, ...changes.removeTagIds].some((id) => !tagsById.has(id))) {
    throw createTagNotFoundError();
  }

  const tagsByName = new Map(organizationTags.map((tag) => [tag.name.toLowerCase(), tag]));
  const currentTagIds = (tagsByDocumentId[documentId] ?? []).map((tag) => tag.id);

  const newTagNames = changes.newTags
    .map((tag) => tag.name.trim())
    .filter((name) => !tagsByName.has(name.toLowerCase()));
  const existingNewTagIds = changes.newTags
    .map((tag) => tagsByName.get(tag.name.trim().toLowerCase())?.id)
    .filter((id): id is string => Boolean(id));

  const finalTagIds = new Set([...currentTagIds, ...changes.addTagIds, ...existingNewTagIds]);
  changes.removeTagIds.forEach((id) => finalTagIds.delete(id));

  const removeTagIds = new Set(changes.removeTagIds);

  // Exactly one type: a new type replaces the one the document had
  if (settings.typeTagPrefix) {
    const addedIds = new Set([...changes.addTagIds, ...existingNewTagIds]);
    const isType = (name: string | undefined) =>
      Boolean(name) && isTypeTag({ name: name ?? '', settings });
    const addedTypesCount =
      [...addedIds].filter((id) => isType(tagsById.get(id)?.name)).length +
      newTagNames.filter((name) => isType(name)).length;

    if (addedTypesCount > 1) {
      throw createAiProcessingSeveralTypeTagsError();
    }

    if (addedTypesCount === 1) {
      for (const id of currentTagIds) {
        if (!addedIds.has(id) && isType(tagsById.get(id)?.name)) {
          removeTagIds.add(id);
          finalTagIds.delete(id);
        }
      }
    }
  }

  const finalTagNames = [
    ...[...finalTagIds]
      .map((id) => tagsById.get(id)?.name)
      .filter((name): name is string => Boolean(name)),
    ...newTagNames,
  ];
  const finalName = changes.name ?? document.name;
  const finalDocumentDate =
    changes.documentDate === undefined ? document.documentDate : changes.documentDate;

  const presentFields: Partial<Record<AiProcessingField, boolean>> = {
    [AI_PROCESSING_FIELDS.DATE]: Boolean(finalDocumentDate),
    [AI_PROCESSING_FIELDS.TYPE]:
      !settings.typeTagPrefix || finalTagNames.some((name) => isTypeTag({ name, settings })),
    [AI_PROCESSING_FIELDS.WHO]:
      settings.whoTagPrefixes.length === 0 ||
      finalTagNames.some((name) => isWhoTag({ name, settings })),
    [AI_PROCESSING_FIELDS.NAME]: Boolean(finalName.trim()),
    // Without sender tag prefixes the sender is only part of the name, the client checks it
    [AI_PROCESSING_FIELDS.SENDER]:
      settings.senderTagPrefixes.length === 0 ||
      finalTagNames.some((name) => isSenderTag({ name, settings })),
    // The subject is only part of the name, the client checks it
    [AI_PROCESSING_FIELDS.SUBJECT]: true,
  };

  const missingFields = getMissingRequiredFields({
    requiredFields: settings.requiredFields,
    values: presentFields,
  });

  if (missingFields.length > 0) {
    throw createAiProcessingMissingRequiredFieldsError({
      message: `Some required fields are missing: ${missingFields.join(', ')}`,
    });
  }

  const createdTagIds: string[] = [];

  for (const newTag of changes.newTags) {
    const name = newTag.name.trim();

    if (tagsByName.has(name.toLowerCase())) {
      continue;
    }

    const { tag } = await createTag({
      organizationId,
      name,
      color: newTag.color,
      description: newTag.description || undefined,
      config,
      tagsRepository,
    });

    if (tag) {
      tagsByName.set(name.toLowerCase(), { ...tag, documentsCount: 0 });
      createdTagIds.push(tag.id);
    }
  }

  const notesResult =
    settings.summaryToNotes && changes.summary
      ? appendSummaryToNotes({ notes: document.notes, summary: changes.summary })
      : { notes: null, isTruncated: false, isSkipped: false };

  const documentChanges = {
    ...(changes.name !== undefined && changes.name !== document.name ? { name: changes.name } : {}),
    ...(changes.documentDate !== undefined ? { documentDate: changes.documentDate } : {}),
    ...(notesResult.notes !== null ? { notes: notesResult.notes } : {}),
  };

  if (Object.keys(documentChanges).length > 0) {
    await updateDocument({
      documentId,
      organizationId,
      userId,
      documentsRepository,
      eventServices,
      changes: documentChanges,
    });
  }

  await applyTagsToDocuments({
    documentIds: [documentId],
    addTagIds: [...new Set([...changes.addTagIds, ...existingNewTagIds, ...createdTagIds])].filter(
      (id) => !currentTagIds.includes(id),
    ),
    removeTagIds: [...removeTagIds].filter((id) => currentTagIds.includes(id)),
    organizationId,
    userId,
    tagsRepository,
    eventServices,
  });

  await aiProcessingRepository.markDocumentAsApplied({ documentId, organizationId, userId, now });

  const { document: updatedDocument } = await documentsRepository.getDocumentById({
    documentId,
    organizationId,
  });
  const { enrichedDocument } = await enrichAndFormatDocumentForApi({
    document: updatedDocument ?? document,
    tagsRepository,
    customPropertiesRepository,
  });

  return {
    document: enrichedDocument,
    notes: { isTruncated: notesResult.isTruncated, isSkipped: notesResult.isSkipped },
  };
}
