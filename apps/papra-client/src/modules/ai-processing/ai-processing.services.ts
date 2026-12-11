import type { AsDto } from '../shared/http/http-client.types';
import type {
  AiProcessingApplyRequest,
  AiProcessingDocument,
  AiProcessingDocumentFilter,
  AiProcessingModels,
  AiProcessingSettings,
  AiProcessingSettingsUpdate,
  DocumentAiProcessing,
} from './ai-processing.types';
import { apiClient } from '../shared/http/api-client';
import { coerceDates } from '../shared/http/http-client.models';

function toDate(value: unknown) {
  return typeof value === 'string' || value instanceof Date ? new Date(value) : null;
}

function coerceAiProcessing(
  aiProcessing: AsDto<DocumentAiProcessing> | null | undefined,
): DocumentAiProcessing | null {
  if (!aiProcessing) {
    return null;
  }

  return {
    ...aiProcessing,
    requestedAt: toDate(aiProcessing.requestedAt),
    finishedAt: toDate(aiProcessing.finishedAt),
    reviewedAt: toDate(aiProcessing.reviewedAt),
  };
}

export async function fetchAiProcessingSettings({ organizationId }: { organizationId: string }) {
  return apiClient<{ settings: AiProcessingSettings; defaultPrompt: string }>({
    path: `/api/organizations/${organizationId}/ai-processing/settings`,
    method: 'GET',
  });
}

export async function updateAiProcessingSettings({
  organizationId,
  settings,
}: {
  organizationId: string;
  settings: AiProcessingSettingsUpdate;
}) {
  return apiClient<{ settings: AiProcessingSettings; defaultPrompt: string }>({
    path: `/api/organizations/${organizationId}/ai-processing/settings`,
    method: 'PUT',
    body: settings,
  });
}

export async function fetchAiProcessingModels({ organizationId }: { organizationId: string }) {
  return apiClient<AiProcessingModels>({
    path: `/api/organizations/${organizationId}/ai-processing/models`,
    method: 'GET',
  });
}

export async function fetchAiProcessingDocuments({
  organizationId,
  filter,
  pageIndex,
  pageSize,
}: {
  organizationId: string;
  filter: AiProcessingDocumentFilter;
  pageIndex: number;
  pageSize: number;
}) {
  const { documents, documentsCount } = await apiClient<{
    documents: AsDto<AiProcessingDocument>[];
    documentsCount: number;
  }>({
    path: `/api/organizations/${organizationId}/ai-processing/documents`,
    method: 'GET',
    query: { filter, pageIndex, pageSize },
  });

  return {
    documents: documents.map(({ aiProcessing, ...document }) => ({
      ...coerceDates(document),
      aiProcessing: coerceAiProcessing(aiProcessing),
    })),
    documentsCount,
  };
}

export async function requestAiProcessingSuggestions({
  organizationId,
  documentIds,
  modelId,
  reasoningEffort,
}: {
  organizationId: string;
  documentIds: string[];
  modelId?: string | null;
  reasoningEffort?: string | null;
}) {
  return apiClient<{
    queuedDocumentIds: string[];
    modelId: string;
    reasoningEffort: string | null;
  }>({
    path: `/api/organizations/${organizationId}/ai-processing/suggestions`,
    method: 'POST',
    body: { documentIds, modelId, reasoningEffort },
  });
}

export async function cancelAiProcessingSuggestions({
  organizationId,
  documentIds,
}: {
  organizationId: string;
  documentIds?: string[];
}) {
  return apiClient<{ cancelledDocumentIds: string[] }>({
    path: `/api/organizations/${organizationId}/ai-processing/suggestions/cancel`,
    method: 'POST',
    body: { documentIds },
  });
}

export async function fetchDocumentAiProcessing({
  organizationId,
  documentId,
}: {
  organizationId: string;
  documentId: string;
}) {
  const { aiProcessing } = await apiClient<{ aiProcessing: AsDto<DocumentAiProcessing> | null }>({
    path: `/api/organizations/${organizationId}/documents/${documentId}/ai-processing`,
    method: 'GET',
  });

  return { aiProcessing: coerceAiProcessing(aiProcessing) };
}

export async function applyAiProcessingSuggestion({
  organizationId,
  documentId,
  changes,
}: {
  organizationId: string;
  documentId: string;
  changes: AiProcessingApplyRequest;
}) {
  return apiClient<{ notes: { isTruncated: boolean; isSkipped: boolean } }>({
    path: `/api/organizations/${organizationId}/documents/${documentId}/ai-processing/apply`,
    method: 'POST',
    body: changes,
  });
}

export async function dismissAiProcessingSuggestion({
  organizationId,
  documentId,
}: {
  organizationId: string;
  documentId: string;
}) {
  await apiClient({
    path: `/api/organizations/${organizationId}/documents/${documentId}/ai-processing/dismiss`,
    method: 'POST',
  });
}

export async function importAiProcessingReviewedTag({
  organizationId,
  tagId,
}: {
  organizationId: string;
  tagId: string;
}) {
  return apiClient<{ reviewedCount: number }>({
    path: `/api/organizations/${organizationId}/ai-processing/import-reviewed-tag`,
    method: 'POST',
    body: { tagId },
  });
}
