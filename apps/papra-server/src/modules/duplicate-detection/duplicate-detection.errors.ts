import { createErrorFactory } from '../shared/errors/errors';

export const createDuplicateDetectionDisabledError = createErrorFactory({
  message: 'Duplicate detection is not enabled on this instance',
  code: 'duplicate_detection.disabled',
  statusCode: 404,
});

export const createDuplicateFindingNotFoundError = createErrorFactory({
  message: 'Duplicate finding not found',
  code: 'duplicate_detection.finding_not_found',
  statusCode: 404,
});
