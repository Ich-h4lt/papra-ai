import fs from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, test } from 'vitest';
import { createInMemoryDatabase } from '../../app/database/database.test-utils';
import { overrideConfig } from '../../config/config.test-utils';
import { createStorageService } from '../../storage/storage.services';
import { documentsTable } from '../documents.table';
import { fillDocumentPageCounts } from './fill-document-page-counts.task';

const fixturePdfPath = join(
  import.meta.dirname,
  '../../../../../../packages/lecture/fixtures/011-multipage-fr-scanned-pdf/011.input.pdf',
);

async function createDocumentsSetup() {
  const { db } = await createInMemoryDatabase({
    organizations: [{ id: 'organization-1', name: 'Organization 1' }],
  });

  const config = overrideConfig({ documentsStorage: { driver: 'in-memory' } });
  const documentsStorageService = createStorageService({
    storageConfig: config.documentsStorage,
    encryptionOptions: {
      isEncryptionEnabled: config.documentsStorage.encryption.isEncryptionEnabled,
      keyEncryptionKeys: config.documentsStorage.encryption.documentKeyEncryptionKeys,
    },
  });

  const addDocument = async ({
    id,
    mimeType,
    content,
    pageCount = null,
  }: {
    id: string;
    mimeType: string;
    content: Buffer | string;
    pageCount?: number | null;
  }) => {
    const storageKey = `organization-1/originals/${id}`;

    await db.insert(documentsTable).values({
      id,
      organizationId: 'organization-1',
      originalStorageKey: storageKey,
      mimeType,
      name: id,
      originalName: id,
      originalSha256Hash: id,
      pageCount,
    });

    await documentsStorageService.saveFile({
      fileStream: Readable.from([Buffer.from(content)]),
      fileName: id,
      mimeType,
      storageKey,
    });
  };

  const getPageCounts = async () =>
    Object.fromEntries(
      (await db.select().from(documentsTable)).map(({ id, pageCount }) => [id, pageCount]),
    );

  return { db, documentsStorageService, addDocument, getPageCounts };
}

describe('fill-document-page-counts task', () => {
  describe('fillDocumentPageCounts', () => {
    test('the page count of PDFs without one is read from the file, other documents are left untouched', async () => {
      const { db, documentsStorageService, addDocument, getPageCounts } =
        await createDocumentsSetup();
      const pdf = await fs.readFile(fixturePdfPath);

      await addDocument({ id: 'pdf-1', mimeType: 'application/pdf', content: pdf });
      await addDocument({
        id: 'pdf-known',
        mimeType: 'application/pdf',
        content: pdf,
        pageCount: 7,
      });
      await addDocument({ id: 'txt-1', mimeType: 'text/plain', content: 'hello' });

      const result = await fillDocumentPageCounts({ db, documentsStorageService });

      expect(result).to.eql({ processedCount: 1, failedCount: 0, hasMore: false });
      expect(await getPageCounts()).to.eql({ 'pdf-1': 2, 'pdf-known': 7, 'txt-1': null });
    });

    test('a PDF whose page count cannot be read gets 0, so it is not read again on the next run', async () => {
      const { db, documentsStorageService, addDocument, getPageCounts } =
        await createDocumentsSetup();

      await addDocument({ id: 'broken', mimeType: 'application/pdf', content: 'not a pdf' });

      expect(await fillDocumentPageCounts({ db, documentsStorageService })).to.eql({
        processedCount: 1,
        failedCount: 1,
        hasMore: false,
      });
      expect(await getPageCounts()).to.eql({ broken: 0 });

      expect(await fillDocumentPageCounts({ db, documentsStorageService })).to.eql({
        processedCount: 0,
        failedCount: 0,
        hasMore: false,
      });
    });

    test('documents are processed in batches, hasMore tells if another batch is needed', async () => {
      const { db, documentsStorageService, addDocument, getPageCounts } =
        await createDocumentsSetup();
      const pdf = await fs.readFile(fixturePdfPath);

      await addDocument({ id: 'pdf-1', mimeType: 'application/pdf', content: pdf });
      await addDocument({ id: 'pdf-2', mimeType: 'application/pdf', content: pdf });

      expect(await fillDocumentPageCounts({ db, documentsStorageService, limit: 1 })).to.include({
        processedCount: 1,
        hasMore: true,
      });
      expect(await fillDocumentPageCounts({ db, documentsStorageService, limit: 1 })).to.include({
        processedCount: 1,
        hasMore: true,
      });
      expect(await fillDocumentPageCounts({ db, documentsStorageService, limit: 1 })).to.include({
        processedCount: 0,
        hasMore: false,
      });
      expect(await getPageCounts()).to.eql({ 'pdf-1': 2, 'pdf-2': 2 });
    });
  });
});
