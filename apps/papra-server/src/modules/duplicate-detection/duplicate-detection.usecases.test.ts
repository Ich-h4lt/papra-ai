import { describe, expect, test } from 'vitest';
import { createForbiddenError } from '../app/auth/auth.errors';
import { createInMemoryDatabase } from '../app/database/database.test-utils';
import { overrideConfig } from '../config/config.test-utils';
import { createDocumentSearchRepository } from '../documents/document-search/database-fts5/database-fts5.repository';
import { createOrganizationsRepository } from '../organizations/organizations.repository';
import { createDuplicateDetectionRepository } from './duplicate-detection.repository';
import {
  checkDocumentForDuplicates,
  checkOrganizationForDuplicates,
  ensureUserCanCheckOrganizationDuplicates,
} from './duplicate-detection.usecases';

const invoice = `
  Example Energy Ltd, 12 Sample Street, 10115 Berlin
  Invoice number 2024-118734, customer number 5501234
  Invoice date 03.04.2024, billing period 01.03.2024 to 31.03.2024
  Electricity consumption 312 kWh, base fee 12.50 EUR, energy price 98.34 EUR
  Total amount 110.84 EUR will be debited from your account DE00 1234 5678 9012 3456 78 on 15.04.2024.
  Thank you for choosing Example Energy, your partner for green electricity.
`;

const rescannedInvoice = invoice.replace('energy price', 'energy prlce');

const nextMonthInvoice = `
  Example Energy Ltd, 12 Sample Street, 10115 Berlin
  Invoice number 2024-121907, customer number 5501234
  Invoice date 03.05.2024, billing period 01.04.2024 to 30.04.2024
  Electricity consumption 287 kWh, base fee 12.50 EUR, energy price 90.46 EUR
  Total amount 102.96 EUR will be debited from your account DE00 1234 5678 9012 3456 78 on 15.05.2024.
  Thank you for choosing Example Energy, your partner for green electricity.
`;

function createDocument({
  id,
  content,
  createdAt,
  organizationId = 'org_1',
  isDeleted = false,
}: {
  id: string;
  content: string;
  createdAt: Date;
  organizationId?: string;
  isDeleted?: boolean;
}) {
  return {
    id,
    organizationId,
    name: `${id}.pdf`,
    originalName: `${id}.pdf`,
    content,
    originalStorageKey: '',
    mimeType: 'application/pdf',
    originalSha256Hash: `hash-${id}`,
    isDeleted,
    createdAt,
    updatedAt: createdAt,
  };
}

async function setup({ documents }: { documents: ReturnType<typeof createDocument>[] }) {
  const { db } = await createInMemoryDatabase({
    organizations: [
      { id: 'org_1', name: 'Organization 1' },
      { id: 'org_2', name: 'Organization 2' },
    ],
    users: [{ id: 'usr_1', email: 'user@example.com' }],
    documents,
  });

  await createDocumentSearchRepository({ db }).indexDocuments({ documents });

  const config = overrideConfig({ duplicateDetection: { isEnabled: true } });
  const duplicateDetectionRepository = createDuplicateDetectionRepository({ db });

  return { db, config, duplicateDetectionRepository };
}

