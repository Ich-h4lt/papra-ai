import type { Database } from '../../app/database/database.types';
import type { Config } from '../../config/config.types';
import type { KvStore } from '../../kv-store/kv-store.types';
import type { TaskServices } from '../../tasks/tasks.services';
import { createLogger } from '../../shared/logger/logger';
import {
  CHECK_DOCUMENT_DUPLICATES_TASK_NAME,
  CHECK_ORGANIZATION_DUPLICATES_TASK_NAME,
} from '../duplicate-detection.constants';
import { scopeKvStoreForDuplicateCheckRuns } from '../duplicate-detection.kv-store';
import { createDuplicateDetectionRepository } from '../duplicate-detection.repository';
import {
  checkDocumentForDuplicates,
  runOrganizationDuplicatesCheck,
} from '../duplicate-detection.usecases';

const logger = createLogger({ namespace: 'tasks:duplicate-detection' });

export async function registerCheckDuplicatesTasks({
  taskServices,
  db,
  config,
  kvStore,
}: {
  taskServices: TaskServices;
  db: Database;
  config: Config;
  kvStore: KvStore;
}) {
  taskServices.registerTask({
    taskName: CHECK_DOCUMENT_DUPLICATES_TASK_NAME,
    handler: async ({ data }) => {
      // TODO: remove type cast once taskServices has proper typing
      const { documentId, organizationId } = data as { documentId: string; organizationId: string };

      // The feature may have been disabled after the job was scheduled
      if (!config.duplicateDetection.isEnabled) {
        return { duplicatesCount: 0, candidatesCount: 0 };
      }

      return checkDocumentForDuplicates({
        documentId,
        organizationId,
        duplicateDetectionRepository: createDuplicateDetectionRepository({ db }),
        config,
        logger,
      });
    },
  });

  taskServices.registerTask({
    taskName: CHECK_ORGANIZATION_DUPLICATES_TASK_NAME,
    handler: async ({ data }) => {
      // TODO: remove type cast once taskServices has proper typing
      const { organizationId } = data as { organizationId: string };

      if (!config.duplicateDetection.isEnabled) {
        return { checkedCount: 0, duplicatesCount: 0 };
      }

      logger.info({ organizationId }, 'Checking all documents of the organization for duplicates');

      const result = await runOrganizationDuplicatesCheck({
        organizationId,
        duplicateDetectionRepository: createDuplicateDetectionRepository({ db }),
        duplicateCheckRunsStore: scopeKvStoreForDuplicateCheckRuns({ kvStore }),
        config,
        logger,
      });

      logger.info({ organizationId, ...result }, 'Duplicate check of the organization completed');

      return result;
    },
  });
}
