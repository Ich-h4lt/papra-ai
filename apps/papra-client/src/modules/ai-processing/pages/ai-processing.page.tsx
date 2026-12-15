import type { Component } from 'solid-js';
import type { AiProcessingOverviewRow, AiProcessingReview } from '../ai-processing.models';
import type {
  AiProcessingDocument,
  AiProcessingDocumentFilter,
  AiProcessingSettings,
} from '../ai-processing.types';
import type { Tag } from '@/modules/tags/tags.types';
import { safely } from '@corentinth/chisels';
import { A, useParams } from '@solidjs/router';
import { useQuery } from '@tanstack/solid-query';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  on,
  Show,
  Suspense,
  untrack,
} from 'solid-js';
import { createStore, produce } from 'solid-js/store';
import { useConfig } from '@/modules/config/config.provider';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { useCurrentUserRole } from '@/modules/organizations/organizations.composables';
import { useI18nApiErrors } from '@/modules/shared/http/composables/i18n-api-errors';
import { createPersistedSignal } from '@/modules/shared/signals/persistence/persistence.signals';
import { cn } from '@/modules/shared/style/cn';
import { fetchTags } from '@/modules/tags/tags.services';
import { Button } from '@/modules/ui/components/button';
import { Card, CardContent } from '@/modules/ui/components/card';
import { createToast } from '@/modules/ui/components/sonner';
import {
  AI_PROCESSING_DOCUMENT_FILTERS,
  AI_PROCESSING_PAGE_SIZES,
  AI_PROCESSING_POLL_INTERVAL_MS,
  AI_PROCESSING_STORAGE_KEYS,
} from '../ai-processing.constants';
import {
  getAiProcessingQueryKey,
  useAiProcessingReviewActions,
} from '../ai-processing.composables';
import {
  buildApplyRequest,
  computeOverview,
  createReview,
  getTopValues,
  getMissingReviewFields,
  isPendingStatus,
} from '../ai-processing.models';
import {
  cancelAiProcessingSuggestions,
  fetchAiProcessingDocuments,
  fetchAiProcessingModels,
  fetchAiProcessingSettings,
  requestAiProcessingSuggestions,
} from '../ai-processing.services';
import {
  AiProcessingReviewActions,
  AiProcessingReviewForm,
  aiProcessingInputClass,
} from '../components/ai-processing-review.component';
import {
  AiProcessingModelPicker,
  useAiProcessingModelChoice,
} from '../components/ai-processing-model-picker.component';
import { AiProcessingStatusBadge } from '../components/ai-processing-status-badge.component';

type ReviewEntry = { key: string; review: AiProcessingReview };

type OverviewLine = {
  label: string;
  value?: string;
  counts?: [string, number][];
  empty?: string;
  suffix?: string;
};

// "+ N more" expands the line to all values, "Show less" collapses it again
const OverviewValues: Component<{ counts: [string, number][]; empty: string; suffix: string }> = (
  props,
) => {
  const { t } = useI18n();
  const [getIsExpanded, setIsExpanded] = createSignal(false);
  const getValues = () => getTopValues({ counts: props.counts, isExpanded: getIsExpanded() });

  return (
    <Show when={props.counts.length > 0} fallback={`${props.empty}${props.suffix}`}>
      {getValues().text}
      <Show when={getValues().hiddenCount > 0 || getValues().canCollapse}>
        {' · '}
        <button
          type="button"
          class="text-primary hover:underline"
          aria-expanded={getIsExpanded()}
          onClick={() => setIsExpanded(!getIsExpanded())}
        >
          {getIsExpanded()
            ? t('ai-processing.overview.less')
            : t('ai-processing.overview.more', { count: getValues().hiddenCount })}
        </button>
      </Show>
      {props.suffix}
    </Show>
  );
};

