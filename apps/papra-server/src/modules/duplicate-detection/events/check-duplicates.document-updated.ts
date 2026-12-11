import type { EventServices } from '../../app/events/events.services';
import type { Config } from '../../config/config.types';
import type { TaskServices } from '../../tasks/tasks.services';
import { isNil } from '../../shared/utils';
import { scheduleDocumentDuplicatesCheck } from '../duplicate-detection.usecases';

// Registered from start.ts, where the task services are available (they are not part of the generic event handlers dependencies)
export function registerCheckDuplicatesOnDocumentContentChangedHandlers({
  eventServices,
  taskServices,
  config,
}: {
  eventServices: EventServices;
  taskServices: TaskServices;
  config: Config;
}) {
  if (!config.duplicateDetection.isEnabled) {
    return;
  }

  // Most documents get their content later, once the text extraction task has run
  eventServices.onEvent({
    eventName: 'document.updated',
    handlerName: 'check-duplicates-on-document-content-changed',
    async handler({ document, changes }) {
      if (isNil(changes.content)) {
        return;
      }

      await scheduleDocumentDuplicatesCheck({
        documentId: document.id,
        organizationId: document.organizationId,
        taskServices,
      });
    },
  });

  // Documents can already have content when created (e.g. a restored document re-uploaded)
  eventServices.onEvent({
    eventName: 'document.created',
    handlerName: 'check-duplicates-on-document-created-with-content',
    async handler({ document }) {
      if (document.content.trim().length === 0) {
        return;
      }

      await scheduleDocumentDuplicatesCheck({
        documentId: document.id,
        organizationId: document.organizationId,
        taskServices,
      });
    },
  });
}
