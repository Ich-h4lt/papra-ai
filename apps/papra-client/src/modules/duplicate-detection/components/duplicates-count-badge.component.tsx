import type { Component } from 'solid-js';
import { useQuery } from '@tanstack/solid-query';
import { Show } from 'solid-js';
import { useI18n } from '@/modules/i18n/i18n.provider';
import {
  fetchDuplicateFindingsCount,
  getDuplicatesQueryKey,
} from '../duplicate-detection.services';

export const DuplicatesCountBadge: Component<{ organizationId: string }> = (props) => {
  const { t } = useI18n();

  const countQuery = useQuery(() => ({
    queryKey: [...getDuplicatesQueryKey({ organizationId: props.organizationId }), 'count'],
    queryFn: async () => fetchDuplicateFindingsCount({ organizationId: props.organizationId }),
    refetchInterval: 60_000,
  }));

  const getCount = () => countQuery.data?.findingsCount ?? 0;

  return (
    <Show when={getCount() > 0}>
      <span
        class="rounded-full bg-primary/15 text-primary text-xs font-medium px-2 py-0.5"
        aria-label={t('duplicates.menu-badge', { count: getCount() })}
      >
        {getCount()}
      </span>
    </Show>
  );
};
