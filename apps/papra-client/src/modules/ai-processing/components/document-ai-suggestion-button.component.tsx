import type { Component } from 'solid-js';
import type { AiProcessingReview } from '../ai-processing.models';
import type { Document } from '@/modules/documents/documents.types';
import { safely } from '@corentinth/chisels';
import { useQuery } from '@tanstack/solid-query';
import { createEffect, createSignal, Show } from 'solid-js';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { useI18nApiErrors } from '@/modules/shared/http/composables/i18n-api-errors';
import { fetchTags } from '@/modules/tags/tags.services';
import { Button } from '@/modules/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/modules/ui/components/dialog';
import { createToast } from '@/modules/ui/components/sonner';
import { AI_PROCESSING_POLL_INTERVAL_MS } from '../ai-processing.constants';
import {
  getAiProcessingQueryKey,
  useAiProcessingReviewActions,
} from '../ai-processing.composables';
import {
  buildApplyRequest,
  createReview,
  getMissingReviewFields,
  isPendingStatus,
} from '../ai-processing.models';
import {
  cancelAiProcessingSuggestions,
  fetchAiProcessingModels,
  fetchAiProcessingSettings,
  fetchDocumentAiProcessing,
  requestAiProcessingSuggestions,
} from '../ai-processing.services';
import {
  AiProcessingModelPicker,
  useAiProcessingModelChoice,
} from './ai-processing-model-picker.component';
import {
  AiProcessingReviewActions,
  AiProcessingReviewForm,
} from './ai-processing-review.component';
import { AiProcessingStatusBadge } from './ai-processing-status-badge.component';

