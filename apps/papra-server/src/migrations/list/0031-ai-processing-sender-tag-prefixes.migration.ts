import type { Migration } from '../migrations.types';
import { sql } from 'drizzle-orm';

export const aiProcessingSenderTagPrefixesMigration = {
  name: 'ai-processing-sender-tag-prefixes',

  up: async ({ db }) => {
    const tableInfo = await db.run(sql`PRAGMA table_info(organization_ai_processing_settings)`);
    const existingColumns = tableInfo.rows.map((row) => row.name);

    if (!existingColumns.includes('sender_tag_prefixes')) {
      await db.run(
        sql`ALTER TABLE organization_ai_processing_settings ADD COLUMN sender_tag_prefixes TEXT`,
      );
    }
  },

  down: async ({ db }) => {
    await db.run(
      sql`ALTER TABLE organization_ai_processing_settings DROP COLUMN sender_tag_prefixes`,
    );
  },
} satisfies Migration;
