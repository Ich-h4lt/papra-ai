import type { Component } from 'solid-js';
import type { DuplicateDocumentSummary, DuplicateFinding } from '../duplicate-detection.types';
import { formatBytes } from '@corentinth/chisels';
import { A, useParams } from '@solidjs/router';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/solid-query';
import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { useConfig } from '@/modules/config/config.provider';
import { useDeleteDocument } from '@/modules/documents/documents.composables';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { useCurrentUserRole } from '@/modules/organizations/organizations.composables';
import { useI18nApiErrors } from '@/modules/shared/http/composables/i18n-api-errors';
import { Button } from '@/modules/ui/components/button';
import { Card, CardContent } from '@/modules/ui/components/card';
import { createToast } from '@/modules/ui/components/sonner';
import { DuplicateScores } from '../components/duplicate-scores.component';
import {
  checkOrganizationDuplicates,
  dismissDuplicateFinding,
  fetchDuplicateFindings,
  getDuplicatesQueryKey,
} from '../duplicate-detection.services';

const PAGE_SIZE = 25;
// After starting a check of all documents, the button stays disabled so a second click doesn't queue another full run
const CHECK_ALL_COOLDOWN_MS = 5 * 60 * 1000;

const DuplicateDocumentColumn: Component<{
  organizationId: string;
  document: DuplicateDocumentSummary;
  label: string;
  isBusy: boolean;
  onTrash: () => Promise<void>;
}> = (props) => {
  const { t, formatDate } = useI18n();

  return (
    <div class="flex flex-col gap-1 min-w-0 flex-1">
      <span class="text-xs font-medium text-muted-foreground">{props.label}</span>
      <A
        href={`/organizations/${props.organizationId}/documents/${props.document.id}`}
        class="font-medium hover:underline break-words [overflow-wrap:anywhere]"
      >
        {props.document.name}
      </A>
      <span class="text-xs text-muted-foreground">
        {t('duplicates.document.added', { date: formatDate(props.document.createdAt) })}
        {' · '}
        {formatBytes({ bytes: props.document.originalSize, base: 1000 })}
      </span>
      <div>
        <Button
          size="sm"
          variant="outline"
          class="mt-1"
          disabled={props.isBusy}
          onClick={props.onTrash}
        >
          <div class="i-tabler-trash size-4 mr-1" />
          {t('duplicates.actions.trash')}
        </Button>
      </div>
    </div>
  );
};

