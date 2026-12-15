import type { Context, RouteDefinitionContext } from '../app/server.types';
import * as v from 'valibot';
import { requireAuthentication } from '../app/auth/auth.middleware';
import { getUser } from '../app/auth/auth.models';
import { createUnauthorizedError } from '../app/auth/auth.errors';
import { createCustomPropertiesRepository } from '../custom-properties/custom-properties.repository';
import { createDocumentsRepository } from '../documents/documents.repository';
import { documentIdSchema } from '../documents/documents.schemas';
import { createDocumentNotFoundError } from '../documents/documents.errors';
import { enrichAndFormatDocumentsForApi } from '../documents/documents.usecases';
import { organizationIdSchema } from '../organizations/organization.schemas';
import { createOrganizationsRepository } from '../organizations/organizations.repository';
import { ensureUserIsInOrganization } from '../organizations/organizations.usecases';
import { createQueryPaginationSchemaKeys } from '../shared/schemas/pagination.schemas';
import { validateJsonBody, validateParams, validateQuery } from '../shared/validation/validation';
import { createTagsRepository } from '../tags/tags.repository';
import {
  tagColorSchema,
  tagDescriptionSchema,
  tagIdSchema,
  tagNameSchema,
} from '../tags/tags.schemas';
import { createTagNotFoundError } from '../tags/tags.errors';
import {
  AI_PROCESSING_DOCUMENT_FILTERS,
  AI_PROCESSING_DOCUMENT_FILTERS_LIST,
  AI_PROCESSING_FIELDS_LIST,
  AI_PROCESSING_MAX_NAME_TEMPLATE_LENGTH,
  AI_PROCESSING_MAX_PREFIX_LENGTH,
  AI_PROCESSING_MAX_PREFIXES,
  AI_PROCESSING_MAX_PROMPT_LENGTH,
  AI_PROCESSING_MAX_SUGGESTIONS_PER_REQUEST,
  DOCUMENT_NOTES_MAX_LENGTH,
} from './ai-processing.constants';
import { createAiProcessingNothingToDismissError } from './ai-processing.errors';
import { DEFAULT_AI_PROCESSING_PROMPT } from './ai-processing.models';
import { createAiProcessingRepository } from './ai-processing.repository';
import {
  applyAiProcessingChanges,
  ensureAiProcessingIsEnabled,
  ensureUserIsOwnerOrAdminOfOrganization,
  getAiProcessingDefaultModelId,
  getOrganizationAiProcessingSettings,
  listAiProcessingModels,
  resolveAiProcessingModelChoice,
} from './ai-processing.usecases';

type DocumentAiProcessingRow = Awaited<
  ReturnType<ReturnType<typeof createAiProcessingRepository>['getDocumentProcessing']>
>['processing'];

function formatAiProcessingForApi(processing: DocumentAiProcessingRow | null | undefined) {
  if (!processing) {
    return null;
  }

  return {
    status: processing.status,
    suggestion: processing.suggestion ?? null,
    error: processing.error ?? null,
    modelId: processing.modelId ?? null,
    reasoningEffort: processing.reasoningEffort ?? null,
    durationMs: processing.durationMs ?? null,
    inputTokens: processing.inputTokens ?? null,
    outputTokens: processing.outputTokens ?? null,
    requestedAt: processing.requestedAt ?? null,
    finishedAt: processing.finishedAt ?? null,
    reviewedAt: processing.reviewedAt ?? null,
  };
}

function ensureApiKeyHasPermission({
  context,
  permission,
}: {
  context: Context;
  permission: string;
}) {
  const apiKey = context.get('apiKey');

  if (
    context.get('authType') === 'api-key' &&
    !(apiKey?.permissions as string[] | undefined)?.includes(permission)
  ) {
    throw createUnauthorizedError();
  }
}

const tagPrefixSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(AI_PROCESSING_MAX_PREFIX_LENGTH),
);

const organizationParamsSchema = v.strictObject({ organizationId: organizationIdSchema });
const documentParamsSchema = v.strictObject({
  organizationId: organizationIdSchema,
  documentId: documentIdSchema,
});

