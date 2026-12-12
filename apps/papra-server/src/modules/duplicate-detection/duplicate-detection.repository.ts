import type { SQL } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { Database } from '../app/database/database.types';
import { injectArguments } from '@corentinth/chisels';
import { and, count, desc, eq, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { createIterator } from '../app/database/database.usecases';
import { documentsFtsTable } from '../documents/document-search/database-fts5/database-fts5.tables';
import { documentsTable } from '../documents/documents.table';
import { withPagination } from '../shared/db/pagination';
import { DUPLICATE_FINDING_STATUSES } from './duplicate-detection.constants';
import { documentDuplicateFindingsTable } from './duplicate-detection.tables';

export type DuplicateDetectionRepository = ReturnType<typeof createDuplicateDetectionRepository>;

export type DuplicateFindingToSave = {
  documentId: string;
  duplicateOfDocumentId: string;
  textScore: number;
  numberScore: number | null;
};

export function createDuplicateDetectionRepository({ db }: { db: Database }) {
  return injectArguments(
    {
      getDocumentForDuplicateCheck,
      findDuplicateCandidates,
      replaceOpenFindingsOfDocument,
      getOrganizationOpenFindings,
      getOrganizationOpenFindingsCount,
      getDocumentOpenFindings,
      dismissFinding,
      getOrganizationUndeletedDocumentIdsIterator,
      getOrganizationUndeletedDocumentsCount,
    },
    { db },
  );
}

type DocumentSummaryColumnsSource = Record<
  'id' | 'name' | 'mimeType' | 'originalSize' | 'createdAt' | 'documentDate',
  AnySQLiteColumn
>;

// Generic so it works with the aliased documents tables used in the joins
const documentSummaryColumns = <T extends DocumentSummaryColumnsSource>(table: T) => ({
  id: table.id,
  name: table.name,
  mimeType: table.mimeType,
  originalSize: table.originalSize,
  createdAt: table.createdAt,
  documentDate: table.documentDate,
});

async function getDocumentForDuplicateCheck({
  documentId,
  organizationId,
  db,
}: {
  documentId: string;
  organizationId: string;
  db: Database;
}) {
  const [document] = await db
    .select({
      id: documentsTable.id,
      organizationId: documentsTable.organizationId,
      content: documentsTable.content,
      createdAt: documentsTable.createdAt,
      isDeleted: documentsTable.isDeleted,
    })
    .from(documentsTable)
    .where(
      and(eq(documentsTable.id, documentId), eq(documentsTable.organizationId, organizationId)),
    );

  return { document };
}

// Uses the full-text index to only load the few documents sharing distinctive terms with the checked one
async function findDuplicateCandidates({
  organizationId,
  excludedDocumentId,
  ftsQuery,
  limit,
  db,
}: {
  organizationId: string;
  excludedDocumentId: string;
  ftsQuery: string;
  limit: number;
  db: Database;
}) {
  const candidates = await db
    .select({
      id: documentsTable.id,
      content: documentsTable.content,
      createdAt: documentsTable.createdAt,
    })
    .from(documentsFtsTable)
    .innerJoin(documentsTable, eq(documentsTable.id, documentsFtsTable.documentId))
    .where(
      and(
        eq(documentsFtsTable, ftsQuery),
        eq(documentsTable.organizationId, organizationId),
        eq(documentsTable.isDeleted, false),
        ne(documentsTable.id, excludedDocumentId),
      ),
    )
    .orderBy(sql`bm25(${documentsFtsTable})`)
    .limit(limit);

  return { candidates };
}

// Open findings of a document are recomputed on every check, dismissed ones are kept so they don't come back
async function replaceOpenFindingsOfDocument({
  organizationId,
  documentId,
  findings,
  db,
}: {
  organizationId: string;
  documentId: string;
  findings: DuplicateFindingToSave[];
  db: Database;
}) {
  const now = new Date();

  const deleteQuery = db
    .delete(documentDuplicateFindingsTable)
    .where(
      and(
        eq(documentDuplicateFindingsTable.status, DUPLICATE_FINDING_STATUSES.OPEN),
        or(
          eq(documentDuplicateFindingsTable.documentId, documentId),
          eq(documentDuplicateFindingsTable.duplicateOfDocumentId, documentId),
        ),
      ),
    );

  const insertQueries = findings.map((finding) =>
    db
      .insert(documentDuplicateFindingsTable)
      .values({
        organizationId,
        ...finding,
        status: DUPLICATE_FINDING_STATUSES.OPEN,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          documentDuplicateFindingsTable.documentId,
          documentDuplicateFindingsTable.duplicateOfDocumentId,
        ],
        set: { textScore: finding.textScore, numberScore: finding.numberScore, updatedAt: now },
      }),
  );

  await db.batch([deleteQuery, ...insertQueries]);
}

