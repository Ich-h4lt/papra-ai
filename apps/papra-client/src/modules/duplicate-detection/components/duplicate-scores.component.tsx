import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { useI18n } from '@/modules/i18n/i18n.provider';

export const DuplicateScores: Component<{ textScore: number; numberScore: number | null }> = (
  props,
) => {
  const { t } = useI18n();

  return (
    <span class="text-xs text-muted-foreground">
      {t('duplicates.scores.text', { score: props.textScore })}
      <Show when={props.numberScore !== null}>
        {' · '}
        {t('duplicates.scores.numbers', { score: props.numberScore ?? 0 })}
      </Show>
    </span>
  );
};
