import type { RouteDefinitionContext } from '../app/server.types';
import * as v from 'valibot';
import { requireAuthentication } from '../app/auth/auth.middleware';
import { getUser } from '../app/auth/auth.models';
import { documentIdSchema } from '../documents/documents.schemas';
import { organizationIdSchema } from '../organizations/organization.schemas';
import { createOrganizationsRepository } from '../organizations/organizations.repository';
import { ensureUserIsInOrganization } from '../organizations/organizations.usecases';
import { createQueryPaginationSchemaKeys } from '../shared/schemas/pagination.schemas';
import { validateParams, validateQuery } from '../shared/validation/validation';
import { isNil } from '../shared/utils';
import { createDuplicateFindingNotFoundError } from './duplicate-detection.errors';
import { scopeKvStoreForDuplicateCheckRuns } from './duplicate-detection.kv-store';
import { createDuplicateDetectionRepository } from './duplicate-detection.repository';
import { duplicateFindingIdSchema } from './duplicate-detection.schemas';
import {
  ensureDuplicateDetectionIsEnabled,
  ensureUserCanCheckOrganizationDuplicates,
  getOrganizationDuplicatesCheckRun,
  startOrganizationDuplicatesCheck,
} from './duplicate-detection.usecases';

const organizationParamsSchema = v.strictObject({ organizationId: organizationIdSchema });

export function registerDuplicateDetectionRoutes(context: RouteDefinitionContext) {
  setupListFindingsRoute(context);
  setupGetFindingsCountRoute(context);
  setupGetDocumentFindingsRoute(context);
  setupDismissFindingRoute(context);
  setupCheckOrganizationRoute(context);
  setupGetCheckRunRoute(context);
}

function setupListFindingsRoute({ app, db, config }: RouteDefinitionContext) {
  app.get(
    '/api/organizations/:organizationId/duplicates',
    requireAuthentication({ apiKeyPermissions: ['documents:read'] }),
    validateParams(organizationParamsSchema),
    validateQuery(
      v.strictObject({
        ...createQueryPaginationSchemaKeys({ maxPageSize: 100, defaultPageSize: 25 }),
      }),
    ),
    async (context) => {
      ensureDuplicateDetectionIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');
      const { pageIndex, pageSize } = context.req.valid('query');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const duplicateDetectionRepository = createDuplicateDetectionRepository({ db });

      const [{ findings }, { findingsCount }] = await Promise.all([
        duplicateDetectionRepository.getOrganizationOpenFindings({
          organizationId,
          pageIndex,
          pageSize,
        }),
        duplicateDetectionRepository.getOrganizationOpenFindingsCount({ organizationId }),
      ]);

      return context.json({ findings, findingsCount });
    },
  );
}

function setupGetFindingsCountRoute({ app, db, config }: RouteDefinitionContext) {
  app.get(
    '/api/organizations/:organizationId/duplicates/count',
    requireAuthentication({ apiKeyPermissions: ['documents:read'] }),
    validateParams(organizationParamsSchema),
    async (context) => {
      ensureDuplicateDetectionIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { findingsCount } = await createDuplicateDetectionRepository({
        db,
      }).getOrganizationOpenFindingsCount({ organizationId });

      return context.json({ findingsCount });
    },
  );
}

function setupGetDocumentFindingsRoute({ app, db, config }: RouteDefinitionContext) {
  app.get(
    '/api/organizations/:organizationId/documents/:documentId/duplicates',
    requireAuthentication({ apiKeyPermissions: ['documents:read'] }),
    validateParams(
      v.strictObject({ organizationId: organizationIdSchema, documentId: documentIdSchema }),
    ),
    async (context) => {
      ensureDuplicateDetectionIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId, documentId } = context.req.valid('param');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { findings } = await createDuplicateDetectionRepository({
        db,
      }).getDocumentOpenFindings({ organizationId, documentId });

      return context.json({ findings });
    },
  );
}

function setupDismissFindingRoute({ app, db, config }: RouteDefinitionContext) {
  app.post(
    '/api/organizations/:organizationId/duplicates/:findingId/dismiss',
    requireAuthentication({ apiKeyPermissions: ['documents:update'] }),
    validateParams(
      v.strictObject({ organizationId: organizationIdSchema, findingId: duplicateFindingIdSchema }),
    ),
    async (context) => {
      ensureDuplicateDetectionIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId, findingId } = context.req.valid('param');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { finding } = await createDuplicateDetectionRepository({ db }).dismissFinding({
        organizationId,
        findingId,
        userId,
      });

      if (isNil(finding)) {
        throw createDuplicateFindingNotFoundError();
      }

      return context.body(null, 204);
    },
  );
}

function setupCheckOrganizationRoute({
  app,
  db,
  config,
  taskServices,
  kvStore,
}: RouteDefinitionContext) {
  app.post(
    '/api/organizations/:organizationId/duplicates/check',
    requireAuthentication({ apiKeyPermissions: ['documents:update'] }),
    validateParams(organizationParamsSchema),
    async (context) => {
      ensureDuplicateDetectionIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');

      await ensureUserCanCheckOrganizationDuplicates({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { jobId: taskId } = await startOrganizationDuplicatesCheck({
        organizationId,
        taskServices,
        duplicateCheckRunsStore: scopeKvStoreForDuplicateCheckRuns({ kvStore }),
      });

      return context.json({ taskId }, 202);
    },
  );
}

function setupGetCheckRunRoute({ app, db, config, kvStore }: RouteDefinitionContext) {
  app.get(
    '/api/organizations/:organizationId/duplicates/check',
    requireAuthentication({ apiKeyPermissions: ['documents:read'] }),
    validateParams(organizationParamsSchema),
    async (context) => {
      ensureDuplicateDetectionIsEnabled({ config });
      const { userId } = getUser({ context });
      const { organizationId } = context.req.valid('param');

      await ensureUserIsInOrganization({
        userId,
        organizationId,
        organizationsRepository: createOrganizationsRepository({ db }),
      });

      const { checkRun } = await getOrganizationDuplicatesCheckRun({
        organizationId,
        duplicateCheckRunsStore: scopeKvStoreForDuplicateCheckRuns({ kvStore }),
      });

      if (!checkRun) {
        return context.json({ checkRun: null });
      }

      return context.json({
        checkRun: {
          status: checkRun.status,
          checkedCount: checkRun.checkedCount,
          totalCount: checkRun.totalCount,
          startedAt: new Date(checkRun.startedAtMs),
          finishedAt: checkRun.finishedAtMs === null ? null : new Date(checkRun.finishedAtMs),
        },
      });
    },
  );
}
