import type { Component } from 'solid-js';
import type { AiProcessingStatus } from '../ai-processing.types';
import { Show } from 'solid-js';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { cn } from '@/modules/shared/style/cn';
import { isPendingStatus } from '../ai-processing.models';

export const AiProcessingStatusBadge: Component<{
  status: AiProcessingStatus | null | undefined;
}> = (props) => {
  const { t } = useI18n();

  return (
    <span
      class={cn(
        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        {
          'bg-muted text-muted-foreground':
            !props.status || props.status === 'cancelled' || props.status === 'dismissed',
          'bg-blue-500/15 text-blue-600 dark:text-blue-400': isPendingStatus(props.status),
          'bg-primary/15 text-primary': props.status === 'ready',
          'bg-destructive/15 text-destructive': props.status === 'failed',
          'bg-green-500/15 text-green-700 dark:text-green-400': props.status === 'applied',
        },
      )}
    >
      <Show when={isPendingStatus(props.status)}>
        <div class="i-tabler-loader-2 size-3 animate-spin" />
      </Show>
      {t(`ai-processing.status.${props.status ?? 'none'}`)}
    </span>
  );
};
