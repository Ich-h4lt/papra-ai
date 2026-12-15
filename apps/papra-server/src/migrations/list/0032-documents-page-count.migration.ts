import type { Migration } from '../migrations.types';
import { sql } from 'drizzle-orm';

export const documentsPageCountMigration = {
  name: 'documents-page-count',

  up: async ({ db }) => {
    const tableInfo = await db.run(sql`PRAGMA table_info(documents)`);
    const existingColumns = tableInfo.rows.map((row) => row.name);

    if (!existingColumns.includes('page_count')) {
      await db.run(sql`ALTER TABLE documents ADD COLUMN page_count INTEGER`);
    }
  },

  down: async ({ db }) => {
    await db.run(sql`ALTER TABLE documents DROP COLUMN page_count`);
  },
} satisfies Migration;