const OverviewPanel: Component<{
  rows: AiProcessingOverviewRow[];
  settings: AiProcessingSettings;
  tags: Tag[];
}> = (props) => {
  const { t } = useI18n();
  const [getIsOpen, setIsOpen] = createPersistedSignal(false, {
    key: AI_PROCESSING_STORAGE_KEYS.isOverviewOpen,
  });
  const getOverview = createMemo(() =>
    computeOverview({ rows: props.rows, settings: props.settings, tags: props.tags }),
  );
  const top = (
    label: string,
    counts: [string, number][],
    empty = '–',
    suffix = '',
  ): OverviewLine => ({
    label,
    counts,
    empty,
    suffix,
  });

  const getLines = (): OverviewLine[] => {
    const overview = getOverview();
    const duration =
      overview.averageDurationMs === null
        ? ''
        : t('ai-processing.overview.average-duration', {
            seconds: (overview.averageDurationMs / 1000).toFixed(1),
          });

    return [
      {
        label: t('ai-processing.overview.state'),
        value: t('ai-processing.overview.state.value', {
          documents: overview.documentsCount,
          ready: overview.readyCount,
          failed: overview.failedCount,
          running: overview.runningCount,
          applied: overview.appliedCount,
        }),
      },
      {
        label: t('ai-processing.overview.missing-fields'),
        value: String(overview.missingFieldsCount),
      },
      {
        label: t('ai-processing.overview.date'),
        value: t('ai-processing.overview.date.value', overview.date),
      },
      top(t('ai-processing.fields.sender'), overview.senders),
      ...(props.settings.typeTagPrefix
        ? [top(t('ai-processing.fields.type'), overview.types)]
        : []),
      ...(props.settings.whoTagPrefixes.length
        ? [top(t('ai-processing.fields.who'), overview.who)]
        : []),
      top(t('ai-processing.overview.new-tags'), overview.newTags, t('ai-processing.overview.none')),
      top(t('ai-processing.overview.tags'), overview.tags),
      top(t('ai-processing.overview.model'), overview.models, '–', duration),
    ];
  };

  return (
    <details
      class="rounded-lg border p-3 text-sm"
      open={getIsOpen()}
      onToggle={(event) => setIsOpen(event.currentTarget.open)}
    >
      <summary class="cursor-pointer font-medium">
        {t('ai-processing.overview.title')}
        <span class="text-muted-foreground font-normal ml-2">
          {t('ai-processing.overview.short', {
            ready: getOverview().readyCount,
            failed: getOverview().failedCount,
            running: getOverview().runningCount,
          })}
        </span>
      </summary>
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 mt-3">
        {/* Index keeps the expanded state of a line while the overview refreshes */}
        <Index each={getLines()}>
          {(getLine) => (
            <>
              <dt class="text-muted-foreground">{getLine().label}</dt>
              <dd class="break-words">
                <Show when={getLine().counts} fallback={getLine().value}>
                  {(getCounts) => (
                    <OverviewValues
                      counts={getCounts()}
                      empty={getLine().empty ?? '–'}
                      suffix={getLine().suffix ?? ''}
                    />
                  )}
                </Show>
              </dd>
            </>
          )}
        </Index>
      </dl>
    </details>
  );
};

