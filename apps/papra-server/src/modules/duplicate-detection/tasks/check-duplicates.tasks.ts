import type { Database } from '../../app/database/database.types';
import type { Config } from '../../config/config.types';
import type { TaskServices } from '../../tasks/tasks.services';
import { createLogger } from '../../shared/logger/logger';
import {
  CHECK_DOCUMENT_DUPLICATES_TASK_NAME,
  CHECK_ORGANIZATION_DUPLICATES_TASK_NAME,
} from '../duplicate-detection.constants';
import { createDuplicateDetectionRepository } from '../duplicate-detection.repository';
import {
  checkDocumentForDuplicates,
  checkOrganizationForDuplicates,
} from '../duplicate-detection.usecases';

const logger = createLogger({ namespace: 'tasks:duplicate-detection' });

export async function registerCheckDuplicatesTasks({
  taskServices,
  db,
  config,
}: {
  taskServices: TaskServices;
  db: Database;
  config: Config;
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
      const startedAt = Date.now();

      const result = await checkOrganizationForDuplicates({
        organizationId,
        duplicateDetectionRepository: createDuplicateDetectionRepository({ db }),
        config,
        logger,
      });

      logger.info(
        { organizationId, ...result, durationMs: Date.now() - startedAt },
        'Duplicate check of the organization completed',
      );

      return result;
    },
  });
}