export function registerAiProcessingRoutes(context: RouteDefinitionContext) {
  setupGetSettingsRoute(context);
  setupUpdateSettingsRoute(context);
  setupGetModelsRoute(context);
  setupListDocumentsRoute(context);
  setupRequestSuggestionsRoute(context);
  setupCancelSuggestionsRoute(context);
  setupGetDocumentAiProcessingRoute(context);
  setupApplyRoute(context);
  setupDismissRoute(context);
  setupImportReviewedTagRoute(context);
}

function setupGetSettingsRoute({ app, db, config }: RouteDefinitionContext) {
  app.get(
    '/api/organizations/:organizationId/ai-processing/settings',
    requireAuthentication({ apiKeyPermissions: ['organizations:read'] }),
    validateParams(organizationParamsSchema),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');

      const organizationsRepository = createOrganizationsRepository({ db });
      const aiProcessingRepository = createAiProcessingRepository({ db });

      await ensureUserIsInOrganization({ userId, organizationId, organizationsRepository });

      const { settings } = await getOrganizationAiProcessingSettings({
        organizationId,
        aiProcessingRepository,
      });

      return context.json({ settings, defaultPrompt: DEFAULT_AI_PROCESSING_PROMPT });
    },
  );
}

function setupUpdateSettingsRoute({ app, db, config }: RouteDefinitionContext) {
  app.put(
    '/api/organizations/:organizationId/ai-processing/settings',
    requireAuthentication({ apiKeyPermissions: ['organizations:update'] }),
    validateParams(organizationParamsSchema),
    validateJsonBody(
      v.strictObject({
        // null restores the default
        prompt: v.optional(
          v.nullable(v.pipe(v.string(), v.maxLength(AI_PROCESSING_MAX_PROMPT_LENGTH))),
        ),
        nameTemplate: v.optional(
          v.nullable(v.pipe(v.string(), v.maxLength(AI_PROCESSING_MAX_NAME_TEMPLATE_LENGTH))),
        ),
        typeTagPrefix: v.optional(v.nullable(tagPrefixSchema)),
        whoTagPrefixes: v.optional(
          v.pipe(v.array(tagPrefixSchema), v.maxLength(AI_PROCESSING_MAX_PREFIXES)),
        ),
        senderTagPrefixes: v.optional(
          v.pipe(v.array(tagPrefixSchema), v.maxLength(AI_PROCESSING_MAX_PREFIXES)),
        ),
        ignoredTagPrefixes: v.optional(
          v.pipe(v.array(tagPrefixSchema), v.maxLength(AI_PROCESSING_MAX_PREFIXES)),
        ),
        summaryToNotes: v.optional(v.boolean()),
        requiredFields: v.optional(v.array(v.picklist(AI_PROCESSING_FIELDS_LIST))),
        canCreateNewTags: v.optional(v.boolean()),
      }),
    ),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');
      const body = context.req.valid('json');

      const organizationsRepository = createOrganizationsRepository({ db });
      const aiProcessingRepository = createAiProcessingRepository({ db });

      await ensureUserIsOwnerOrAdminOfOrganization({
        userId,
        organizationId,
        organizationsRepository,
      });

      await aiProcessingRepository.saveOrganizationSettings({
        organizationId,
        userId,
        settings: {
          ...body,
          prompt: body.prompt === undefined ? undefined : body.prompt?.trim() || null,
          nameTemplate:
            body.nameTemplate === undefined ? undefined : body.nameTemplate?.trim() || null,
          requiredFields: body.requiredFields ? [...new Set(body.requiredFields)] : undefined,
        },
      });

      const { settings } = await getOrganizationAiProcessingSettings({
        organizationId,
        aiProcessingRepository,
      });

      return context.json({ settings, defaultPrompt: DEFAULT_AI_PROCESSING_PROMPT });
    },
  );
}

function setupGetModelsRoute({ app, db, config }: RouteDefinitionContext) {
  app.get(
    '/api/organizations/:organizationId/ai-processing/models',
    requireAuthentication({ apiKeyPermissions: ['documents:read'] }),
    validateParams(organizationParamsSchema),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { models } = await listAiProcessingModels({ config });

      return context.json({
        models,
        defaultModelId: getAiProcessingDefaultModelId({ config }) ?? null,
        reasoningEffortLevels: config.aiProcessing.reasoningEffortLevels,
        defaultReasoningEffort: config.aiProcessing.defaultReasoningEffort ?? null,
      });
    },
  );
}

