import type { Migration } from '../migrations.types';
import { sql } from 'drizzle-orm';

export const duplicateDetectionMigration = {
  name: 'duplicate-detection',

  up: async ({ db }) => {
    await db.batch([
      db.run(sql`
        CREATE TABLE IF NOT EXISTS "document_duplicate_findings" (
          "id" text PRIMARY KEY NOT NULL,
          "created_at" integer NOT NULL,
          "updated_at" integer NOT NULL,
          "organization_id" text NOT NULL,
          "document_id" text NOT NULL,
          "duplicate_of_document_id" text NOT NULL,
          "text_score" integer NOT NULL,
          "number_score" integer,
          "status" text NOT NULL,
          "dismissed_at" integer,
          "dismissed_by" text,
          FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON UPDATE cascade ON DELETE cascade,
          FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON UPDATE cascade ON DELETE cascade,
          FOREIGN KEY ("duplicate_of_document_id") REFERENCES "documents"("id") ON UPDATE cascade ON DELETE cascade,
          FOREIGN KEY ("dismissed_by") REFERENCES "users"("id") ON UPDATE cascade ON DELETE set null
        );
      `),
      db.run(
        sql`CREATE UNIQUE INDEX IF NOT EXISTS "document_duplicate_findings_pair_unique" ON "document_duplicate_findings" ("document_id", "duplicate_of_document_id")`,
      ),
      db.run(
        sql`CREATE INDEX IF NOT EXISTS "document_duplicate_findings_organization_id_status_index" ON "document_duplicate_findings" ("organization_id", "status")`,
      ),
      db.run(
        sql`CREATE INDEX IF NOT EXISTS "document_duplicate_findings_duplicate_of_document_id_index" ON "document_duplicate_findings" ("duplicate_of_document_id")`,
      ),
    ]);
  },

  down: async ({ db }) => {
    await db.batch([
      db.run(
        sql`DROP INDEX IF EXISTS "document_duplicate_findings_duplicate_of_document_id_index"`,
      ),
      db.run(sql`DROP INDEX IF EXISTS "document_duplicate_findings_organization_id_status_index"`),
      db.run(sql`DROP INDEX IF EXISTS "document_duplicate_findings_pair_unique"`),
      db.run(sql`DROP TABLE IF EXISTS "document_duplicate_findings"`),
    ]);
  },
} satisfies Migration;