function buildOpenFindingsQueryParts({ organizationId }: { organizationId: string }) {
  const document = alias(documentsTable, 'document');
  const duplicateOf = alias(documentsTable, 'duplicate_of');

  const where = and(
    eq(documentDuplicateFindingsTable.organizationId, organizationId),
    eq(documentDuplicateFindingsTable.status, DUPLICATE_FINDING_STATUSES.OPEN),
    // Findings involving a document in the trash are hidden, they come back if it is restored
    eq(document.isDeleted, false),
    eq(duplicateOf.isDeleted, false),
  );

  return { document, duplicateOf, where };
}

// Open findings with a summary of both documents
function selectOpenFindings({
  organizationId,
  condition,
  db,
}: {
  organizationId: string;
  condition?: SQL;
  db: Database;
}) {
  const { document, duplicateOf, where } = buildOpenFindingsQueryParts({ organizationId });

  return db
    .select({
      id: documentDuplicateFindingsTable.id,
      textScore: documentDuplicateFindingsTable.textScore,
      numberScore: documentDuplicateFindingsTable.numberScore,
      createdAt: documentDuplicateFindingsTable.createdAt,
      document: documentSummaryColumns(document),
      duplicateOf: documentSummaryColumns(duplicateOf),
    })
    .from(documentDuplicateFindingsTable)
    .innerJoin(document, eq(document.id, documentDuplicateFindingsTable.documentId))
    .innerJoin(
      duplicateOf,
      eq(duplicateOf.id, documentDuplicateFindingsTable.duplicateOfDocumentId),
    )
    .where(and(where, condition))
    .$dynamic();
}

async function getOrganizationOpenFindings({
  organizationId,
  pageIndex,
  pageSize,
  db,
}: {
  organizationId: string;
  pageIndex: number;
  pageSize: number;
  db: Database;
}) {
  const findings = await withPagination(selectOpenFindings({ organizationId, db }), {
    orderByColumn: desc(documentDuplicateFindingsTable.createdAt),
    pageIndex,
    pageSize,
  });

  return { findings };
}

async function getOrganizationOpenFindingsCount({
  organizationId,
  db,
}: {
  organizationId: string;
  db: Database;
}) {
  const { document, duplicateOf, where } = buildOpenFindingsQueryParts({ organizationId });

  const [record] = await db
    .select({ findingsCount: count(documentDuplicateFindingsTable.id) })
    .from(documentDuplicateFindingsTable)
    .innerJoin(document, eq(document.id, documentDuplicateFindingsTable.documentId))
    .innerJoin(
      duplicateOf,
      eq(duplicateOf.id, documentDuplicateFindingsTable.duplicateOfDocumentId),
    )
    .where(where);

  return { findingsCount: record?.findingsCount ?? 0 };
}

async function getDocumentOpenFindings({
  organizationId,
  documentId,
  db,
}: {
  organizationId: string;
  documentId: string;
  db: Database;
}) {
  const findings = await selectOpenFindings({
    organizationId,
    condition: or(
      eq(documentDuplicateFindingsTable.documentId, documentId),
      eq(documentDuplicateFindingsTable.duplicateOfDocumentId, documentId),
    ),
    db,
  }).orderBy(desc(documentDuplicateFindingsTable.textScore));

  return { findings };
}

async function dismissFinding({
  organizationId,
  findingId,
  userId,
  db,
}: {
  organizationId: string;
  findingId: string;
  userId: string;
  db: Database;
}) {
  const now = new Date();

  const [finding] = await db
    .update(documentDuplicateFindingsTable)
    .set({
      status: DUPLICATE_FINDING_STATUSES.DISMISSED,
      dismissedAt: now,
      dismissedBy: userId,
      updatedAt: now,
    })
    .where(
      and(
        eq(documentDuplicateFindingsTable.id, findingId),
        eq(documentDuplicateFindingsTable.organizationId, organizationId),
      ),
    )
    .returning();

  return { finding };
}

function getOrganizationUndeletedDocumentIdsIterator({
  organizationId,
  batchSize = 100,
  db,
}: {
  organizationId: string;
  batchSize?: number;
  db: Database;
}) {
  const query = db
    .select({ id: documentsTable.id })
    .from(documentsTable)
    .where(
      and(eq(documentsTable.organizationId, organizationId), eq(documentsTable.isDeleted, false)),
    )
    .orderBy(documentsTable.createdAt)
    .$dynamic();

  return createIterator({ query, batchSize });
}

async function getOrganizationUndeletedDocumentsCount({
  organizationId,
  db,
}: {
  organizationId: string;
  db: Database;
}) {
  const [record] = await db
    .select({ documentsCount: count(documentsTable.id) })
    .from(documentsTable)
    .where(
      and(eq(documentsTable.organizationId, organizationId), eq(documentsTable.isDeleted, false)),
    );

  return { documentsCount: record?.documentsCount ?? 0 };
}