export const DocumentAiSuggestionButton: Component<{
  document: Document;
  organizationId: string;
}> = (props) => {
  const { t } = useI18n();
  const { getErrorMessage } = useI18nApiErrors();
  const [getIsOpen, setIsOpen] = createSignal(false);
  const [getIsRequesting, setIsRequesting] = createSignal(false);
  const [getReview, setReview] = createSignal<{ key: string; review: AiProcessingReview } | null>(
    null,
  );
  const actions = useAiProcessingReviewActions({ getOrganizationId: () => props.organizationId });

  const baseKey = () => getAiProcessingQueryKey({ organizationId: props.organizationId });

  const processingQuery = useQuery(() => ({
    queryKey: [...baseKey(), 'documents', props.document.id],
    queryFn: async () =>
      fetchDocumentAiProcessing({
        organizationId: props.organizationId,
        documentId: props.document.id,
      }),
    enabled: getIsOpen(),
    refetchInterval: (query) =>
      isPendingStatus(query.state.data?.aiProcessing?.status)
        ? AI_PROCESSING_POLL_INTERVAL_MS
        : false,
  }));

  const settingsQuery = useQuery(() => ({
    queryKey: [...baseKey(), 'settings'],
    queryFn: async () => fetchAiProcessingSettings({ organizationId: props.organizationId }),
    enabled: getIsOpen(),
  }));

  const tagsQuery = useQuery(() => ({
    queryKey: ['organizations', props.organizationId, 'tags'],
    queryFn: async () => fetchTags({ organizationId: props.organizationId }),
    enabled: getIsOpen(),
  }));

  const modelsQuery = useQuery(() => ({
    queryKey: [...baseKey(), 'models'],
    queryFn: async () => fetchAiProcessingModels({ organizationId: props.organizationId }),
    enabled: getIsOpen(),
    staleTime: 5 * 60 * 1000,
  }));

  const modelChoice = useAiProcessingModelChoice({ getModels: () => modelsQuery.data });

  const getProcessing = () => processingQuery.data?.aiProcessing ?? null;
  const getTags = () => tagsQuery.data?.tags ?? [];

  createEffect(() => {
    const processing = getProcessing();
    const settings = settingsQuery.data?.settings;

    if (processing?.status !== 'ready' || !processing.suggestion || !settings || !tagsQuery.data) {
      setReview(null);
      return;
    }

    const key = `${processing.finishedAt?.getTime() ?? 0}`;

    if (getReview()?.key !== key) {
      setReview({
        key,
        review: createReview({
          suggestion: processing.suggestion,
          document: props.document,
          settings,
          tags: getTags(),
        }),
      });
    }
  });

  const request = async () => {
    setIsRequesting(true);
    const [, error] = await safely(
      requestAiProcessingSuggestions({
        organizationId: props.organizationId,
        documentIds: [props.document.id],
        modelId: modelChoice.getModelId(),
        reasoningEffort: modelChoice.getReasoningEffort(),
      }),
    );
    setIsRequesting(false);

    if (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
      return;
    }

    await processingQuery.refetch();
  };

  const cancel = async () => {
    await safely(
      cancelAiProcessingSuggestions({
        organizationId: props.organizationId,
        documentIds: [props.document.id],
      }),
    );
    await processingQuery.refetch();
  };

  const getMissingFields = () => {
    const settings = settingsQuery.data?.settings;
    const entry = getReview();

    return settings && entry
      ? getMissingReviewFields({ review: entry.review, settings, tags: getTags() })
      : [];
  };

  const apply = async () => {
    const settings = settingsQuery.data?.settings;
    const entry = getReview();

    if (!settings || !entry) {
      return;
    }

    const { isApplied } = await actions.apply({
      documentId: props.document.id,
      changes: buildApplyRequest({
        review: entry.review,
        document: props.document,
        settings,
        tags: getTags(),
      }),
    });

    if (isApplied) {
      setIsOpen(false);
    }
  };

  const dismiss = async () => {
    await actions.dismiss({ documentId: props.document.id });
    setIsOpen(false);
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setIsOpen(true)}>
        <div class="i-tabler-sparkles size-4 mr-2" />
        {t('ai-processing.document.button')}
      </Button>

      <Dialog open={getIsOpen()} onOpenChange={setIsOpen}>
        <DialogContent class="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('ai-processing.document.title')}</DialogTitle>
            <DialogDescription class="break-all">{props.document.name}</DialogDescription>
          </DialogHeader>

          <Show
            when={processingQuery.data && settingsQuery.data && tagsQuery.data}
            fallback={
              <p class="text-sm text-muted-foreground">{t('ai-processing.batch.loading')}</p>
            }
          >
            <div class="flex flex-col gap-4">
              <div class="flex items-center gap-2">
                <AiProcessingStatusBadge status={getProcessing()?.status} />
                <Show when={getProcessing()?.status === 'failed'}>
                  <span class="text-sm text-destructive">{getProcessing()?.error}</span>
                </Show>
              </div>

              <Show when={getReview() && getProcessing()?.suggestion}>
                <AiProcessingReviewForm
                  idPrefix="aip-document"
                  review={getReview()!.review}
                  onChange={(review) =>
                    setReview((entry) => (entry ? { ...entry, review } : entry))
                  }
                  document={props.document}
                  suggestion={getProcessing()!.suggestion!}
                  settings={settingsQuery.data!.settings}
                  tags={getTags()}
                />
                <AiProcessingReviewActions
                  missingFields={getMissingFields()}
                  isApplying={actions.getIsBusy(props.document.id)}
                  isDismissing={false}
                  onApply={apply}
                  onDismiss={dismiss}
                />
              </Show>

              <Show
                when={isPendingStatus(getProcessing()?.status)}
                fallback={
                  <div class="flex flex-wrap items-end gap-3 border-t pt-4">
                    <AiProcessingModelPicker
                      choice={modelChoice}
                      models={modelsQuery.data}
                      isLoading={modelsQuery.isLoading}
                    />
                    <Button
                      onClick={request}
                      isLoading={getIsRequesting()}
                      disabled={!modelChoice.getModelId()}
                    >
                      <div class="i-tabler-sparkles size-4 mr-1" />
                      {getProcessing()?.suggestion
                        ? t('ai-processing.batch.request-again')
                        : t('ai-processing.batch.request-one')}
                    </Button>
                  </div>
                }
              >
                <div class="flex items-center gap-3">
                  <p class="text-sm text-muted-foreground">{t('ai-processing.document.pending')}</p>
                  <Button size="sm" variant="outline" onClick={cancel}>
                    {t('ai-processing.batch.cancel-one')}
                  </Button>
                </div>
              </Show>
            </div>
          </Show>
        </DialogContent>
      </Dialog>
    </>
  );
};
