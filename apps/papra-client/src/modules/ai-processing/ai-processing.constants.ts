export const AI_PROCESSING_FIELDS = ['date', 'type', 'sender', 'subject', 'who', 'name'] as const;

export const AI_PROCESSING_DOCUMENT_FILTERS = [
  'open',
  'reviewed-without-notes',
  'reviewed',
] as const;

export const AI_PROCESSING_PAGE_SIZES = [25, 50, 100] as const;

export const AI_PROCESSING_MAX_PROMPT_LENGTH = 20_000;
export const AI_PROCESSING_MAX_NAME_TEMPLATE_LENGTH = 200;
export const AI_PROCESSING_MAX_PREFIXES = 10;
export const AI_PROCESSING_MAX_SUBJECT_LENGTH = 40;
export const AI_PROCESSING_MAX_SUGGESTIONS_PER_REQUEST = 100;
export const DOCUMENT_NOTES_MAX_LENGTH = 2048;
export const DOCUMENT_NAME_MAX_LENGTH = 255;
export const DEFAULT_NEW_TAG_COLOR = '#CCCCCC';

export const AI_PROCESSING_NAME_TEMPLATE_PLACEHOLDERS = [
  'date',
  'sender',
  'type',
  'subject',
  'who',
] as const;

export const AI_PROCESSING_POLL_INTERVAL_MS = 3_000;
export const AI_PROCESSING_OVERVIEW_TOP = 5;

export const AI_PROCESSING_STORAGE_KEYS = {
  modelId: 'papra:ai-processing:model-id',
  reasoningEffort: 'papra:ai-processing:reasoning-effort',
  filter: 'papra:ai-processing:filter',
  pageSize: 'papra:ai-processing:page-size',
  isOverviewOpen: 'papra:ai-processing:overview-open',
} as const;
