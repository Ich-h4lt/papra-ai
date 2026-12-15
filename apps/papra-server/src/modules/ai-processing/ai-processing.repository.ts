import type { Database } from '../app/database/database.types';
import type { AiProcessingField, AiProcessingStatus } from './ai-processing.constants';
import type { AiProcessingSuggestion } from './ai-processing.types';
import { injectArguments } from '@corentinth/chisels';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { documentsTable } from '../documents/documents.table';
import { withPagination } from '../shared/db/pagination';
import { omitUndefined } from '../shared/objects';
import { documentsTagsTable } from '../tags/tags.table';
import { AI_PROCESSING_DOCUMENT_FILTERS, AI_PROCESSING_STATUSES } from './ai-processing.constants';
import {
  documentAiProcessingTable,
  organizationAiProcessingSettingsTable,
} from './ai-processing.tables';

export type AiProcessingRepository = ReturnType<typeof createAiProcessingRepository>;

export type AiProcessingDocumentFilter =
  (typeof AI_PROCESSING_DOCUMENT_FILTERS)[keyof typeof AI_PROCESSING_DOCUMENT_FILTERS];

export function createAiProcessingRepository({ db }: { db: Database }) {
  return injectArguments(
    {
      getOrganizationSettings,
      saveOrganizationSettings,
      getDocumentProcessing,
      getDocumentsProcessing,
      enqueueDocuments,
      claimQueuedJobs,
      requeueRunningJobs,
      getJobsStatuses,
      completeJob,
      failJob,
      cancelDocuments,
      markDocumentAsApplied,
      dismissDocument,
      markDocumentsWithTagAsReviewed,
      getOrganizationDocumentsForProcessing,
    },
    { db },
  );
}

const { content: _content, ...documentColumnsWithoutContent } = getTableColumns(documentsTable);

async function getOrganizationSettings({
  organizationId,
  db,
}: {
  organizationId: string;
  db: Database;
}) {
  const [settings] = await db
    .select()
    .from(organizationAiProcessingSettingsTable)
    .where(eq(organizationAiProcessingSettingsTable.organizationId, organizationId));

  return { settings };
}

async function saveOrganizationSettings({
  organizationId,
  userId,
  settings,
  now = new Date(),
  db,
}: {
  organizationId: string;
  userId?: string;
  settings: {
    prompt?: string | null;
    nameTemplate?: string | null;
    typeTagPrefix?: string | null;
    whoTagPrefixes?: string[] | null;
    senderTagPrefixes?: string[] | null;
    ignoredTagPrefixes?: string[] | null;
    summaryToNotes?: boolean | null;
    requiredFields?: AiProcessingField[] | null;
    canCreateNewTags?: boolean | null;
  };
  now?: Date;
  db: Database;
}) {
  const values = omitUndefined({ ...settings, updatedBy: userId });

  const [saved] = await db
    .insert(organizationAiProcessingSettingsTable)
    .values({ organizationId, ...values, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: organizationAiProcessingSettingsTable.organizationId,
      set: { ...values, updatedAt: now },
    })
    .returning();

  return { settings: saved };
}

async function getDocumentProcessing({
  documentId,
  organizationId,
  db,
}: {
  documentId: string;
  organizationId: string;
  db: Database;
}) {
  const [processing] = await db
    .select()
    .from(documentAiProcessingTable)
    .where(
      and(
        eq(documentAiProcessingTable.documentId, documentId),
        eq(documentAiProcessingTable.organizationId, organizationId),
      ),
    );

  return { processing };
}

async function getDocumentsProcessing({
  documentIds,
  organizationId,
  db,
}: {
  documentIds: string[];
  organizationId: string;
  db: Database;
}) {
  if (documentIds.length === 0) {
    return { processings: [] };
  }

  const processings = await db
    .select()
    .from(documentAiProcessingTable)
    .where(
      and(
        inArray(documentAiProcessingTable.documentId, documentIds),
        eq(documentAiProcessingTable.organizationId, organizationId),
      ),
    );

  return { processings };
}

