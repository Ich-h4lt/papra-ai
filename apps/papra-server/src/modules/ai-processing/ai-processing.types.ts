import type { AiProcessingField } from './ai-processing.constants';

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

export type AiProcessingTag = {
  id: string;
  name: string;
  color: string;
  description?: string | null;
};

export type AiProcessingModel = {
  id: string;
  isDefault: boolean;
};