function setupListDocumentsRoute({ app, db, config }: RouteDefinitionContext) {
  app.get(
    '/api/organizations/:organizationId/ai-processing/documents',
    requireAuthentication({ apiKeyPermissions: ['documents:read'] }),
    validateParams(organizationParamsSchema),
    validateQuery(
      v.strictObject({
        filter: v.optional(
          v.picklist(AI_PROCESSING_DOCUMENT_FILTERS_LIST),
          AI_PROCESSING_DOCUMENT_FILTERS.OPEN,
        ),
        ...createQueryPaginationSchemaKeys({ maxPageSize: 100, defaultPageSize: 25 }),
      }),
    ),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');
      const { filter, pageIndex, pageSize } = context.req.valid('query');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const aiProcessingRepository = createAiProcessingRepository({ db });
      const { rows, documentsCount } =
        await aiProcessingRepository.getOrganizationDocumentsForProcessing({
          organizationId,
          filter,
          pageIndex,
          pageSize,
        });

      const { enrichedDocuments } = await enrichAndFormatDocumentsForApi({
        documents: rows.map(({ document }) => document),
        tagsRepository: createTagsRepository({ db }),
        customPropertiesRepository: createCustomPropertiesRepository({ db }),
      });

      return context.json({
        documents: enrichedDocuments.map((document, index) => ({
          ...document,
          aiProcessing: formatAiProcessingForApi(rows[index]?.processing),
        })),
        documentsCount,
      });
    },
  );
}

function setupRequestSuggestionsRoute({ app, db, config }: RouteDefinitionContext) {
  app.post(
    '/api/organizations/:organizationId/ai-processing/suggestions',
    // Suggestions cost provider credits, so reading is not enough
    requireAuthentication({ apiKeyPermissions: ['documents:update'] }),
    validateParams(organizationParamsSchema),
    validateJsonBody(
      v.strictObject({
        documentIds: v.pipe(
          v.array(documentIdSchema),
          v.minLength(1),
          v.maxLength(AI_PROCESSING_MAX_SUGGESTIONS_PER_REQUEST),
        ),
        modelId: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(300)))),
        reasoningEffort: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(16)))),
      }),
    ),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');
      const { documentIds, modelId, reasoningEffort } = context.req.valid('json');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const choice = await resolveAiProcessingModelChoice({ modelId, reasoningEffort, config });
      const uniqueDocumentIds = [...new Set(documentIds)];
      const documentsRepository = createDocumentsRepository({ db });
      const documents = await Promise.all(
        uniqueDocumentIds.map(async (documentId) =>
          documentsRepository.getDocumentById({ documentId, organizationId }),
        ),
      );

      if (documents.some(({ document }) => !document || document.isDeleted)) {
        throw createDocumentNotFoundError();
      }

      const { queuedDocumentIds } = await createAiProcessingRepository({ db }).enqueueDocuments({
        documentIds: uniqueDocumentIds,
        organizationId,
        modelId: choice.modelId,
        reasoningEffort: choice.reasoningEffort,
        userId,
      });

      return context.json({
        queuedDocumentIds,
        modelId: choice.modelId,
        reasoningEffort: choice.reasoningEffort,
      });
    },
  );
}

function setupCancelSuggestionsRoute({ app, db, config }: RouteDefinitionContext) {
  app.post(
    '/api/organizations/:organizationId/ai-processing/suggestions/cancel',
    requireAuthentication({ apiKeyPermissions: ['documents:update'] }),
    validateParams(organizationParamsSchema),
    validateJsonBody(
      v.strictObject({
        // Without documentIds, every queued or running suggestion of the organization is cancelled
        documentIds: v.optional(
          v.pipe(v.array(documentIdSchema), v.maxLength(AI_PROCESSING_MAX_SUGGESTIONS_PER_REQUEST)),
        ),
      }),
    ),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');
      const { documentIds } = context.req.valid('json');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { cancelledDocumentIds } = await createAiProcessingRepository({ db }).cancelDocuments({
        organizationId,
        documentIds,
      });

      return context.json({ cancelledDocumentIds });
    },
  );
}

