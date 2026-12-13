import type { Component } from 'solid-js';
import { A } from '@solidjs/router';
import { useQuery, useQueryClient } from '@tanstack/solid-query';
import { createSignal, For, Show } from 'solid-js';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { useI18nApiErrors } from '@/modules/shared/http/composables/i18n-api-errors';
import { Alert, AlertDescription, AlertTitle } from '@/modules/ui/components/alert';
import { Button } from '@/modules/ui/components/button';
import { createToast } from '@/modules/ui/components/sonner';
import {
  dismissDuplicateFinding,
  fetchDocumentDuplicateFindings,
  getDuplicatesQueryKey,
} from '../duplicate-detection.services';
import { DuplicateScores } from './duplicate-scores.component';

// Shown on the document page when the document is possibly the same as another one
export const DocumentDuplicatesNotice: Component<{ organizationId: string; documentId: string }> = (
  props,
) => {
  const { t, formatDate } = useI18n();
  const { getErrorMessage } = useI18nApiErrors();
  const queryClient = useQueryClient();
  const [getDismissingId, setDismissingId] = createSignal<string | null>(null);

  const findingsQuery = useQuery(() => ({
    queryKey: [
      ...getDuplicatesQueryKey({ organizationId: props.organizationId }),
      'documents',
      props.documentId,
    ],
    queryFn: async () =>
      fetchDocumentDuplicateFindings({
        organizationId: props.organizationId,
        documentId: props.documentId,
      }),
  }));

  const dismiss = async (findingId: string) => {
    setDismissingId(findingId);

    try {
      await dismissDuplicateFinding({ organizationId: props.organizationId, findingId });
      await queryClient.invalidateQueries({
        queryKey: getDuplicatesQueryKey({ organizationId: props.organizationId }),
      });
      createToast({ type: 'success', message: t('duplicates.actions.dismissed') });
    } catch (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
    } finally {
      setDismissingId(null);
    }
  };

  return (
    <Show when={(findingsQuery.data?.findings.length ?? 0) > 0}>
      <Alert variant="primary" class="mt-6">
        <AlertTitle class="flex items-center gap-2">
          <div class="i-tabler-copy size-4" />
          {t('duplicates.document-notice.title')}
        </AlertTitle>
        <AlertDescription>
          <p class="mb-2">{t('duplicates.document-notice.description')}</p>
          <div class="flex flex-col gap-2">
            <For each={findingsQuery.data?.findings}>
              {(finding) => {
                const getOtherDocument = () =>
                  finding.document.id === props.documentId ? finding.duplicateOf : finding.document;
                const getOtherDocumentHref = () =>
                  `/organizations/${props.organizationId}/documents/${getOtherDocument().id}`;

                // The name gets its own line: next to the details it would be squeezed into a narrow column
                return (
                  <div class="flex flex-col gap-1">
                    <A
                      href={getOtherDocumentHref()}
                      class="font-medium hover:underline break-words [overflow-wrap:anywhere]"
                    >
                      {getOtherDocument().name}
                    </A>
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-xs text-muted-foreground whitespace-nowrap">
                        {formatDate(getOtherDocument().createdAt)}
                      </span>
                      <DuplicateScores
                        textScore={finding.textScore}
                        numberScore={finding.numberScore}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        isLoading={getDismissingId() === finding.id}
                        onClick={async () => dismiss(finding.id)}
                      >
                        {t('duplicates.actions.dismiss')}
                      </Button>
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
          <A
            href={`/organizations/${props.organizationId}/duplicates`}
            class="inline-block mt-3 text-sm hover:underline"
          >
            {t('duplicates.document-notice.open-page')}
          </A>
        </AlertDescription>
      </Alert>
    </Show>
  );
};
