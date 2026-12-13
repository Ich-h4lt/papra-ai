import type { TaskServices } from '../tasks/tasks.services';
import { describe, expect, test } from 'vitest';
import { createForbiddenError } from '../app/auth/auth.errors';
import { createInMemoryDatabase } from '../app/database/database.test-utils';
import { overrideConfig } from '../config/config.test-utils';
import { createDocumentSearchRepository } from '../documents/document-search/database-fts5/database-fts5.repository';
import { createInMemoryKvStoreDriver } from '../kv-store/drivers/in-memory/in-memory.kv-store-driver';
import { createKvStore } from '../kv-store/kv-store';
import { createOrganizationsRepository } from '../organizations/organizations.repository';
import { createTestClock } from '../shared/clock/clock.test-utils';
import { createDuplicateCheckAlreadyRunningError } from './duplicate-detection.errors';
import { scopeKvStoreForDuplicateCheckRuns } from './duplicate-detection.kv-store';
import { createDuplicateDetectionRepository } from './duplicate-detection.repository';
import {
  checkDocumentForDuplicates,
  checkOrganizationForDuplicates,
  ensureUserCanCheckOrganizationDuplicates,
  getOrganizationDuplicatesCheckRun,
  runOrganizationDuplicatesCheck,
  startOrganizationDuplicatesCheck,
} from './duplicate-detection.usecases';

function createDuplicateCheckRunsStore() {
  return scopeKvStoreForDuplicateCheckRuns({
    kvStore: createKvStore({ driver: createInMemoryKvStoreDriver() }),
  });
}

function createRecordingTaskServices() {
  const scheduledJobs: { taskName: string; data: unknown }[] = [];
  const taskServices = {
    scheduleJob: async (job: { taskName: string; data: unknown }) => {
      scheduledJobs.push(job);
      return { jobId: `job_${scheduledJobs.length}` };
    },
  } as unknown as TaskServices;

  return { taskServices, scheduledJobs };
}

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

  describe('startOrganizationDuplicatesCheck', () => {
    test('a check is queued and a second start is refused while it is queued or running', async () => {
      const duplicateCheckRunsStore = createDuplicateCheckRunsStore();
      const { taskServices, scheduledJobs } = createRecordingTaskServices();
      const { clock } = createTestClock({ now: '2026-12-12T10:00:00Z' });

      await startOrganizationDuplicatesCheck({
        organizationId: 'org_1',
        taskServices,
        duplicateCheckRunsStore,
        clock,
      });

      expect(scheduledJobs).to.eql([
        { taskName: 'check-organization-duplicates', data: { organizationId: 'org_1' } },
      ]);

      const { checkRun } = await getOrganizationDuplicatesCheckRun({
        organizationId: 'org_1',
        duplicateCheckRunsStore,
        clock,
      });

      expect(checkRun?.status).to.eql('queued');

      await expect(
        startOrganizationDuplicatesCheck({
          organizationId: 'org_1',
          taskServices,
          duplicateCheckRunsStore,
          clock,
        }),
      ).rejects.toThrow(createDuplicateCheckAlreadyRunningError());

      expect(scheduledJobs).to.have.length(1);
    });

    test('an interrupted check, e.g. after a restart of the server, can be started again', async () => {
      const duplicateCheckRunsStore = createDuplicateCheckRunsStore();
      const { taskServices, scheduledJobs } = createRecordingTaskServices();
      const { clock } = createTestClock({ now: '2026-12-12T10:00:00Z' });

      await startOrganizationDuplicatesCheck({
        organizationId: 'org_1',
        taskServices,
        duplicateCheckRunsStore,
        clock,
      });

      clock.advanceBy({ minutes: 16 });

      const { checkRun } = await getOrganizationDuplicatesCheckRun({
        organizationId: 'org_1',
        duplicateCheckRunsStore,
        clock,
      });

      expect(checkRun?.status).to.eql('interrupted');

      await startOrganizationDuplicatesCheck({
        organizationId: 'org_1',
        taskServices,
        duplicateCheckRunsStore,
        clock,
      });

      expect(scheduledJobs).to.have.length(2);
    });
  });

  describe('runOrganizationDuplicatesCheck', () => {
    test('the progress and the result of the check are kept for the Duplicates page', async () => {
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
      const duplicateCheckRunsStore = createDuplicateCheckRunsStore();
      const { clock } = createTestClock({ now: '2026-12-12T10:00:00Z' });

      const result = await runOrganizationDuplicatesCheck({
        organizationId: 'org_1',
        duplicateDetectionRepository,
        duplicateCheckRunsStore,
        config,
        clock,
      });

      // Each pair is found from both of its documents
      expect(result).to.eql({ checkedCount: 3, totalCount: 3, duplicatesCount: 2, durationMs: 0 });

      const { checkRun } = await getOrganizationDuplicatesCheckRun({
        organizationId: 'org_1',
        duplicateCheckRunsStore,
        clock,
      });

      expect(checkRun).to.eql({
        status: 'done',
        checkedCount: 3,
        totalCount: 3,
        startedAtMs: Date.parse('2026-12-12T10:00:00Z'),
        updatedAtMs: Date.parse('2026-12-12T10:00:00Z'),
        finishedAtMs: Date.parse('2026-12-12T10:00:00Z'),
      });
    });

    test('a check that fails is marked as failed, so it can be started again', async () => {
      const { config, duplicateDetectionRepository } = await setup({
        documents: [
          createDocument({ id: 'doc_1', content: invoice, createdAt: new Date('2024-04-05') }),
        ],
      });
      const duplicateCheckRunsStore = createDuplicateCheckRunsStore();
      const { clock } = createTestClock({ now: '2026-12-12T10:00:00Z' });

      const failingRepository = {
        ...duplicateDetectionRepository,
        getOrganizationUndeletedDocumentIdsIterator: () => {
          throw new Error('Database unavailable');
        },
      };

      await expect(
        runOrganizationDuplicatesCheck({
          organizationId: 'org_1',
          duplicateDetectionRepository: failingRepository,
          duplicateCheckRunsStore,
          config,
          clock,
        }),
      ).rejects.toThrow('Database unavailable');

      const { checkRun } = await getOrganizationDuplicatesCheckRun({
        organizationId: 'org_1',
        duplicateCheckRunsStore,
        clock,
      });

      expect(checkRun?.status).to.eql('failed');
    });
  });
});
