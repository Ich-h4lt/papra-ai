import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createPrimaryKeyField, createTimestampColumns } from '../shared/db/columns.helpers';
import { documentsTable } from '../documents/documents.table';
import { organizationsTable } from '../organizations/organizations.table';
import { usersTable } from '../users/users.table';
import {
  AI_PROCESSING_SETTINGS_ID_PREFIX,
  DOCUMENT_AI_PROCESSING_ID_PREFIX,
} from './ai-processing.constants';
import type { AiProcessingField, AiProcessingStatus } from './ai-processing.constants';
import type { AiProcessingSuggestion } from './ai-processing.types';

export const organizationAiProcessingSettingsTable = sqliteTable(
  'organization_ai_processing_settings',
  {
    ...createPrimaryKeyField({ prefix: AI_PROCESSING_SETTINGS_ID_PREFIX }),
    ...createTimestampColumns(),

    organizationId: text('organization_id')
      .notNull()
      .unique()
      .references(() => organizationsTable.id, { onDelete: 'cascade', onUpdate: 'cascade' }),

    // Null means "use the default"
    prompt: text('prompt'),
    nameTemplate: text('name_template'),
    typeTagPrefix: text('type_tag_prefix'),
    whoTagPrefixes: text('who_tag_prefixes', { mode: 'json' }).$type<string[]>(),
    senderTagPrefixes: text('sender_tag_prefixes', { mode: 'json' }).$type<string[]>(),
    ignoredTagPrefixes: text('ignored_tag_prefixes', { mode: 'json' }).$type<string[]>(),
    summaryToNotes: integer('summary_to_notes', { mode: 'boolean' }),
    requiredFields: text('required_fields', { mode: 'json' }).$type<AiProcessingField[]>(),
    canCreateNewTags: integer('can_create_new_tags', { mode: 'boolean' }),

    updatedBy: text('updated_by').references(() => usersTable.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
  },
);

export const documentAiProcessingTable = sqliteTable('document_ai_processing', {
  ...createPrimaryKeyField({ prefix: DOCUMENT_AI_PROCESSING_ID_PREFIX }),
  ...createTimestampColumns(),

  documentId: text('document_id')
    .notNull()
    .unique()
    .references(() => documentsTable.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  organizationId: text('organization_id')
    .notNull()
    .references(() => organizationsTable.id, { onDelete: 'cascade', onUpdate: 'cascade' }),

  status: text('status').$type<AiProcessingStatus>().notNull(),
  suggestion: text('suggestion', { mode: 'json' }).$type<AiProcessingSuggestion>(),
  error: text('error'),

  modelId: text('model_id'),
  reasoningEffort: text('reasoning_effort'),
  durationMs: integer('duration_ms'),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),

  requestedAt: integer('requested_at', { mode: 'timestamp_ms' }),
  requestedBy: text('requested_by').references(() => usersTable.id, {
    onDelete: 'set null',
    onUpdate: 'cascade',
  }),
  startedAt: integer('started_at', { mode: 'timestamp_ms' }),
  finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
  reviewedAt: integer('reviewed_at', { mode: 'timestamp_ms' }),
  reviewedBy: text('reviewed_by').references(() => usersTable.id, {
    onDelete: 'set null',
    onUpdate: 'cascade',
  }),
});
