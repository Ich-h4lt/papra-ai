import { createPrefixedIdRegex } from '../shared/random/ids.constants.models';

export const DOCUMENT_DUPLICATE_FINDING_ID_PREFIX = 'dup';
export const DOCUMENT_DUPLICATE_FINDING_ID_REGEX = createPrefixedIdRegex({
  prefix: DOCUMENT_DUPLICATE_FINDING_ID_PREFIX,
});

export const CHECK_DOCUMENT_DUPLICATES_TASK_NAME = 'check-document-duplicates';
export const CHECK_ORGANIZATION_DUPLICATES_TASK_NAME = 'check-organization-duplicates';

export const DUPLICATE_FINDING_STATUSES = {
  OPEN: 'open',
  DISMISSED: 'dismissed',
} as const;

export type DuplicateFindingStatus =
  (typeof DUPLICATE_FINDING_STATUSES)[keyof typeof DUPLICATE_FINDING_STATUSES];

// Documents with less extracted text are too short to be compared reliably
export const DUPLICATE_DETECTION_MIN_CONTENT_LENGTH = 80;
export const DUPLICATE_DETECTION_MIN_SHINGLES = 5;

// Below this amount of numbers, only the text similarity is used, with a higher threshold
export const DUPLICATE_DETECTION_MIN_NUMBERS = 3;
export const DUPLICATE_DETECTION_TEXT_ONLY_MIN_THRESHOLD = 0.85;

// Pairs whose text lengths differ by more than this factor are never duplicates
export const DUPLICATE_DETECTION_MAX_LENGTH_RATIO = 2;

// Search terms used to find candidates in the full-text index
export const DUPLICATE_DETECTION_MAX_SEARCH_TERMS = 15;
export const DUPLICATE_DETECTION_MIN_SEARCH_NUMBER_DIGITS = 5;
export const DUPLICATE_DETECTION_MIN_SEARCH_WORD_LENGTH = 7;

// Progress of a check of all documents of an organization, kept in the kv store so it survives a restart
export const DUPLICATE_CHECK_RUN_STATUSES = {
  QUEUED: 'queued',
  RUNNING: 'running',
  DONE: 'done',
  FAILED: 'failed',
  // Computed when reading: a queued or running check without progress for too long was interrupted (e.g. by a restart)
  INTERRUPTED: 'interrupted',
} as const;

export type DuplicateCheckRunStatus =
  (typeof DUPLICATE_CHECK_RUN_STATUSES)[keyof typeof DUPLICATE_CHECK_RUN_STATUSES];

export const DUPLICATE_CHECK_RUN_STALE_AFTER_MS = 15 * 60 * 1000;

// The progress is written every this many documents, or when this much time passed since the last write
export const DUPLICATE_CHECK_RUN_PROGRESS_WRITE_EVERY_DOCUMENTS = 25;
export const DUPLICATE_CHECK_RUN_PROGRESS_WRITE_EVERY_MS = 2_000;
