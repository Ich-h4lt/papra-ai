import type { Document } from '../documents/documents.types';
import type {
  AI_PROCESSING_DOCUMENT_FILTERS,
  AI_PROCESSING_FIELDS,
} from './ai-processing.constants';

export type AiProcessingField = (typeof AI_PROCESSING_FIELDS)[number];
export type AiProcessingDocumentFilter = (typeof AI_PROCESSING_DOCUMENT_FILTERS)[number];

export type AiProcessingStatus =
  | 'queued'
  | 'running'
  | 'ready'
  | 'failed'
  | 'cancelled'
  | 'applied'
  | 'dismissed';

export type AiProcessingSettings = {
  prompt: string;
  isDefaultPrompt: boolean;
  nameTemplate: string | null;
  typeTagPrefix: string | null;
  whoTagPrefixes: string[];
  senderTagPrefixes: string[];
  ignoredTagPrefixes: string[];
  summaryToNotes: boolean;
  requiredFields: AiProcessingField[];
  canCreateNewTags: boolean;
};

export type AiProcessingSettingsUpdate = Partial<
  Omit<AiProcessingSettings, 'isDefaultPrompt' | 'prompt'> & { prompt: string | null }
>;

export type AiProcessingNewTag = {
  name: string;
  description: string;
  color: string;
};

export type AiProcessingSuggestion = {
  date: string | null;
  dateIsMonthOnly: boolean;
  sender: string;
  // Missing in suggestions created before sender tags existed
  senderTagId?: string | null;
  type: string;
  typeTagId: string | null;
  subject: string;
  summary: string;
  whoTagId: string | null;
  tagIds: string[];
  newTags: AiProcessingNewTag[];
  name: string | null;
};

export type DocumentAiProcessing = {
  status: AiProcessingStatus;
  suggestion: AiProcessingSuggestion | null;
  error: string | null;
  modelId: string | null;
  reasoningEffort: string | null;
  durationMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  requestedAt: Date | null;
  finishedAt: Date | null;
  reviewedAt: Date | null;
};

export type AiProcessingDocument = Omit<Document, 'content'> & {
  aiProcessing: DocumentAiProcessing | null;
};

export type AiProcessingModels = {
  models: { id: string; isDefault: boolean }[];
  defaultModelId: string | null;
  reasoningEffortLevels: string[];
  defaultReasoningEffort: string | null;
};

export type AiProcessingTagLike = {
  id: string;
  name: string;
  color: string;
  description?: string | null;
};

export type AiProcessingApplyRequest = {
  name?: string;
  documentDate?: string | null;
  addTagIds: string[];
  removeTagIds: string[];
  newTags: AiProcessingNewTag[];
  summary?: string;
};
