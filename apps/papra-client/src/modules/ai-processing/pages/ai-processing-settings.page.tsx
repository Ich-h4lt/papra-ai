import type { Component } from 'solid-js';
import type { AiProcessingField, AiProcessingSettings } from '../ai-processing.types';
import { safely } from '@corentinth/chisels';
import { useParams } from '@solidjs/router';
import { useQuery, useQueryClient } from '@tanstack/solid-query';
import { createEffect, createSignal, For, on, Show, Suspense } from 'solid-js';
import { createStore } from 'solid-js/store';
import { useConfig } from '@/modules/config/config.provider';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { useCurrentUserRole } from '@/modules/organizations/organizations.composables';
import { useConfirmModal } from '@/modules/shared/confirm';
import { useI18nApiErrors } from '@/modules/shared/http/composables/i18n-api-errors';
import { cn } from '@/modules/shared/style/cn';
import { fetchTags } from '@/modules/tags/tags.services';
import { Button } from '@/modules/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/modules/ui/components/card';
import { createToast } from '@/modules/ui/components/sonner';
import {
  Switch,
  SwitchControl,
  SwitchDescription,
  SwitchLabel,
  SwitchThumb,
} from '@/modules/ui/components/switch';
import { textfieldLabel } from '@/modules/ui/components/textfield';
import {
  AI_PROCESSING_FIELDS,
  AI_PROCESSING_MAX_NAME_TEMPLATE_LENGTH,
  AI_PROCESSING_MAX_PROMPT_LENGTH,
  AI_PROCESSING_NAME_TEMPLATE_PLACEHOLDERS,
} from '../ai-processing.constants';
import { getAiProcessingQueryKey } from '../ai-processing.composables';
import {
  buildDocumentName,
  formatTagPrefixes,
  normalizeTagPrefix,
  parseTagPrefixes,
} from '../ai-processing.models';
import {
  fetchAiProcessingSettings,
  importAiProcessingReviewedTag,
  updateAiProcessingSettings,
} from '../ai-processing.services';
import {
  aiProcessingInputClass,
  useAiProcessingFieldLabels,
} from '../components/ai-processing-review.component';

type SettingsForm = {
  prompt: string;
  nameTemplate: string;
  typeTagPrefix: string;
  whoTagPrefixes: string;
  senderTagPrefixes: string;
  ignoredTagPrefixes: string;
  summaryToNotes: boolean;
  requiredFields: AiProcessingField[];
  canCreateNewTags: boolean;
};

function toForm(settings: AiProcessingSettings): SettingsForm {
  return {
    prompt: settings.prompt,
    nameTemplate: settings.nameTemplate ?? '',
    typeTagPrefix: settings.typeTagPrefix?.trim() ?? '',
    whoTagPrefixes: formatTagPrefixes({ prefixes: settings.whoTagPrefixes }),
    senderTagPrefixes: formatTagPrefixes({ prefixes: settings.senderTagPrefixes ?? [] }),
    ignoredTagPrefixes: formatTagPrefixes({ prefixes: settings.ignoredTagPrefixes }),
    summaryToNotes: settings.summaryToNotes,
    requiredFields: settings.requiredFields,
    canCreateNewTags: settings.canCreateNewTags,
  };
}

const SettingsSwitch: Component<{
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}> = (props) => (
  <Switch
    class="flex items-center justify-between gap-4"
    checked={props.checked}
    disabled={props.disabled}
    onChange={props.onChange}
  >
    <div class="flex flex-col gap-0.5">
      <SwitchLabel class={textfieldLabel({ label: true })}>{props.label}</SwitchLabel>
      <SwitchDescription class={textfieldLabel({ label: false, description: true })}>
        {props.description}
      </SwitchDescription>
    </div>
    <SwitchControl>
      <SwitchThumb />
    </SwitchControl>
  </Switch>
);

