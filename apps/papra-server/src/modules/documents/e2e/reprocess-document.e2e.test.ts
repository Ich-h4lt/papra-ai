import type { TaskServices } from '../../tasks/tasks.services';
import { describe, expect, test } from 'vitest';
import { createInMemoryDatabase } from '../../app/database/database.test-utils';
import { createServer } from '../../app/server';
import { createTestServerDependencies } from '../../app/server.test-utils';
import { overrideConfig } from '../../config/config.test-utils';
import { ORGANIZATION_ROLES } from '../../organizations/organizations.constants';
import { createInMemoryTaskServices } from '../../tasks/tasks.test-utils';

const USER_ID = 'usr_111111111111111111111111';
const ORGANIZATION_ID = 'org_222222222222222222222222';
const DOC_1 = 'doc_111111111111111111111111';

async function setup() {
  const { db } = await createInMemoryDatabase({
    users: [{ id: USER_ID, email: 'user@example.com' }],
    organizations: [{ id: ORGANIZATION_ID, name: 'Org 1' }],
    organizationMembers: [
      { organizationId: ORGANIZATION_ID, userId: USER_ID, role: ORGANIZATION_ROLES.OWNER },
    ],
    documents: [
      {
        id: DOC_1,
        organizationId: ORGANIZATION_ID,
        name: 'scan.pdf',
        originalName: 'scan.pdf',
        mimeType: 'application/pdf',
        originalStorageKey: `documents/${DOC_1}`,
        originalSha256Hash: 'hash-1',
      },
    ],
  });

  const scheduledJobs: { taskName: string; data: unknown }[] = [];
  const inMemoryTaskServices = createInMemoryTaskServices();
  const taskServices: TaskServices = {
    ...inMemoryTaskServices,
    scheduleJob: async (args) => {
      scheduledJobs.push({ taskName: args.taskName, data: args.data });
      return inMemoryTaskServices.scheduleJob(args);
    },
  };

  const { app } = createServer(
    createTestServerDependencies({
      db,
      taskServices,
      config: overrideConfig({ env: 'test', documents: { ocrLanguages: ['eng'] } }),
    }),
  );

  const reprocess = async (query = '') =>
    app.request(
      `/api/organizations/${ORGANIZATION_ID}/documents/${DOC_1}/reprocess${query}`,
      { method: 'POST' },
      { loggedInUserId: USER_ID },
    );

  return { reprocess, scheduledJobs };
}

describe('documents e2e', () => {
  describe('reprocess document', () => {
    test('without forceOcr, the extraction job is scheduled as before', async () => {
      const { reprocess, scheduledJobs } = await setup();

      const response = await reprocess();

      expect(response.status).to.eql(202);
      expect(scheduledJobs).to.eql([
        {
          taskName: 'extract-document-file-content',
          data: { documentId: DOC_1, organizationId: ORGANIZATION_ID, ocrLanguages: ['eng'] },
        },
      ]);
    });

    test('with forceOcr=true, the extraction job reads every page with OCR', async () => {
      const { reprocess, scheduledJobs } = await setup();

      const response = await reprocess('?forceOcr=true');

      expect(response.status).to.eql(202);
      expect(scheduledJobs).to.eql([
        {
          taskName: 'extract-document-file-content',
          data: {
            documentId: DOC_1,
            organizationId: ORGANIZATION_ID,
            ocrLanguages: ['eng'],
            forceOcr: true,
          },
        },
      ]);
    });

    test('an invalid forceOcr value is rejected', async () => {
      const { reprocess, scheduledJobs } = await setup();

      const response = await reprocess('?forceOcr=yes');

      expect(response.status).to.eql(400);
      expect(scheduledJobs).to.eql([]);
    });
  });
});