export const DuplicatesPage: Component = () => {
  const params = useParams();
  const { t } = useI18n();
  const { config } = useConfig();
  const { getErrorMessage } = useI18nApiErrors();
  const queryClient = useQueryClient();
  const { deleteDocument } = useDeleteDocument();
  const { getIsAtLeastAdmin } = useCurrentUserRole();

  const [getPageIndex, setPageIndex] = createSignal(0);
  const [getBusyFindingId, setBusyFindingId] = createSignal<string | null>(null);
  const [getIsChecking, setIsChecking] = createSignal(false);
  const [getIsCheckAllCoolingDown, setIsCheckAllCoolingDown] = createSignal(false);
  let checkAllCooldownTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(checkAllCooldownTimer));

  const findingsQuery = useQuery(() => ({
    queryKey: [
      ...getDuplicatesQueryKey({ organizationId: params.organizationId }),
      'list',
      getPageIndex(),
    ],
    queryFn: async () =>
      fetchDuplicateFindings({
        organizationId: params.organizationId,
        pageIndex: getPageIndex(),
        pageSize: PAGE_SIZE,
      }),
    enabled: config.duplicateDetection.isEnabled,
    placeholderData: keepPreviousData,
  }));

  const getFindings = () => findingsQuery.data?.findings ?? [];
  const getFindingsCount = () => findingsQuery.data?.findingsCount ?? 0;
  const getPageCount = () => Math.max(1, Math.ceil(getFindingsCount() / PAGE_SIZE));

  // Go back a page when the last finding of the last page was resolved
  createEffect(() => {
    if (findingsQuery.data && getPageIndex() >= getPageCount()) {
      setPageIndex(getPageCount() - 1);
    }
  });

  const invalidate = async () =>
    queryClient.invalidateQueries({
      queryKey: getDuplicatesQueryKey({ organizationId: params.organizationId }),
    });

  const runForFinding = async (finding: DuplicateFinding, action: () => Promise<void>) => {
    setBusyFindingId(finding.id);

    try {
      await action();
    } catch (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
    } finally {
      setBusyFindingId(null);
    }
  };

  const dismiss = async (finding: DuplicateFinding) =>
    runForFinding(finding, async () => {
      await dismissDuplicateFinding({
        organizationId: params.organizationId,
        findingId: finding.id,
      });
      await invalidate();
      createToast({ type: 'success', message: t('duplicates.actions.dismissed') });
    });

  const trash = async (finding: DuplicateFinding, document: DuplicateDocumentSummary) =>
    runForFinding(finding, async () => {
      // Asks for confirmation, moves the document to the trash and refreshes the organization queries
      await deleteDocument({
        documentId: document.id,
        organizationId: params.organizationId,
        documentName: document.name,
      });
    });

  const checkAll = async () => {
    setIsChecking(true);

    try {
      await checkOrganizationDuplicates({ organizationId: params.organizationId });
      createToast({ type: 'success', message: t('duplicates.check-all.started') });
      setIsCheckAllCoolingDown(true);
      checkAllCooldownTimer = setTimeout(
        () => setIsCheckAllCoolingDown(false),
        CHECK_ALL_COOLDOWN_MS,
      );
    } catch (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <div class="p-4 sm:p-6 mt-4 pb-32 max-w-5xl mx-auto w-full">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 class="text-2xl font-bold">{t('duplicates.title')}</h1>
          <p class="text-muted-foreground mt-1">{t('duplicates.description')}</p>
        </div>
        <Show when={config.duplicateDetection.isEnabled}>
          <div class="flex gap-2">
            <Button variant="outline" size="sm" onClick={async () => invalidate()}>
              <div class="i-tabler-refresh size-4 mr-1" />
              {t('duplicates.refresh')}
            </Button>
            {/* Checking all documents is a heavy background task, only owners and admins can start it */}
            <Show when={getIsAtLeastAdmin()}>
              <Button
                size="sm"
                onClick={checkAll}
                isLoading={getIsChecking()}
                disabled={getIsCheckAllCoolingDown()}
              >
                <div class="i-tabler-search size-4 mr-1" />
                {t('duplicates.check-all.button')}
              </Button>
            </Show>
          </div>
        </Show>
      </div>

      <Show
        when={config.duplicateDetection.isEnabled}
        fallback={<p class="mt-6 text-muted-foreground">{t('duplicates.unavailable')}</p>}
      >
        <Show
          when={getFindings().length > 0}
          fallback={
            <p class="text-muted-foreground py-10 text-center">
              {findingsQuery.isLoading ? t('duplicates.loading') : t('duplicates.empty')}
            </p>
          }
        >
          <div class="mt-6 flex flex-col gap-3">
            <For each={getFindings()}>
              {(finding) => (
                <Card data-finding-id={finding.id}>
                  <CardContent class="pt-4 pb-4 px-4 sm:px-6 flex flex-col gap-3">
                    <div class="flex flex-wrap items-center gap-2">
                      <DuplicateScores
                        textScore={finding.textScore}
                        numberScore={finding.numberScore}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        class="ml-auto"
                        isLoading={getBusyFindingId() === finding.id}
                        onClick={async () => dismiss(finding)}
                      >
                        <div class="i-tabler-x size-4 mr-1" />
                        {t('duplicates.actions.dismiss')}
                      </Button>
                    </div>
                    <div class="flex flex-col sm:flex-row gap-4">
                      <DuplicateDocumentColumn
                        organizationId={params.organizationId}
                        document={finding.document}
                        label={t('duplicates.document.newer')}
                        isBusy={getBusyFindingId() === finding.id}
                        onTrash={async () => trash(finding, finding.document)}
                      />
                      <DuplicateDocumentColumn
                        organizationId={params.organizationId}
                        document={finding.duplicateOf}
                        label={t('duplicates.document.older')}
                        isBusy={getBusyFindingId() === finding.id}
                        onTrash={async () => trash(finding, finding.duplicateOf)}
                      />
                    </div>
                  </CardContent>
                </Card>
              )}
            </For>
          </div>

          <div class="flex flex-col items-start gap-2 mt-4 sm:flex-row sm:items-center sm:justify-between">
            <span class="text-sm text-muted-foreground">
              {t('duplicates.total', { count: getFindingsCount() })}
            </span>
            <div class="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={getPageIndex() === 0}
                onClick={() => setPageIndex((index) => index - 1)}
                aria-label={t('duplicates.previous-page')}
              >
                <div class="i-tabler-chevron-left size-4" />
              </Button>
              <span class="text-sm whitespace-nowrap">
                {t('duplicates.page', { page: getPageIndex() + 1, pages: getPageCount() })}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={getPageIndex() + 1 >= getPageCount()}
                onClick={() => setPageIndex((index) => index + 1)}
                aria-label={t('duplicates.next-page')}
              >
                <div class="i-tabler-chevron-right size-4" />
              </Button>
            </div>
          </div>
        </Show>
      </Show>
    </div>
  );
};