const ImportReviewedTagCard: Component<{ organizationId: string }> = (props) => {
  const { t } = useI18n();
  const { confirm } = useConfirmModal();
  const { getErrorMessage } = useI18nApiErrors();
  const queryClient = useQueryClient();
  const [getTagId, setTagId] = createSignal('');
  const [getIsImporting, setIsImporting] = createSignal(false);

  const tagsQuery = useQuery(() => ({
    queryKey: ['organizations', props.organizationId, 'tags'],
    queryFn: async () => fetchTags({ organizationId: props.organizationId }),
  }));

  const getSelectedTag = () => tagsQuery.data?.tags.find(({ id }) => id === getTagId());

  const importTag = async () => {
    const tag = getSelectedTag();

    if (!tag) {
      return;
    }

    const isConfirmed = await confirm({
      title: t('ai-processing.settings.import.confirm.title'),
      message: t('ai-processing.settings.import.confirm.message', {
        name: tag.name,
        count: tag.documentsCount,
      }),
      cancelButton: { text: t('ai-processing.review.cancel'), variant: 'secondary' },
      confirmButton: { text: t('ai-processing.settings.import.button'), variant: 'default' },
    });

    if (!isConfirmed) {
      return;
    }

    setIsImporting(true);
    const [result, error] = await safely(
      importAiProcessingReviewedTag({ organizationId: props.organizationId, tagId: tag.id }),
    );
    setIsImporting(false);

    if (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
      return;
    }

    createToast({
      type: 'success',
      message: t('ai-processing.settings.import.done', { count: result.reviewedCount }),
    });
    await queryClient.invalidateQueries({
      queryKey: getAiProcessingQueryKey({ organizationId: props.organizationId }),
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('ai-processing.settings.import.title')}</CardTitle>
        <CardDescription>{t('ai-processing.settings.import.description')}</CardDescription>
      </CardHeader>
      <CardContent class="flex flex-wrap gap-2 items-center">
        <select
          aria-label={t('ai-processing.settings.import.tag')}
          class={cn(aiProcessingInputClass, 'w-auto max-w-full')}
          value={getTagId()}
          onChange={(event) => setTagId(event.currentTarget.value)}
        >
          <option value="">{t('ai-processing.settings.import.tag')}</option>
          <For each={(tagsQuery.data?.tags ?? []).toSorted((a, b) => a.name.localeCompare(b.name))}>
            {(tag) => <option value={tag.id}>{`${tag.name} (${tag.documentsCount})`}</option>}
          </For>
        </select>
        <Button
          variant="outline"
          onClick={importTag}
          disabled={!getSelectedTag()}
          isLoading={getIsImporting()}
        >
          {t('ai-processing.settings.import.button')}
        </Button>
      </CardContent>
    </Card>
  );
};

export const AiProcessingSettingsPage: Component = () => {
  const params = useParams();
  const { t } = useI18n();
  const { config } = useConfig();
  const { getErrorMessage } = useI18nApiErrors();
  const { getIsAtLeastAdmin } = useCurrentUserRole();
  const { getFieldLabel } = useAiProcessingFieldLabels();
  const queryClient = useQueryClient();
  const [form, setForm] = createStore<SettingsForm>(
    toForm({
      prompt: '',
      isDefaultPrompt: true,
      nameTemplate: null,
      typeTagPrefix: null,
      whoTagPrefixes: [],
      senderTagPrefixes: [],
      ignoredTagPrefixes: [],
      summaryToNotes: false,
      requiredFields: [],
      canCreateNewTags: true,
    }),
  );
  const [getIsSaving, setIsSaving] = createSignal(false);

  const settingsQuery = useQuery(() => ({
    queryKey: [...getAiProcessingQueryKey({ organizationId: params.organizationId }), 'settings'],
    queryFn: async () => fetchAiProcessingSettings({ organizationId: params.organizationId }),
    enabled: config.aiProcessing.isEnabled,
  }));

  createEffect(
    on(
      () => settingsQuery.data,
      (data) => {
        if (data) {
          setForm(toForm(data.settings));
        }
      },
    ),
  );

  const getIsReadOnly = () => !getIsAtLeastAdmin();
  const getDefaultPrompt = () => settingsQuery.data?.defaultPrompt ?? '';

  const getNamePreview = () =>
    buildDocumentName({
      template: form.nameTemplate.trim() || null,
      currentName: 'scan.pdf',
      values: {
        date: '2026-03-01',
        sender: t('ai-processing.settings.example.sender'),
        type: t('ai-processing.settings.example.type'),
        subject: t('ai-processing.settings.example.subject'),
        who: t('ai-processing.settings.example.who'),
      },
    });

  const toggleRequiredField = (field: AiProcessingField, isRequired: boolean) =>
    setForm('requiredFields', (fields) =>
      isRequired ? [...new Set([...fields, field])] : fields.filter((f) => f !== field),
    );

  const save = async () => {
    const prompt = form.prompt.trim();

    setIsSaving(true);
    const [data, error] = await safely(
      updateAiProcessingSettings({
        organizationId: params.organizationId,
        settings: {
          prompt: !prompt || prompt === getDefaultPrompt().trim() ? null : prompt,
          nameTemplate: form.nameTemplate.trim() || null,
          typeTagPrefix: normalizeTagPrefix({ prefix: form.typeTagPrefix }) || null,
          whoTagPrefixes: parseTagPrefixes({ value: form.whoTagPrefixes }),
          senderTagPrefixes: parseTagPrefixes({ value: form.senderTagPrefixes }),
          ignoredTagPrefixes: parseTagPrefixes({ value: form.ignoredTagPrefixes }),
          summaryToNotes: form.summaryToNotes,
          requiredFields: form.requiredFields,
          canCreateNewTags: form.canCreateNewTags,
        },
      }),
    );
    setIsSaving(false);

    if (error) {
      createToast({ type: 'error', message: getErrorMessage({ error }) });
      return;
    }

    queryClient.setQueryData(
      [...getAiProcessingQueryKey({ organizationId: params.organizationId }), 'settings'],
      data,
    );
    await queryClient.invalidateQueries({
      queryKey: getAiProcessingQueryKey({ organizationId: params.organizationId }),
    });
    createToast({ type: 'success', message: t('ai-processing.settings.saved') });
  };

  const textInput = (
    key:
      | 'nameTemplate'
      | 'typeTagPrefix'
      | 'whoTagPrefixes'
      | 'senderTagPrefixes'
      | 'ignoredTagPrefixes',
    label: string,
    description: string,
    maxLength = 400,
  ) => (
    <div class="flex flex-col gap-1">
      <label class="text-sm font-medium" for={`ai-processing-${key}`}>
        {label}
      </label>
      <input
        id={`ai-processing-${key}`}
        class={aiProcessingInputClass}
        value={form[key]}
        maxLength={maxLength}
        disabled={getIsReadOnly()}
        onInput={(event) => setForm(key, event.currentTarget.value)}
      />
      <span class="text-xs text-muted-foreground">{description}</span>
    </div>
  );

  return (
    <div class="p-6 pb-32 mx-auto max-w-screen-md w-full">
      <h1 class="text-xl font-semibold mb-2">{t('ai-processing.settings.title')}</h1>
      <p class="text-muted-foreground">{t('ai-processing.settings.description')}</p>

      <Show
        when={config.aiProcessing.isEnabled}
        fallback={<p class="mt-6 text-muted-foreground">{t('ai-processing.unavailable')}</p>}
      >
        <Suspense>
          <Show when={settingsQuery.data}>
            <div class="mt-6 flex flex-col gap-6">
              <Show when={getIsReadOnly()}>
                <p class="text-sm text-muted-foreground rounded-md border p-3">
                  {t('ai-processing.settings.read-only')}
                </p>
              </Show>

              <Card>
                <CardHeader>
                  <CardTitle>{t('ai-processing.settings.prompt.title')}</CardTitle>
                  <CardDescription>
                    {t('ai-processing.settings.prompt.description')}
                  </CardDescription>
                </CardHeader>
                <CardContent class="flex flex-col gap-2">
                  <textarea
                    aria-label={t('ai-processing.settings.prompt.title')}
                    rows={16}
                    maxLength={AI_PROCESSING_MAX_PROMPT_LENGTH}
                    disabled={getIsReadOnly()}
                    class="flex w-full rounded-md border border-input bg-inherit px-3 py-2 text-sm font-mono focus-visible:(outline-none ring-1.5 ring-ring) disabled:opacity-70"
                    value={form.prompt}
                    onInput={(event) => setForm('prompt', event.currentTarget.value)}
                  />
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs text-muted-foreground">
                      {form.prompt.trim() === getDefaultPrompt().trim()
                        ? t('ai-processing.settings.prompt.is-default')
                        : t('ai-processing.settings.prompt.is-custom')}
                      {' · '}
                      {t('ai-processing.settings.prompt.length', {
                        length: form.prompt.length,
                        max: AI_PROCESSING_MAX_PROMPT_LENGTH,
                      })}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={getIsReadOnly()}
                      onClick={() => setForm('prompt', getDefaultPrompt())}
                    >
                      {t('ai-processing.settings.prompt.restore')}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>{t('ai-processing.settings.fields.title')}</CardTitle>
                  <CardDescription>
                    {t('ai-processing.settings.fields.description')}
                  </CardDescription>
                </CardHeader>
                <CardContent class="flex flex-col gap-5">
                  <div class="flex flex-col gap-1">
                    {textInput(
                      'nameTemplate',
                      t('ai-processing.settings.name-template'),
                      t('ai-processing.settings.name-template.description', {
                        placeholders: AI_PROCESSING_NAME_TEMPLATE_PLACEHOLDERS.map(
                          (p) => `{${p}}`,
                        ).join(' '),
                      }),
                      AI_PROCESSING_MAX_NAME_TEMPLATE_LENGTH,
                    )}
                    <span class="text-xs">
                      {t('ai-processing.settings.name-template.preview')}{' '}
                      <code class="break-all">
                        {getNamePreview() ?? t('ai-processing.settings.name-template.unchanged')}
                      </code>
                    </span>
                  </div>
                  {textInput(
                    'typeTagPrefix',
                    t('ai-processing.settings.type-prefix'),
                    t('ai-processing.settings.type-prefix.description'),
                  )}
                  {textInput(
                    'whoTagPrefixes',
                    t('ai-processing.settings.who-prefixes'),
                    t('ai-processing.settings.who-prefixes.description'),
                  )}
                  {textInput(
                    'senderTagPrefixes',
                    t('ai-processing.settings.sender-prefixes'),
                    t('ai-processing.settings.sender-prefixes.description'),
                  )}
                  {textInput(
                    'ignoredTagPrefixes',
                    t('ai-processing.settings.ignored-prefixes'),
                    t('ai-processing.settings.ignored-prefixes.description'),
                  )}

                  <SettingsSwitch
                    label={t('ai-processing.settings.summary-to-notes')}
                    description={t('ai-processing.settings.summary-to-notes.description')}
                    checked={form.summaryToNotes}
                    disabled={getIsReadOnly()}
                    onChange={(checked) => setForm('summaryToNotes', checked)}
                  />
                  <SettingsSwitch
                    label={t('ai-processing.settings.new-tags')}
                    description={t('ai-processing.settings.new-tags.description')}
                    checked={form.canCreateNewTags}
                    disabled={getIsReadOnly()}
                    onChange={(checked) => setForm('canCreateNewTags', checked)}
                  />

                  <fieldset class="flex flex-col gap-2">
                    <legend class="text-sm font-medium mb-1">
                      {t('ai-processing.settings.required-fields')}
                    </legend>
                    <span class="text-xs text-muted-foreground">
                      {t('ai-processing.settings.required-fields.description')}
                    </span>
                    <div class="flex flex-wrap gap-x-5 gap-y-2">
                      <For each={AI_PROCESSING_FIELDS}>
                        {(field) => (
                          <label class="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              class="size-4"
                              checked={form.requiredFields.includes(field)}
                              disabled={getIsReadOnly()}
                              onChange={(event) =>
                                toggleRequiredField(field, event.currentTarget.checked)
                              }
                            />
                            {getFieldLabel(field)}
                          </label>
                        )}
                      </For>
                    </div>
                  </fieldset>
                </CardContent>
              </Card>

              <Show when={!getIsReadOnly()}>
                <div class="flex justify-end">
                  <Button onClick={save} isLoading={getIsSaving()}>
                    {t('ai-processing.settings.save')}
                  </Button>
                </div>

                <ImportReviewedTagCard organizationId={params.organizationId} />
              </Show>
            </div>
          </Show>
        </Suspense>
      </Show>
    </div>
  );
};