// Queues a suggestion for each document; documents already queued or running are left as they are
async function enqueueDocuments({
  documentIds,
  organizationId,
  modelId,
  reasoningEffort,
  userId,
  now = new Date(),
  db,
}: {
  documentIds: string[];
  organizationId: string;
  modelId: string;
  reasoningEffort: string | null;
  userId?: string;
  now?: Date;
  db: Database;
}) {
  if (documentIds.length === 0) {
    return { queuedDocumentIds: [] };
  }

  const queued = {
    status: AI_PROCESSING_STATUSES.QUEUED,
    suggestion: null,
    error: null,
    modelId,
    reasoningEffort,
    durationMs: null,
    inputTokens: null,
    outputTokens: null,
    requestedAt: now,
    requestedBy: userId ?? null,
    startedAt: null,
    finishedAt: null,
  };

  const rows = await db
    .insert(documentAiProcessingTable)
    .values(
      documentIds.map((documentId) => ({
        documentId,
        organizationId,
        ...queued,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: documentAiProcessingTable.documentId,
      set: { ...queued, updatedAt: now },
      setWhere: and(
        eq(documentAiProcessingTable.organizationId, organizationId),
        notInArray(documentAiProcessingTable.status, [
          AI_PROCESSING_STATUSES.QUEUED,
          AI_PROCESSING_STATUSES.RUNNING,
        ]),
      ),
    })
    .returning({ documentId: documentAiProcessingTable.documentId });

  return { queuedDocumentIds: rows.map(({ documentId }) => documentId) };
}

async function claimQueuedJobs({
  limit,
  now = new Date(),
  db,
}: {
  limit: number;
  now?: Date;
  db: Database;
}) {
  if (limit <= 0) {
    return { jobs: [] };
  }

  const candidates = await db
    .select({ id: documentAiProcessingTable.id })
    .from(documentAiProcessingTable)
    .where(eq(documentAiProcessingTable.status, AI_PROCESSING_STATUSES.QUEUED))
    .orderBy(asc(documentAiProcessingTable.requestedAt))
    .limit(limit);

  if (candidates.length === 0) {
    return { jobs: [] };
  }

  const jobs = await db
    .update(documentAiProcessingTable)
    .set({ status: AI_PROCESSING_STATUSES.RUNNING, startedAt: now, updatedAt: now })
    .where(
      and(
        inArray(
          documentAiProcessingTable.id,
          candidates.map(({ id }) => id),
        ),
        eq(documentAiProcessingTable.status, AI_PROCESSING_STATUSES.QUEUED),
      ),
    )
    .returning();

  return { jobs };
}

// After a restart, jobs that were running are queued again
async function requeueRunningJobs({ now = new Date(), db }: { now?: Date; db: Database }) {
  const rows = await db
    .update(documentAiProcessingTable)
    .set({ status: AI_PROCESSING_STATUSES.QUEUED, startedAt: null, updatedAt: now })
    .where(eq(documentAiProcessingTable.status, AI_PROCESSING_STATUSES.RUNNING))
    .returning({ id: documentAiProcessingTable.id });

  return { requeuedCount: rows.length };
}

async function getJobsStatuses({ jobIds, db }: { jobIds: string[]; db: Database }) {
  if (jobIds.length === 0) {
    return { statuses: new Map<string, AiProcessingStatus>() };
  }

  const rows = await db
    .select({ id: documentAiProcessingTable.id, status: documentAiProcessingTable.status })
    .from(documentAiProcessingTable)
    .where(inArray(documentAiProcessingTable.id, jobIds));

  return { statuses: new Map(rows.map(({ id, status }) => [id, status])) };
}

async function completeJob({
  jobId,
  suggestion,
  durationMs,
  inputTokens,
  outputTokens,
  now = new Date(),
  db,
}: {
  jobId: string;
  suggestion: AiProcessingSuggestion;
  durationMs: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  now?: Date;
  db: Database;
}) {
  const rows = await db
    .update(documentAiProcessingTable)
    .set({
      status: AI_PROCESSING_STATUSES.READY,
      suggestion,
      error: null,
      durationMs,
      inputTokens: inputTokens ?? null,
      outputTokens: outputTokens ?? null,
      finishedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(documentAiProcessingTable.id, jobId),
        eq(documentAiProcessingTable.status, AI_PROCESSING_STATUSES.RUNNING),
      ),
    )
    .returning({ id: documentAiProcessingTable.id });

  return { isUpdated: rows.length > 0 };
}

async function failJob({
  jobId,
  error,
  durationMs,
  now = new Date(),
  db,
}: {
  jobId: string;
  error: string;
  durationMs: number;
  now?: Date;
  db: Database;
}) {
  const rows = await db
    .update(documentAiProcessingTable)
    .set({
      status: AI_PROCESSING_STATUSES.FAILED,
      error,
      durationMs,
      finishedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(documentAiProcessingTable.id, jobId),
        eq(documentAiProcessingTable.status, AI_PROCESSING_STATUSES.RUNNING),
      ),
    )
    .returning({ id: documentAiProcessingTable.id });

  return { isUpdated: rows.length > 0 };
}

async function cancelDocuments({
  organizationId,
  documentIds,
  now = new Date(),
  db,
}: {
  organizationId: string;
  documentIds?: string[];
  now?: Date;
  db: Database;
}) {
  const rows = await db
    .update(documentAiProcessingTable)
    .set({ status: AI_PROCESSING_STATUSES.CANCELLED, finishedAt: now, updatedAt: now })
    .where(
      and(
        eq(documentAiProcessingTable.organizationId, organizationId),
        inArray(documentAiProcessingTable.status, [
          AI_PROCESSING_STATUSES.QUEUED,
          AI_PROCESSING_STATUSES.RUNNING,
        ]),
        documentIds ? inArray(documentAiProcessingTable.documentId, documentIds) : undefined,
      ),
    )
    .returning({ documentId: documentAiProcessingTable.documentId });

  return { cancelledDocumentIds: rows.map(({ documentId }) => documentId) };
}

async function markDocumentAsApplied({
  documentId,
  organizationId,
  userId,
  now = new Date(),
  db,
}: {
  documentId: string;
  organizationId: string;
  userId?: string;
  now?: Date;
  db: Database;
}) {
  const applied = {
    status: AI_PROCESSING_STATUSES.APPLIED,
    reviewedAt: now,
    reviewedBy: userId ?? null,
    updatedAt: now,
  };

  await db
    .insert(documentAiProcessingTable)
    .values({ documentId, organizationId, ...applied, createdAt: now })
    .onConflictDoUpdate({
      target: documentAiProcessingTable.documentId,
      set: applied,
      setWhere: eq(documentAiProcessingTable.organizationId, organizationId),
    });
}

async function dismissDocument({
  documentId,
  organizationId,
  now = new Date(),
  db,
}: {
  documentId: string;
  organizationId: string;
  now?: Date;
  db: Database;
}) {
  const rows = await db
    .update(documentAiProcessingTable)
    .set({ status: AI_PROCESSING_STATUSES.DISMISSED, updatedAt: now })
    .where(
      and(
        eq(documentAiProcessingTable.documentId, documentId),
        eq(documentAiProcessingTable.organizationId, organizationId),
        inArray(documentAiProcessingTable.status, [
          AI_PROCESSING_STATUSES.READY,
          AI_PROCESSING_STATUSES.FAILED,
          AI_PROCESSING_STATUSES.CANCELLED,
        ]),
      ),
    )
    .returning({ id: documentAiProcessingTable.id });

  return { isDismissed: rows.length > 0 };
}

// One-time migration from a "reviewed" tag: every document with the tag counts as reviewed
async function markDocumentsWithTagAsReviewed({
  organizationId,
  tagId,
  userId,
  now = new Date(),
  db,
}: {
  organizationId: string;
  tagId: string;
  userId?: string;
  now?: Date;
  db: Database;
}) {
  const documents = await db
    .select({ id: documentsTable.id })
    .from(documentsTable)
    .innerJoin(documentsTagsTable, eq(documentsTagsTable.documentId, documentsTable.id))
    .where(
      and(eq(documentsTable.organizationId, organizationId), eq(documentsTagsTable.tagId, tagId)),
    );

  if (documents.length === 0) {
    return { reviewedCount: 0 };
  }

  const applied = {
    status: AI_PROCESSING_STATUSES.APPLIED,
    reviewedAt: now,
    reviewedBy: userId ?? null,
    updatedAt: now,
  };

  const rows = await db
    .insert(documentAiProcessingTable)
    .values(
      documents.map(({ id }) => ({ documentId: id, organizationId, ...applied, createdAt: now })),
    )
    .onConflictDoUpdate({
      target: documentAiProcessingTable.documentId,
      set: applied,
      setWhere: and(
        eq(documentAiProcessingTable.organizationId, organizationId),
        notInArray(documentAiProcessingTable.status, [
          AI_PROCESSING_STATUSES.QUEUED,
          AI_PROCESSING_STATUSES.RUNNING,
          AI_PROCESSING_STATUSES.APPLIED,
        ]),
      ),
    })
    .returning({ id: documentAiProcessingTable.id });

  return { reviewedCount: rows.length };
}

async function getOrganizationDocumentsForProcessing({
  organizationId,
  filter,
  pageIndex,
  pageSize,
  db,
}: {
  organizationId: string;
  filter: AiProcessingDocumentFilter;
  pageIndex: number;
  pageSize: number;
  db: Database;
}) {
  const isReviewed = eq(documentAiProcessingTable.status, AI_PROCESSING_STATUSES.APPLIED);
  const filterCondition = {
    [AI_PROCESSING_DOCUMENT_FILTERS.OPEN]: or(
      isNull(documentAiProcessingTable.status),
      sql`${documentAiProcessingTable.status} <> ${AI_PROCESSING_STATUSES.APPLIED}`,
    ),
    [AI_PROCESSING_DOCUMENT_FILTERS.REVIEWED]: isReviewed,
    [AI_PROCESSING_DOCUMENT_FILTERS.REVIEWED_WITHOUT_NOTES]: and(
      isReviewed,
      or(isNull(documentsTable.notes), sql`trim(${documentsTable.notes}) = ''`),
    ),
  }[filter];

  const where = and(
    eq(documentsTable.organizationId, organizationId),
    eq(documentsTable.isDeleted, false),
    filterCondition,
  );

  const query = db
    .select({ document: documentColumnsWithoutContent, processing: documentAiProcessingTable })
    .from(documentsTable)
    .leftJoin(
      documentAiProcessingTable,
      eq(documentAiProcessingTable.documentId, documentsTable.id),
    )
    .where(where);

  const [rows, [countRow]] = await Promise.all([
    withPagination(query.$dynamic(), {
      orderByColumn: desc(documentsTable.createdAt),
      pageIndex,
      pageSize,
    }),
    db
      .select({ documentsCount: count() })
      .from(documentsTable)
      .leftJoin(
        documentAiProcessingTable,
        eq(documentAiProcessingTable.documentId, documentsTable.id),
      )
      .where(where),
  ]);

  return { rows, documentsCount: countRow?.documentsCount ?? 0 };
}
