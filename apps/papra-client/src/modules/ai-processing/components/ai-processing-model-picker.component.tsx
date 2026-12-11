import type { Component } from 'solid-js';
import type { AiProcessingModels } from '../ai-processing.types';
import { For, Show } from 'solid-js';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { createPersistedSignal } from '@/modules/shared/signals/persistence/persistence.signals';
import { cn } from '@/modules/shared/style/cn';
import { AI_PROCESSING_STORAGE_KEYS } from '../ai-processing.constants';
import { aiProcessingInputClass } from './ai-processing-review.component';

// The choice is kept in the browser; a model that is no longer offered falls back to the default
export function useAiProcessingModelChoice({
  getModels,
}: {
  getModels: () => AiProcessingModels | undefined;
}) {
  const [getStoredModelId, setStoredModelId] = createPersistedSignal<string | null>(null, {
    key: AI_PROCESSING_STORAGE_KEYS.modelId,
  });
  const [getStoredReasoningEffort, setStoredReasoningEffort] = createPersistedSignal<string | null>(
    null,
    { key: AI_PROCESSING_STORAGE_KEYS.reasoningEffort },
  );

  const getModelId = () => {
    const models = getModels();
    const stored = getStoredModelId();

    if (stored && models?.models.some(({ id }) => id === stored)) {
      return stored;
    }

    return models?.defaultModelId ?? models?.models[0]?.id ?? null;
  };

  const getReasoningEffort = () => {
    const models = getModels();
    const stored = getStoredReasoningEffort();

    if (!models || models.reasoningEffortLevels.length === 0) {
      return null;
    }

    if (stored === '') {
      return null;
    }

    if (stored && models.reasoningEffortLevels.includes(stored)) {
      return stored;
    }

    return models.defaultReasoningEffort;
  };

  return {
    getModelId,
    getReasoningEffort,
    setModelId: setStoredModelId,
    // '' means: no reasoning effort
    setReasoningEffort: (value: string) => setStoredReasoningEffort(value),
  };
}

export type AiProcessingModelChoice = ReturnType<typeof useAiProcessingModelChoice>;

export function formatModelName(modelId: string) {
  return modelId.replace(/^[a-z0-9-]+:\/\//, '');
}

export const AiProcessingModelPicker: Component<{
  choice: AiProcessingModelChoice;
  models: AiProcessingModels | undefined;
  isLoading: boolean;
  class?: string;
}> = (props) => {
  const { t } = useI18n();

  const getReasoningLabel = (level: string) => {
    const key = `ai-processing.reasoning.${level}`;
    const label = t(key as Parameters<typeof t>[0]);

    return label && label !== key ? label : level;
  };

  return (
    <div class={cn('flex flex-wrap items-end gap-3', props.class)}>
      <div class="flex flex-col gap-1 min-w-0">
        <label class="text-sm font-medium" for="ai-processing-model">
          {t('ai-processing.model')}
        </label>
        <select
          id="ai-processing-model"
          class={cn(aiProcessingInputClass, 'max-w-80')}
          value={props.choice.getModelId() ?? ''}
          disabled={!props.models || props.models.models.length === 0}
          onChange={(event) => props.choice.setModelId(event.currentTarget.value)}
        >
          <Show
            when={props.models && props.models.models.length > 0}
            fallback={
              <option value="">
                {props.isLoading ? t('ai-processing.model.loading') : t('ai-processing.model.none')}
              </option>
            }
          >
            <For each={props.models?.models ?? []}>
              {(model) => (
                <option value={model.id}>
                  {model.isDefault
                    ? t('ai-processing.model.default', { model: formatModelName(model.id) })
                    : formatModelName(model.id)}
                </option>
              )}
            </For>
          </Show>
        </select>
      </div>

      <Show when={(props.models?.reasoningEffortLevels.length ?? 0) > 0}>
        <div class="flex flex-col gap-1">
          <label class="text-sm font-medium" for="ai-processing-reasoning">
            {t('ai-processing.reasoning')}
          </label>
          <select
            id="ai-processing-reasoning"
            class={cn(aiProcessingInputClass, 'w-auto')}
            value={props.choice.getReasoningEffort() ?? ''}
            onChange={(event) => props.choice.setReasoningEffort(event.currentTarget.value)}
          >
            <option value="">{t('ai-processing.reasoning.unset')}</option>
            <For each={props.models?.reasoningEffortLevels ?? []}>
              {(level) => <option value={level}>{getReasoningLabel(level)}</option>}
            </For>
          </select>
        </div>
      </Show>
    </div>
  );
};
