import type { Database } from '../../app/database/database.types';
import type { StorageService } from '../../storage/storage.services';
import type { TaskServices } from '../../tasks/tasks.services';
import { setImmediate } from 'node:timers/promises';
import { getPdfPageCount } from '@papra/lecture';
import { and, eq, isNull } from 'drizzle-orm';
import { createLogger } from '../../shared/logger/logger';
import { collectStreamToFile } from '../../shared/streams/stream.convertion';
import { documentsTable } from '../documents.table';

// papra-ai: page counts of PDFs uploaded before the page count was stored. New and reprocessed
// documents get it during content extraction. A PDF whose page count cannot be read gets 0, so
// it is not read again on every start; reprocessing the document sets the real value.

export const FILL_DOCUMENT_PAGE_COUNTS_TASK_NAME = 'fill-document-page-counts';
const BATCH_SIZE = 50;
const START_DELAY_MS = 5 * 60 * 1000;

const logger = createLogger({ namespace: 'tasks:fill-document-page-counts' });

async function getPdfDocumentsWithoutPageCount({ db, limit }: { db: Database; limit: number }) {
  return db
    .select({
      id: documentsTable.id,
      organizationId: documentsTable.organizationId,
      name: documentsTable.name,
      mimeType: documentsTable.mimeType,
      originalStorageKey: documentsTable.originalStorageKey,
      fileEncryptionAlgorithm: documentsTable.fileEncryptionAlgorithm,
      fileEncryptionKekVersion: documentsTable.fileEncryptionKekVersion,
      fileEncryptionKeyWrapped: documentsTable.fileEncryptionKeyWrapped,
    })
    .from(documentsTable)
    .where(and(eq(documentsTable.mimeType, 'application/pdf'), isNull(documentsTable.pageCount)))
    .limit(limit);
}

export async function fillDocumentPageCounts({
  db,
  documentsStorageService,
  limit = BATCH_SIZE,
}: {
  db: Database;
  documentsStorageService: StorageService;
  limit?: number;
}) {
  const documents = await getPdfDocumentsWithoutPageCount({ db, limit });
  let failedCount = 0;

  for (const document of documents) {
    let pageCount = 0;

    try {
      const { fileStream } = await documentsStorageService.getFileStream({
        storageKey: document.originalStorageKey,
        fileEncryptionAlgorithm: document.fileEncryptionAlgorithm,
        fileEncryptionKekVersion: document.fileEncryptionKekVersion,
        fileEncryptionKeyWrapped: document.fileEncryptionKeyWrapped,
      });
      const { file } = await collectStreamToFile({
        fileStream,
        fileName: document.name,
        mimeType: document.mimeType,
      });

      ({ pageCount } = await getPdfPageCount({ arrayBuffer: await file.arrayBuffer() }));
    } catch (error) {
      failedCount += 1;
      logger.warn({ documentId: document.id, error }, 'Could not read the page count of a PDF');
    }

    await db
      .update(documentsTable)
      .set({ pageCount })
      .where(
        and(
          eq(documentsTable.id, document.id),
          eq(documentsTable.organizationId, document.organizationId),
        ),
      );

    // Keep the server responsive between two files
    await setImmediate();
  }

  return { processedCount: documents.length, failedCount, hasMore: documents.length === limit };
}

export async function registerFillDocumentPageCountsTask({
  taskServices,
  db,
  documentsStorageService,
}: {
  taskServices: TaskServices;
  db: Database;
  documentsStorageService: StorageService;
}) {
  taskServices.registerTask({
    taskName: FILL_DOCUMENT_PAGE_COUNTS_TASK_NAME,
    handler: async () => {
      const startedAt = Date.now();
      const result = await fillDocumentPageCounts({ db, documentsStorageService });

      logger.info(
        { ...result, durationMs: Date.now() - startedAt },
        'Filled in page counts of PDF documents',
      );

      // One batch per job, so other background tasks can run in between
      if (result.hasMore) {
        await taskServices.scheduleJob({ taskName: FILL_DOCUMENT_PAGE_COUNTS_TASK_NAME, data: {} });
      }

      return result;
    },
  });

  try {
    const [remaining] = await getPdfDocumentsWithoutPageCount({ db, limit: 1 });

    if (remaining) {
      const scheduledAt = new Date(Date.now() + START_DELAY_MS);

      await taskServices.scheduleJob({
        taskName: FILL_DOCUMENT_PAGE_COUNTS_TASK_NAME,
        data: {},
        scheduledAt,
      });

      logger.info(
        { scheduledAt },
        'PDF documents without page count found, filling in after startup',
      );
    }
  } catch (error) {
    logger.error({ error }, 'Could not check for PDF documents without page count');
  }
}
