import type { Migration } from '../migrations.types';
import { sql } from 'drizzle-orm';

export const aiProcessingMigration = {
  name: 'ai-processing',

  up: async ({ db }) => {
    await db.batch([
      db.run(sql`
        CREATE TABLE IF NOT EXISTS "organization_ai_processing_settings" (
          "id" text PRIMARY KEY NOT NULL,
          "created_at" integer NOT NULL,
          "updated_at" integer NOT NULL,
          "organization_id" text NOT NULL,
          "prompt" text,
          "name_template" text,
          "type_tag_prefix" text,
          "who_tag_prefixes" text,
          "ignored_tag_prefixes" text,
          "summary_to_notes" integer,
          "required_fields" text,
          "can_create_new_tags" integer,
          "updated_by" text,
          FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON UPDATE cascade ON DELETE cascade,
          FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON UPDATE cascade ON DELETE set null,
          UNIQUE("organization_id")
        );
      `),
      db.run(sql`
        CREATE TABLE IF NOT EXISTS "document_ai_processing" (
          "id" text PRIMARY KEY NOT NULL,
          "created_at" integer NOT NULL,
          "updated_at" integer NOT NULL,
          "document_id" text NOT NULL,
          "organization_id" text NOT NULL,
          "status" text NOT NULL,
          "suggestion" text,
          "error" text,
          "model_id" text,
          "reasoning_effort" text,
          "duration_ms" integer,
          "input_tokens" integer,
          "output_tokens" integer,
          "requested_at" integer,
          "requested_by" text,
          "started_at" integer,
          "finished_at" integer,
          "reviewed_at" integer,
          "reviewed_by" text,
          FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON UPDATE cascade ON DELETE cascade,
          FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON UPDATE cascade ON DELETE cascade,
          FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON UPDATE cascade ON DELETE set null,
          FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON UPDATE cascade ON DELETE set null,
          UNIQUE("document_id")
        );
      `),
      db.run(
        sql`CREATE INDEX IF NOT EXISTS "document_ai_processing_organization_id_status_index" ON "document_ai_processing" ("organization_id", "status")`,
      ),
      db.run(
        sql`CREATE INDEX IF NOT EXISTS "document_ai_processing_status_requested_at_index" ON "document_ai_processing" ("status", "requested_at")`,
      ),
    ]);
  },

  down: async ({ db }) => {
    await db.batch([
      db.run(sql`DROP INDEX IF EXISTS "document_ai_processing_status_requested_at_index"`),
      db.run(sql`DROP INDEX IF EXISTS "document_ai_processing_organization_id_status_index"`),
      db.run(sql`DROP TABLE IF EXISTS "document_ai_processing"`),
      db.run(sql`DROP TABLE IF EXISTS "organization_ai_processing_settings"`),
    ]);
  },
} satisfies Migration;