export const AiProcessingPage: Component = () => {
  const params = useParams();
  const { t, formatDate } = useI18n();
  const { config } = useConfig();
  const { getErrorMessage } = useI18nApiErrors();
  const { getIsAtLeastAdmin } = useCurrentUserRole();
  const actions = useAiProcessingReviewActions({ getOrganizationId: () => params.organizationId });

  const [getFilter, setFilter] = createPersistedSignal<AiProcessingDocumentFilter>('open', {
    key: AI_PROCESSING_STORAGE_KEYS.filter,
  });
  const [getPageSize, setPageSize] = createPersistedSignal<number>(25, {
    key: AI_PROCESSING_STORAGE_KEYS.pageSize,
  });
  const [getPageIndex, setPageIndex] = createSignal(0);
  const [getSelectedIds, setSelectedIds] = createSignal<string[]>([]);
  const [getIsRequesting, setIsRequesting] = createSignal(false);
  const [getIsApplyingBatch, setIsApplyingBatch] = createSignal(false);
  const [reviews, setReviews] = createStore<Record<string, ReviewEntry>>({});

  const getEffectiveFilter = () =>
    getFilter() === 'reviewed' && !getIsAtLeastAdmin() ? 'open' : getFilter();
  const getAvailableFilters = () =>
    AI_PROCESSING_DOCUMENT_FILTERS.filter((filter) => filter !== 'reviewed' || getIsAtLeastAdmin());

  createEffect(
    on(
      [getEffectiveFilter, getPageSize],
      () => {
        setPageIndex(0);
        setSelectedIds([]);
      },
      { defer: true },
    ),
  );

  const settingsQuery = useQuery(() => ({
    queryKey: [...getAiProcessingQueryKey({ organizationId: params.organizationId }), 'settings'],
    queryFn: async () => fetchAiProcessingSettings({ organizationId: params.organizationId }),
    enabled: config.aiProcessing.isEnabled,
  }));

  const tagsQuery = useQuery(() => ({
    queryKey: ['organizations', params.organizationId, 'tags'],
    queryFn: async () => fetchTags({ organizationId: params.organizationId }),
  }));

  const modelsQuery = useQuery(() => ({
    queryKey: [...getAiProcessingQueryKey({ organizationId: params.organizationId }), 'models'],
    queryFn: async () => fetchAiProcessingModels({ organizationId: params.organizationId }),
    enabled: config.aiProcessing.isEnabled,
    staleTime: 5 * 60 * 1000,
  }));

  const modelChoice = useAiProcessingModelChoice({ getModels: () => modelsQuery.data });

  const documentsQuery = useQuery(() => ({
    queryKey: [
      ...getAiProcessingQueryKey({ organizationId: params.organizationId }),
      'documents',
      getEffectiveFilter(),
      getPageIndex(),
      getPageSize(),
    ],
    queryFn: async () =>
      fetchAiProcessingDocuments({
        organizationId: params.organizationId,
        filter: getEffectiveFilter(),
        pageIndex: getPageIndex(),
        pageSize: getPageSize(),
      }),
    enabled: config.aiProcessing.isEnabled,
    refetchInterval: (query) =>
      query.state.data?.documents.some(({ aiProcessing }) => isPendingStatus(aiProcessing?.status))
        ? AI_PROCESSING_POLL_INTERVAL_MS
        : false,
  }));

  const getDocuments = () => documentsQuery.data?.documents ?? [];
  const getTags = () => tagsQuery.data?.tags ?? [];

  // A review is created once per suggestion; edits are kept while the page polls
  createEffect(() => {
    const settings = settingsQuery.data?.settings;

    if (!settings || !tagsQuery.data) {
      return;
    }

    const documents = getDocuments();
    const tags = getTags();

    untrack(() => {
      const keptIds = new Set<string>();

      for (const document of documents) {
        const { aiProcessing } = document;

        if (aiProcessing?.status !== 'ready' || !aiProcessing.suggestion) {
          continue;
        }

        const key = `${aiProcessing.finishedAt?.getTime() ?? 0}`;
        keptIds.add(document.id);

        if (reviews[document.id]?.key !== key) {
          setReviews(document.id, {
            key,
            review: createReview({ suggestion: aiProcessing.suggestion, document, settings, tags }),
          });
        }
      }

      for (const documentId of Object.keys(reviews)) {
        if (!keptIds.has(documentId)) {
          setReviews(
            produce((draft) => {
              delete draft[documentId];
            }),
          );
        }
      }
    });
  });

  const getMissingFields = (documentId: string) => {
    const settings = settingsQuery.data?.settings;
    const entry = reviews[documentId];

    return settings && entry
      ? getMissingReviewFields({ review: entry.review, settings, tags: getTags() })
      : [];
  };

  const getOverviewRows = (): AiProcessingOverviewRow[] =>
    getDocuments().map((document) => ({
      document,
      status: document.aiProcessing?.status ?? null,
      review: reviews[document.id]?.review ?? null,
      suggestion: document.aiProcessing?.suggestion ?? null,
      modelId: document.aiProcessing?.modelId ?? null,
      reasoningEffort: document.aiProcessing?.reasoningEffort ?? null,
      durationMs: document.aiProcessing?.durationMs ?? null,
    }));

  const getSelectedDocuments = () =>
    getDocuments().filter(({ id }) => getSelectedIds().includes(id));
  const getApplicableSelectedIds = () =>
    getSelectedDocuments()
      .filter(({ id }) => reviews[id] && getMissingFields(id).length === 0)
      .map(({ id }) => id);
  const getPendingSelectedIds = () =>
    getSelectedDocuments()
      .filter(({ aiProcessing }) => isPendingStatus(aiProcessing?.status))
      .map(({ id }) => id);
  const getIsAllSelected = () =>
    getDocuments().length > 0 && getDocuments().every(({ id }) => getSelectedIds().includes(id));

  const toggleSelected = (documentId: string, isSelected: boolean) =>
    setSelectedIds((ids) =>
      isSelected ? [...new Set([...ids, documentId])] : ids.filter((id) => id !== documentId),
    );

  const requestSuggestions = async (documentIds: string[]) => {
    if (documentIds.length === 0) {
      return;
    }

    setIsRequesting(true);
    const [result, error] = await safely(
      requestAiProcessingSuggestions({
        organizationId: params.organizationId,
        documentIds,
        modelId: modelChoice.getModelId(),
        reasoningEffort: modelChoice.getReasoningEffort(),
      }),
    );
    setIsRequesting(false);

    if (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
      return;
    }

    createToast({
      type: 'success',
      message: t('ai-processing.batch.requested', { count: result.queuedDocumentIds.length }),
    });
    await actions.invalidate();
  };

  const cancelSuggestions = async (documentIds: string[]) => {
    const [, error] = await safely(
      cancelAiProcessingSuggestions({ organizationId: params.organizationId, documentIds }),
    );

    if (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
    }

    await actions.invalidate();
  };

  const applyOne = async (document: AiProcessingDocument, isSilent = false) => {
    const settings = settingsQuery.data?.settings;
    const entry = reviews[document.id];

    if (!settings || !entry) {
      return { isApplied: false };
    }

    return actions.apply({
      documentId: document.id,
      changes: buildApplyRequest({ review: entry.review, document, settings, tags: getTags() }),
      isSilent,
    });
  };

  const applySelected = async () => {
    const ids = getApplicableSelectedIds();
    const skippedCount = getSelectedIds().filter((id) => reviews[id]).length - ids.length;
    let appliedCount = 0;

    setIsApplyingBatch(true);

    for (const document of getDocuments().filter(({ id }) => ids.includes(id))) {
      const { isApplied } = await applyOne(document, true);
      appliedCount += isApplied ? 1 : 0;
    }

    setIsApplyingBatch(false);
    setSelectedIds((selected) => selected.filter((id) => !ids.includes(id)));
    createToast({
      type: 'success',
      message: t('ai-processing.batch.applied', { count: appliedCount, skipped: skippedCount }),
    });
    await actions.invalidate();
  };

  const getPageCount = () =>
    Math.max(1, Math.ceil((documentsQuery.data?.documentsCount ?? 0) / getPageSize()));

  return (
    <div class="p-4 sm:p-6 mt-4 pb-32 max-w-5xl mx-auto w-full">
      <h1 class="text-2xl font-bold">{t('ai-processing.title')}</h1>
      <p class="text-muted-foreground mt-1">{t('ai-processing.description')}</p>

      <Show
        when={config.aiProcessing.isEnabled}
        fallback={<p class="mt-6 text-muted-foreground">{t('ai-processing.unavailable')}</p>}
      >
        <Suspense>
          <Show when={settingsQuery.data && tagsQuery.data}>
            <div class="mt-6 flex flex-col gap-4">
              <div class="flex flex-wrap items-end gap-3">
                <div class="flex flex-col gap-1">
                  <span class="text-sm font-medium">{t('ai-processing.batch.filter')}</span>
                  <div class="inline-flex rounded-md border p-0.5 gap-0.5" role="radiogroup">
                    <For each={getAvailableFilters()}>
                      {(filter) => (
                        <button
                          type="button"
                          role="radio"
                          aria-checked={getEffectiveFilter() === filter}
                          class={cn(
                            'px-3 h-8 rounded text-sm',
                            getEffectiveFilter() === filter
                              ? 'bg-primary text-primary-foreground'
                              : 'hover:bg-accent',
                          )}
                          onClick={() => setFilter(filter)}
                        >
                          {t(`ai-processing.filters.${filter}`)}
                        </button>
                      )}
                    </For>
                  </div>
                </div>

                <div class="flex flex-col gap-1">
                  <label class="text-sm font-medium" for="ai-processing-page-size">
                    {t('ai-processing.batch.page-size')}
                  </label>
                  <select
                    id="ai-processing-page-size"
                    class={cn(aiProcessingInputClass, 'w-24')}
                    value={String(getPageSize())}
                    onChange={(event) => setPageSize(Number(event.currentTarget.value))}
                  >
                    <For each={AI_PROCESSING_PAGE_SIZES}>
                      {(size) => <option value={String(size)}>{size}</option>}
                    </For>
                  </select>
                </div>

                <AiProcessingModelPicker
                  choice={modelChoice}
                  models={modelsQuery.data}
                  isLoading={modelsQuery.isLoading}
                />
              </div>

              <div class="flex flex-wrap items-center gap-2 sticky top-0 z-10 bg-background py-2 border-b">
                <label class="flex items-center gap-2 text-sm mr-2">
                  <input
                    type="checkbox"
                    class="size-4"
                    checked={getIsAllSelected()}
                    onChange={(event) =>
                      setSelectedIds(
                        event.currentTarget.checked ? getDocuments().map(({ id }) => id) : [],
                      )
                    }
                  />
                  {t('ai-processing.batch.selected', { count: getSelectedIds().length })}
                </label>
                <Button
                  size="sm"
                  onClick={async () => requestSuggestions(getSelectedIds())}
                  disabled={getSelectedIds().length === 0}
                  isLoading={getIsRequesting()}
                >
                  <div class="i-tabler-sparkles size-4 mr-1" />
                  {t('ai-processing.batch.request')}
                </Button>
                <Show when={getPendingSelectedIds().length > 0}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => cancelSuggestions(getPendingSelectedIds())}
                  >
                    <div class="i-tabler-player-stop size-4 mr-1" />
                    {t('ai-processing.batch.cancel', { count: getPendingSelectedIds().length })}
                  </Button>
                </Show>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={applySelected}
                  disabled={getApplicableSelectedIds().length === 0}
                  isLoading={getIsApplyingBatch()}
                >
                  <div class="i-tabler-checks size-4 mr-1" />
                  {t('ai-processing.batch.apply', { count: getApplicableSelectedIds().length })}
                </Button>
              </div>

              <OverviewPanel
                rows={getOverviewRows()}
                settings={settingsQuery.data!.settings}
                tags={getTags()}
              />

              <Show
                when={getDocuments().length > 0}
                fallback={
                  <p class="text-muted-foreground py-6 text-center">
                    {documentsQuery.isLoading
                      ? t('ai-processing.batch.loading')
                      : t('ai-processing.batch.empty')}
                  </p>
                }
              >
                <div class="flex flex-col gap-3">
                  <For each={getDocuments()}>
                    {(document) => (
                      <Card data-document-id={document.id}>
                        <CardContent class="pt-4 pb-4 px-4 sm:px-6 flex flex-col gap-3">
                          <div class="flex items-start gap-2 sm:items-center">
                            <input
                              type="checkbox"
                              class="size-4 shrink-0 mt-1 sm:mt-0"
                              aria-label={t('ai-processing.batch.select-document')}
                              checked={getSelectedIds().includes(document.id)}
                              onChange={(event) =>
                                toggleSelected(document.id, event.currentTarget.checked)
                              }
                            />
                            <div class="flex flex-col gap-1 min-w-0 flex-1 sm:flex-row sm:items-center sm:gap-2">
                              <A
                                href={`/organizations/${params.organizationId}/documents/${document.id}`}
                                class="font-medium hover:underline break-words [overflow-wrap:anywhere] min-w-0 flex-1"
                              >
                                {document.name}
                              </A>
                              <div class="flex flex-wrap items-center gap-2 sm:shrink-0">
                                <span class="text-xs text-muted-foreground whitespace-nowrap">
                                  {document.documentDate
                                    ? formatDate(document.documentDate)
                                    : formatDate(document.createdAt)}
                                </span>
                                <AiProcessingStatusBadge status={document.aiProcessing?.status} />
                                <Show
                                  when={isPendingStatus(document.aiProcessing?.status)}
                                  fallback={
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={async () => requestSuggestions([document.id])}
                                      disabled={getIsRequesting()}
                                    >
                                      <div class="i-tabler-sparkles size-4 mr-1" />
                                      {document.aiProcessing?.suggestion
                                        ? t('ai-processing.batch.request-again')
                                        : t('ai-processing.batch.request-one')}
                                    </Button>
                                  }
                                >
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={async () => cancelSuggestions([document.id])}
                                  >
                                    {t('ai-processing.batch.cancel-one')}
                                  </Button>
                                </Show>
                              </div>
                            </div>
                          </div>

                          <Show
                            when={
                              document.aiProcessing?.status === 'failed' &&
                              document.aiProcessing.error
                            }
                          >
                            <p class="text-sm text-destructive">{document.aiProcessing?.error}</p>
                          </Show>

                          <Show
                            when={
                              document.aiProcessing?.status === 'applied' &&
                              document.aiProcessing.reviewedAt
                            }
                          >
                            <p class="text-sm text-muted-foreground">
                              {t('ai-processing.batch.applied-at', {
                                date: formatDate(document.aiProcessing!.reviewedAt!),
                              })}
                            </p>
                          </Show>

                          <Show when={reviews[document.id] && document.aiProcessing?.suggestion}>
                            <AiProcessingReviewForm
                              idPrefix={`aip-${document.id}`}
                              review={reviews[document.id]!.review}
                              onChange={(review) => setReviews(document.id, 'review', review)}
                              document={document}
                              suggestion={document.aiProcessing!.suggestion!}
                              settings={settingsQuery.data!.settings}
                              tags={getTags()}
                            />
                            <AiProcessingReviewActions
                              missingFields={getMissingFields(document.id)}
                              isApplying={actions.getIsBusy(document.id) || getIsApplyingBatch()}
                              isDismissing={false}
                              onApply={async () => applyOne(document)}
                              onDismiss={async () => actions.dismiss({ documentId: document.id })}
                            />
                          </Show>
                        </CardContent>
                      </Card>
                    )}
                  </For>
                </div>
              </Show>

              <div class="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span class="text-sm text-muted-foreground">
                  {t('ai-processing.batch.total', {
                    count: documentsQuery.data?.documentsCount ?? 0,
                  })}
                </span>
                <div class="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={getPageIndex() === 0}
                    onClick={() => setPageIndex((index) => index - 1)}
                    aria-label={t('ai-processing.batch.previous-page')}
                  >
                    <div class="i-tabler-chevron-left size-4" />
                  </Button>
                  <span class="text-sm whitespace-nowrap">
                    {t('ai-processing.batch.page', {
                      page: getPageIndex() + 1,
                      pages: getPageCount(),
                    })}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={getPageIndex() + 1 >= getPageCount()}
                    onClick={() => setPageIndex((index) => index + 1)}
                    aria-label={t('ai-processing.batch.next-page')}
                  >
                    <div class="i-tabler-chevron-right size-4" />
                  </Button>
                </div>
              </div>
            </div>
          </Show>
        </Suspense>
      </Show>
    </div>
  );
};