describe('duplicate-detection usecases', () => {
  describe('checkDocumentForDuplicates', () => {
    test('a rescanned document is reported as a duplicate of the older one, a document based on the same template is not', async () => {
      const { config, duplicateDetectionRepository } = await setup({
        documents: [
          createDocument({ id: 'doc_1', content: invoice, createdAt: new Date('2024-04-05') }),
          createDocument({
            id: 'doc_2',
            content: nextMonthInvoice,
            createdAt: new Date('2024-05-05'),
          }),
          createDocument({
            id: 'doc_3',
            content: rescannedInvoice,
            createdAt: new Date('2024-06-01'),
          }),
        ],
      });

      const result = await checkDocumentForDuplicates({
        documentId: 'doc_3',
        organizationId: 'org_1',
        duplicateDetectionRepository,
        config,
      });

      expect(result).to.eql({ duplicatesCount: 1, candidatesCount: 2 });

      const { findings } = await duplicateDetectionRepository.getOrganizationOpenFindings({
        organizationId: 'org_1',
        pageIndex: 0,
        pageSize: 10,
      });

      expect(findings).to.have.length(1);
      expect(findings[0]?.document.id).to.eql('doc_3');
      expect(findings[0]?.duplicateOf.id).to.eql('doc_1');
      expect(findings[0]?.numberScore).to.eql(100);
    });

    test('documents of other organizations and documents in the trash are not used as candidates', async () => {
      const { config, duplicateDetectionRepository } = await setup({
        documents: [
          createDocument({
            id: 'doc_1',
            content: invoice,
            createdAt: new Date('2024-04-05'),
            organizationId: 'org_2',
          }),
          createDocument({
            id: 'doc_2',
            content: invoice,
            createdAt: new Date('2024-04-06'),
            isDeleted: true,
          }),
          createDocument({ id: 'doc_3', content: invoice, createdAt: new Date('2024-06-01') }),
        ],
      });

      const result = await checkDocumentForDuplicates({
        documentId: 'doc_3',
        organizationId: 'org_1',
        duplicateDetectionRepository,
        config,
      });

      expect(result).to.eql({ duplicatesCount: 0, candidatesCount: 0 });
    });

    test('a dismissed finding is not reported again when the document is checked again', async () => {
      const { config, duplicateDetectionRepository } = await setup({
        documents: [
          createDocument({ id: 'doc_1', content: invoice, createdAt: new Date('2024-04-05') }),
          createDocument({
            id: 'doc_2',
            content: rescannedInvoice,
            createdAt: new Date('2024-06-01'),
          }),
        ],
      });

      await checkDocumentForDuplicates({
        documentId: 'doc_2',
        organizationId: 'org_1',
        duplicateDetectionRepository,
        config,
      });

      const { findings } = await duplicateDetectionRepository.getDocumentOpenFindings({
        organizationId: 'org_1',
        documentId: 'doc_1',
      });

      expect(findings).to.have.length(1);

      await duplicateDetectionRepository.dismissFinding({
        organizationId: 'org_1',
        findingId: findings[0]!.id,
        userId: 'usr_1',
      });

      await checkDocumentForDuplicates({
        documentId: 'doc_2',
        organizationId: 'org_1',
        duplicateDetectionRepository,
        config,
      });

      const { findingsCount } = await duplicateDetectionRepository.getOrganizationOpenFindingsCount(
        { organizationId: 'org_1' },
      );

      expect(findingsCount).to.eql(0);
    });

    test('documents without enough text are not compared', async () => {
      const { config, duplicateDetectionRepository } = await setup({
        documents: [
          createDocument({ id: 'doc_1', content: 'Scan 0001', createdAt: new Date('2024-04-05') }),
          createDocument({ id: 'doc_2', content: 'Scan 0001', createdAt: new Date('2024-06-01') }),
        ],
      });

      const result = await checkDocumentForDuplicates({
        documentId: 'doc_2',
        organizationId: 'org_1',
        duplicateDetectionRepository,
        config,
      });

      expect(result).to.eql({ duplicatesCount: 0, candidatesCount: 0 });
    });
  });

  describe('checkOrganizationForDuplicates', () => {
    test('all documents of the organization are checked, each pair is only reported once', async () => {
      const { config, duplicateDetectionRepository } = await setup({
        documents: [
          createDocument({ id: 'doc_1', content: invoice, createdAt: new Date('2024-04-05') }),
          createDocument({
            id: 'doc_2',
            content: nextMonthInvoice,
            createdAt: new Date('2024-05-05'),
          }),
          createDocument({
            id: 'doc_3',
            content: rescannedInvoice,
            createdAt: new Date('2024-06-01'),
          }),
        ],
      });

      const result = await checkOrganizationForDuplicates({
        organizationId: 'org_1',
        duplicateDetectionRepository,
        config,
      });

      expect(result.checkedCount).to.eql(3);

      const { findingsCount } = await duplicateDetectionRepository.getOrganizationOpenFindingsCount(
        { organizationId: 'org_1' },
      );

      expect(findingsCount).to.eql(1);
    });
  });

  describe('ensureUserCanCheckOrganizationDuplicates', () => {
    test('only owners and admins of the organization can check all its documents', async () => {
      const { db } = await createInMemoryDatabase({
        users: [
          { id: 'usr_1', email: 'owner@example.com' },
          { id: 'usr_2', email: 'admin@example.com' },
          { id: 'usr_3', email: 'member@example.com' },
          { id: 'usr_4', email: 'outsider@example.com' },
        ],
        organizations: [{ id: 'org_1', name: 'Organization 1' }],
        organizationMembers: [
          { userId: 'usr_1', organizationId: 'org_1', role: 'owner' },
          { userId: 'usr_2', organizationId: 'org_1', role: 'admin' },
          { userId: 'usr_3', organizationId: 'org_1', role: 'member' },
        ],
      });

      const organizationsRepository = createOrganizationsRepository({ db });
      const check = async (userId: string) =>
        ensureUserCanCheckOrganizationDuplicates({
          userId,
          organizationId: 'org_1',
          organizationsRepository,
        });

      await expect(check('usr_1')).resolves.toBeUndefined();
      await expect(check('usr_2')).resolves.toBeUndefined();
      await expect(check('usr_3')).rejects.toThrow(createForbiddenError());
      await expect(check('usr_4')).rejects.toThrow(createForbiddenError());
    });
  });
});
