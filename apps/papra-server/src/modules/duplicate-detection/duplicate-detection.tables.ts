import type { DuplicateFindingStatus } from './duplicate-detection.constants';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { documentsTable } from '../documents/documents.table';
import { organizationsTable } from '../organizations/organizations.table';
import { createPrimaryKeyField, createTimestampColumns } from '../shared/db/columns.helpers';
import { usersTable } from '../users/users.table';
import { DOCUMENT_DUPLICATE_FINDING_ID_PREFIX } from './duplicate-detection.constants';

// One row per pair of documents found to be (possibly) the same:
// document_id is the more recent document, duplicate_of_document_id the older one.
// The unique pair constraint and the indexes are created in the migration.
export const documentDuplicateFindingsTable = sqliteTable('document_duplicate_findings', {
  ...createPrimaryKeyField({ prefix: DOCUMENT_DUPLICATE_FINDING_ID_PREFIX }),
  ...createTimestampColumns(),

  organizationId: text('organization_id')
    .notNull()
    .references(() => organizationsTable.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  documentId: text('document_id')
    .notNull()
    .references(() => documentsTable.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  duplicateOfDocumentId: text('duplicate_of_document_id')
    .notNull()
    .references(() => documentsTable.id, { onDelete: 'cascade', onUpdate: 'cascade' }),

  // Similarities in percent (0 to 100), number score is null when too few numbers were found
  textScore: integer('text_score').notNull(),
  numberScore: integer('number_score'),

  status: text('status').$type<DuplicateFindingStatus>().notNull(),
  dismissedAt: integer('dismissed_at', { mode: 'timestamp_ms' }),
  dismissedBy: text('dismissed_by').references(() => usersTable.id, {
    onDelete: 'set null',
    onUpdate: 'cascade',
  }),
});
