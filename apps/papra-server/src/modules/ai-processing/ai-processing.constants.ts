export const AI_PROCESSING_SETTINGS_ID_PREFIX = 'aip_set';
export const DOCUMENT_AI_PROCESSING_ID_PREFIX = 'aip_doc';

export const AI_PROCESSING_STATUSES = {
  QUEUED: 'queued',
  RUNNING: 'running',
  READY: 'ready',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  APPLIED: 'applied',
  DISMISSED: 'dismissed',
} as const;

export type AiProcessingStatus =
  (typeof AI_PROCESSING_STATUSES)[keyof typeof AI_PROCESSING_STATUSES];

export const AI_PROCESSING_FIELDS = {
  DATE: 'date',
  TYPE: 'type',
  SENDER: 'sender',
  SUBJECT: 'subject',
  WHO: 'who',
  NAME: 'name',
} as const;

export type AiProcessingField = (typeof AI_PROCESSING_FIELDS)[keyof typeof AI_PROCESSING_FIELDS];

export const AI_PROCESSING_FIELDS_LIST = Object.values(AI_PROCESSING_FIELDS);

export const AI_PROCESSING_DOCUMENT_FILTERS = {
  OPEN: 'open',
  REVIEWED: 'reviewed',
  REVIEWED_WITHOUT_NOTES: 'reviewed-without-notes',
} as const;

export const AI_PROCESSING_DOCUMENT_FILTERS_LIST = Object.values(AI_PROCESSING_DOCUMENT_FILTERS);

export const AI_PROCESSING_MAX_PROMPT_LENGTH = 20_000;
export const AI_PROCESSING_MAX_NAME_TEMPLATE_LENGTH = 200;
export const AI_PROCESSING_MAX_PREFIX_LENGTH = 32;
export const AI_PROCESSING_MAX_PREFIXES = 20;
export const AI_PROCESSING_MAX_SUGGESTIONS_PER_REQUEST = 100;
export const AI_PROCESSING_MAX_NEW_TAGS = 3;
// Senders besides the main sender, added as tags only (papra-ai)
export const AI_PROCESSING_MAX_ADDITIONAL_SENDERS = 3;
export const AI_PROCESSING_MAX_SENDER_LENGTH = 60;
export const AI_PROCESSING_MAX_TYPE_LENGTH = 40;
export const AI_PROCESSING_MAX_SUBJECT_LENGTH = 40;
export const AI_PROCESSING_MAX_SUMMARY_LENGTH = 600;
export const AI_PROCESSING_MAX_ERROR_LENGTH = 300;

// Papra limits document notes to 2048 characters
export const DOCUMENT_NOTES_MAX_LENGTH = 2048;
export const NOTES_SUMMARY_SEPARATOR = '\n\n---\n';

export const DEFAULT_NEW_TAG_COLOR = '#CCCCCC';
