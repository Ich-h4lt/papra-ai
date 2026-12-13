import type { Component } from 'solid-js';
import type { DuplicateCheckRun } from '../duplicate-detection.types';
import { Match, Switch } from 'solid-js';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { Progress } from '@/modules/ui/components/progress';

// Progress of the check of all documents while it runs, the date of the last check afterwards
export const DuplicatesCheckRunStatus: Component<{ checkRun: DuplicateCheckRun }> = (props) => {
  const { t, formatDate, getLocale } = useI18n();
  const formatCount = (count: number) => new Intl.NumberFormat(getLocale()).format(count);

  return (
    <div class="mt-4 text-sm text-muted-foreground" aria-live="polite">
      <Switch>
        <Match when={props.checkRun.status === 'queued'}>
          <p>{t('duplicates.check-run.queued')}</p>
        </Match>
        <Match when={props.checkRun.status === 'running'}>
          <Progress
            value={props.checkRun.checkedCount}
            maxValue={Math.max(props.checkRun.totalCount, 1)}
            class="max-w-md"
          >
            <span>
              {t('duplicates.check-run.progress', {
                checked: formatCount(props.checkRun.checkedCount),
                total: formatCount(props.checkRun.totalCount),
              })}
            </span>
          </Progress>
        </Match>
        <Match when={props.checkRun.status === 'done' && props.checkRun.finishedAt}>
          {(getFinishedAt) => (
            <p>
              {t('duplicates.check-run.last-checked', {
                date: formatDate(getFinishedAt(), { dateStyle: 'medium', timeStyle: 'short' }),
              })}
            </p>
          )}
        </Match>
        <Match when={props.checkRun.status === 'failed'}>
          <p>{t('duplicates.check-run.failed')}</p>
        </Match>
        <Match when={props.checkRun.status === 'interrupted'}>
          <p>{t('duplicates.check-run.interrupted')}</p>
        </Match>
      </Switch>
    </div>
  );
};
