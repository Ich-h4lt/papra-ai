import type { AiProcessingApplyRequest } from './ai-processing.types';
import { safely } from '@corentinth/chisels';
import { useQueryClient } from '@tanstack/solid-query';
import { createSignal } from 'solid-js';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { useI18nApiErrors } from '@/modules/shared/http/composables/i18n-api-errors';
import { createToast } from '@/modules/ui/components/sonner';
import {
  applyAiProcessingSuggestion,
  dismissAiProcessingSuggestion,
} from './ai-processing.services';

export function getAiProcessingQueryKey({ organizationId }: { organizationId: string }) {
  return ['organizations', organizationId, 'ai-processing'];
}

export function useAiProcessingReviewActions({
  getOrganizationId,
}: {
  getOrganizationId: () => string;
}) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const { getErrorMessage } = useI18nApiErrors();
  const [getBusyDocumentIds, setBusyDocumentIds] = createSignal<string[]>([]);

  const setBusy = (documentId: string, isBusy: boolean) =>
    setBusyDocumentIds((ids) =>
      isBusy ? [...ids, documentId] : ids.filter((id) => id !== documentId),
    );

  const invalidate = async () =>
    queryClient.invalidateQueries({ queryKey: ['organizations', getOrganizationId()] });

  const apply = async ({
    documentId,
    changes,
    isSilent = false,
  }: {
    documentId: string;
    changes: AiProcessingApplyRequest;
    isSilent?: boolean;
  }) => {
    setBusy(documentId, true);
    const [result, error] = await safely(
      applyAiProcessingSuggestion({ organizationId: getOrganizationId(), documentId, changes }),
    );
    setBusy(documentId, false);

    if (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
      return { isApplied: false };
    }

    if (result.notes.isSkipped) {
      createToast({ type: 'warning', message: t('ai-processing.review.notes-skipped') });
    } else if (result.notes.isTruncated) {
      createToast({ type: 'warning', message: t('ai-processing.review.notes-truncated') });
    }

    if (!isSilent) {
      createToast({ type: 'success', message: t('ai-processing.review.applied') });
      await invalidate();
    }

    return { isApplied: true };
  };

  const dismiss = async ({ documentId }: { documentId: string }) => {
    setBusy(documentId, true);
    const [, error] = await safely(
      dismissAiProcessingSuggestion({ organizationId: getOrganizationId(), documentId }),
    );
    setBusy(documentId, false);

    if (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
      return;
    }

    await invalidate();
  };

  return {
    apply,
    dismiss,
    invalidate,
    getIsBusy: (documentId: string) => getBusyDocumentIds().includes(documentId),
  };
}
