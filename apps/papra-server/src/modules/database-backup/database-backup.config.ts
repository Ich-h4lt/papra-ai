import type { ConfigDefinition } from 'figue';
import * as v from 'valibot';
import { booleanishSchema } from '../config/config.schemas';
import { strictlyPositiveIntegerSchema } from '../shared/schemas/number.schemas';

const coercedStrictlyPositiveIntegerSchema = v.union([
  strictlyPositiveIntegerSchema,
  v.pipe(v.string(), v.toNumber(), strictlyPositiveIntegerSchema),
]);

export const databaseBackupConfig = {
  isEnabled: {
    doc: 'Whether to create scheduled backups of the database. Only supported for local, unencrypted SQLite databases (a `file:` database URL without encryption key).',
    schema: booleanishSchema,
    default: false,
    env: 'DATABASE_BACKUP_ENABLED',
  },
  cron: {
    doc: 'The cron schedule for the database backups, in the server time zone. A missed backup (e.g. the server was stopped at that time) is caught up shortly after the next start.',
    schema: v.string(),
    default: '0 4 * * *',
    env: 'DATABASE_BACKUP_CRON',
  },
  directory: {
    doc: 'The directory where the database backups are stored. Defaults to a `backups` directory next to the database file (`./app-data/db/backups` when using docker).',
    schema: v.optional(v.string()),
    default: undefined,
    env: 'DATABASE_BACKUP_DIRECTORY',
  },
  retentionCount: {
    doc: 'The number of database backups to keep (at least 1), older backups are deleted after each successful backup.',
    schema: coercedStrictlyPositiveIntegerSchema,
    default: 14,
    env: 'DATABASE_BACKUP_RETENTION_COUNT',
  },
} as const satisfies ConfigDefinition;