function setupGetDocumentAiProcessingRoute({ app, db, config }: RouteDefinitionContext) {
  app.get(
    '/api/organizations/:organizationId/documents/:documentId/ai-processing',
    requireAuthentication({ apiKeyPermissions: ['documents:read'] }),
    validateParams(documentParamsSchema),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId, documentId } = context.req.valid('param');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { document } = await createDocumentsRepository({ db }).getDocumentById({
        documentId,
        organizationId,
      });

      if (!document) {
        throw createDocumentNotFoundError();
      }

      const { processing } = await createAiProcessingRepository({ db }).getDocumentProcessing({
        documentId,
        organizationId,
      });

      return context.json({ aiProcessing: formatAiProcessingForApi(processing) });
    },
  );
}

function setupApplyRoute({ app, db, config, eventServices }: RouteDefinitionContext) {
  app.post(
    '/api/organizations/:organizationId/documents/:documentId/ai-processing/apply',
    requireAuthentication({ apiKeyPermissions: ['documents:update'] }),
    validateParams(documentParamsSchema),
    validateJsonBody(
      v.strictObject({
        name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(255))),
        documentDate: v.optional(v.nullable(v.pipe(v.string(), v.isoDate(), v.toDate()))),
        addTagIds: v.optional(v.pipe(v.array(tagIdSchema), v.maxLength(100)), []),
        removeTagIds: v.optional(v.pipe(v.array(tagIdSchema), v.maxLength(100)), []),
        newTags: v.optional(
          v.pipe(
            v.array(
              v.strictObject({
                name: tagNameSchema,
                description: v.optional(tagDescriptionSchema),
                color: tagColorSchema,
              }),
            ),
            v.maxLength(10),
          ),
          [],
        ),
        summary: v.optional(v.pipe(v.string(), v.maxLength(DOCUMENT_NOTES_MAX_LENGTH))),
      }),
    ),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId, documentId } = context.req.valid('param');
      const changes = context.req.valid('json');

      if (changes.newTags.length > 0) {
        ensureApiKeyHasPermission({ context, permission: 'tags:create' });
      }

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const result = await applyAiProcessingChanges({
        documentId,
        organizationId,
        userId,
        changes,
        config,
        documentsRepository: createDocumentsRepository({ db }),
        tagsRepository: createTagsRepository({ db }),
        aiProcessingRepository: createAiProcessingRepository({ db }),
        customPropertiesRepository: createCustomPropertiesRepository({ db }),
        eventServices,
      });

      return context.json(result);
    },
  );
}

function setupDismissRoute({ app, db, config }: RouteDefinitionContext) {
  app.post(
    '/api/organizations/:organizationId/documents/:documentId/ai-processing/dismiss',
    requireAuthentication({ apiKeyPermissions: ['documents:update'] }),
    validateParams(documentParamsSchema),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId, documentId } = context.req.valid('param');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { isDismissed } = await createAiProcessingRepository({ db }).dismissDocument({
        documentId,
        organizationId,
      });

      if (!isDismissed) {
        throw createAiProcessingNothingToDismissError();
      }

      return context.body(null, 204);
    },
  );
}

function setupImportReviewedTagRoute({ app, db, config }: RouteDefinitionContext) {
  app.post(
    '/api/organizations/:organizationId/ai-processing/import-reviewed-tag',
    requireAuthentication({ apiKeyPermissions: ['organizations:update'] }),
    validateParams(organizationParamsSchema),
    validateJsonBody(v.strictObject({ tagId: tagIdSchema })),
    async (context) => {
      ensureAiProcessingIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');
      const { tagId } = context.req.valid('json');

      await ensureUserIsOwnerOrAdminOfOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { tag } = await createTagsRepository({ db }).getTagById({ tagId, organizationId });

      if (!tag) {
        throw createTagNotFoundError();
      }

      const { reviewedCount } = await createAiProcessingRepository({
        db,
      }).markDocumentsWithTagAsReviewed({
        organizationId,
        tagId,
        userId,
      });

      return context.json({ reviewedCount });
    },
  );
}
