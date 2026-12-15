import type { Component, JSX } from 'solid-js';
import type { AiProcessingReview } from '../ai-processing.models';
import type {
  AiProcessingField,
  AiProcessingSettings,
  AiProcessingSuggestion,
  AiProcessingTagLike,
} from '../ai-processing.types';
import type { Tag } from '@/modules/tags/tags.types';
import { createSignal, For, Show } from 'solid-js';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { cn } from '@/modules/shared/style/cn';
import { Button } from '@/modules/ui/components/button';
import {
  AI_PROCESSING_MAX_SUBJECT_LENGTH,
  DOCUMENT_NAME_MAX_LENGTH,
  DOCUMENT_NOTES_MAX_LENGTH,
} from '../ai-processing.constants';
import {
  addNewSender,
  addNewType,
  getMissingReviewFields,
  getReviewSender,
  getSenderTagPrefixes,
  getTypeLabel,
  isIgnoredTag,
  isSenderTag,
  isTypeTag,
  refreshReview,
  setReviewSender,
  toggleReviewNewTag,
  toggleReviewTag,
  toIsoDate,
} from '../ai-processing.models';

export const aiProcessingInputClass =
  'flex h-9 w-full rounded-md border border-input bg-inherit px-3 py-1 text-sm placeholder:text-muted-foreground focus-visible:(outline-none ring-1.5 ring-ring) disabled:(cursor-not-allowed opacity-50)';

function isoToDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);

  return new Date(year ?? 0, (month ?? 1) - 1, day ?? 1);
}

export function useAiProcessingFieldLabels() {
  const { t } = useI18n();

  return {
    getFieldLabel: (field: AiProcessingField) => t(`ai-processing.fields.${field}`),
  };
}

const ReviewField: Component<{
  label: string;
  for: string;
  isMissing?: boolean;
  isWide?: boolean;
  hint?: string | null;
  children: JSX.Element;
}> = (props) => {
  const { t } = useI18n();

  return (
    <div
      class={cn('flex flex-col gap-1 min-w-0', { 'sm:col-span-2': props.isWide })}
      data-missing={props.isMissing ? 'true' : undefined}
    >
      <label
        for={props.for}
        class={cn('text-sm font-medium', { 'text-destructive': props.isMissing })}
      >
        {props.label}
      </label>
      {props.children}
      <Show when={props.hint}>
        <span class="text-xs text-muted-foreground">{props.hint}</span>
      </Show>
      <Show when={props.isMissing}>
        <span class="text-xs text-destructive">{t('ai-processing.review.required')}</span>
      </Show>
    </div>
  );
};

const ReviewTagChip: Component<{
  name: string;
  color: string;
  isSelected: boolean;
  kind: 'existing' | 'suggested' | 'new';
  description?: string | null;
  onToggle: (isSelected: boolean) => void;
}> = (props) => {
  const { t } = useI18n();

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={props.isSelected}
      title={props.description ?? undefined}
      onClick={() => props.onToggle(!props.isSelected)}
      class={cn(
        'inline-flex gap-2 px-2.5 py-1 leading-none rounded-lg text-sm items-center border transition',
        {
          'bg-muted border-transparent': props.isSelected && props.kind !== 'new',
          'border-dashed border-primary bg-primary/10': props.isSelected && props.kind === 'new',
          'border-dashed border-border text-muted-foreground line-through opacity-70':
            !props.isSelected,
          'text-muted-foreground': props.isSelected && props.kind === 'existing',
        },
      )}
    >
      <span
        class="size-1.5 rounded-full flex-shrink-0"
        style={{ 'background-color': props.color }}
      />
      {props.name}
      <Show when={props.kind === 'new'}>
        <span class="text-xs text-primary">{t('ai-processing.review.tags.new')}</span>
      </Show>
      <Show when={props.kind === 'existing'}>
        <span class="text-xs">{t('ai-processing.review.tags.existing')}</span>
      </Show>
    </button>
  );
};

export const AiProcessingReviewForm: Component<{
  idPrefix: string;
  review: AiProcessingReview;
  onChange: (review: AiProcessingReview) => void;
  document: { name: string; documentDate?: Date; tags: Tag[]; notes?: string };
  suggestion: AiProcessingSuggestion;
  settings: AiProcessingSettings;
  tags: AiProcessingTagLike[];
}> = (props) => {
  const { t, formatDate } = useI18n();
  const [getNewTypeLabel, setNewTypeLabel] = createSignal<string | null>(null);
  const [getNewSenderLabel, setNewSenderLabel] = createSignal<string | null>(null);

  const context = () => ({ document: props.document, settings: props.settings, tags: props.tags });
  const update = (patch: Partial<AiProcessingReview>) =>
    props.onChange(refreshReview({ review: { ...props.review, ...patch }, ...context() }));
  const replace = (review: AiProcessingReview) =>
    props.onChange(refreshReview({ review, ...context() }));
  const getMissingFields = () =>
    getMissingReviewFields({ review: props.review, settings: props.settings, tags: props.tags });
  const isMissing = (field: AiProcessingField) => getMissingFields().includes(field);
  const id = (field: string) => `${props.idPrefix}-${field}`;
  const tagById = (tagId: string) =>
    props.tags.find(({ id: candidateId }) => candidateId === tagId);
  const documentTagIds = () => props.document.tags.map(({ id: tagId }) => tagId);

  const formatIsoDate = (value: string) =>
    formatDate(isoToDate(value), { year: 'numeric', month: '2-digit', day: '2-digit' });

  const getDateHint = () => {
    const { date, dateIsMonthOnly } = props.suggestion;
    const currentDate = toIsoDate(props.document.documentDate);

    if (!date) {
      return t('ai-processing.review.date.none');
    }

    const current =
      currentDate && currentDate !== date
        ? t('ai-processing.review.date.current', { date: formatIsoDate(currentDate) })
        : '';

    if (dateIsMonthOnly) {
      return `${t('ai-processing.review.date.month-only', { month: formatDate(isoToDate(date), { year: 'numeric', month: 'long' }) })}${current}`;
    }

    return current
      ? `${t('ai-processing.review.date.suggested', { date: formatIsoDate(date) })}${current}`
      : null;
  };

  const getTypeTags = () =>
    props.tags.filter(({ name }) => isTypeTag({ name, settings: props.settings }));

  const getTypeValue = () => {
    const { type } = props.review;

    return type.kind === 'none'
      ? ''
      : type.kind === 'tag'
        ? `tag:${type.tagId}`
        : `new:${type.name}`;
  };

  const getReplacedTypeHint = () => {
    const { type } = props.review;
    const replaced = props.document.tags
      .filter(
        ({ id: tagId, name }) =>
          isTypeTag({ name, settings: props.settings }) &&
          !(type.kind === 'tag' && type.tagId === tagId),
      )
      .map(({ name }) => getTypeLabel({ name, settings: props.settings }));

    return replaced.length > 0 && type.kind !== 'none'
      ? t('ai-processing.review.type.replaces', { types: replaced.join(', ') })
      : null;
  };

  const onTypeChange = (value: string) => {
    if (value === '+new') {
      setNewTypeLabel('');
      return;
    }

    if (!value) {
      update({ type: { kind: 'none' } });
    } else if (value.startsWith('tag:')) {
      update({ type: { kind: 'tag', tagId: value.slice(4) } });
    } else {
      update({ type: { kind: 'new', name: value.slice(4) } });
    }
  };

  const confirmNewType = () => {
    replace(
      addNewType({
        review: props.review,
        label: getNewTypeLabel() ?? '',
        settings: props.settings,
        tags: props.tags,
      }),
    );
    setNewTypeLabel(null);
  };

  const hasSenderTags = () => getSenderTagPrefixes({ settings: props.settings }).length > 0;

  const getSenderTags = () =>
    props.tags
      .filter(({ name }) => isSenderTag({ name, settings: props.settings }))
      .toSorted((a, b) => a.name.localeCompare(b.name));

  const getNewSenderNames = () =>
    props.review.newTags
      .filter(({ name }) => isSenderTag({ name, settings: props.settings }))
      .map(({ name }) => name);

  const getSenderValue = () => {
    const sender = getReviewSender({
      review: props.review,
      settings: props.settings,
      tags: props.tags,
    });

    return sender.kind === 'none'
      ? ''
      : sender.kind === 'tag'
        ? `tag:${sender.tagId}`
        : `new:${sender.name}`;
  };

  const onSenderChange = (value: string) => {
    if (value === '+new') {
      setNewSenderLabel('');
      return;
    }

    replace(
      setReviewSender({
        review: props.review,
        sender: !value
          ? { kind: 'none' }
          : value.startsWith('tag:')
            ? { kind: 'tag', tagId: value.slice(4) }
            : { kind: 'new', name: value.slice(4) },
        settings: props.settings,
        tags: props.tags,
      }),
    );
  };

  const confirmNewSender = () => {
    replace(
      addNewSender({
        review: props.review,
        label: getNewSenderLabel() ?? '',
        settings: props.settings,
        tags: props.tags,
      }),
    );
    setNewSenderLabel(null);
  };

  // A sender tag selected by hand becomes the sender, like a choice in the sender field
  const selectTag = (tagId: string, isSelected: boolean) => {
    const tag = tagById(tagId);

    replace(
      isSelected && tag && isSenderTag({ name: tag.name, settings: props.settings })
        ? setReviewSender({
            review: props.review,
            sender: { kind: 'tag', tagId },
            settings: props.settings,
            tags: props.tags,
          })
        : toggleReviewTag({ review: props.review, tagId, isSelected }),
    );
  };

  const selectNewTag = (name: string, isSelected: boolean) =>
    replace(
      isSelected && isSenderTag({ name, settings: props.settings })
        ? setReviewSender({
            review: props.review,
            sender: { kind: 'new', name },
            settings: props.settings,
            tags: props.tags,
          })
        : toggleReviewNewTag({ review: props.review, name, isSelected }),
    );

  const getAddableTags = () =>
    props.tags
      .filter(
        ({ id: tagId, name }) =>
          !props.review.tagIds.includes(tagId) &&
          !isTypeTag({ name, settings: props.settings }) &&
          !isIgnoredTag({ name, settings: props.settings }),
      )
      .toSorted((a, b) => a.name.localeCompare(b.name));

  return (
    <div class="flex flex-col gap-4">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <ReviewField
          label={t('ai-processing.fields.date')}
          for={id('date')}
          isMissing={isMissing('date')}
          hint={getDateHint()}
        >
          <input
            id={id('date')}
            type="date"
            class={aiProcessingInputClass}
            value={props.review.date}
            onInput={(event) => update({ date: event.currentTarget.value })}
          />
        </ReviewField>

        <Show when={props.settings.typeTagPrefix}>
          <ReviewField
            label={t('ai-processing.fields.type')}
            for={id('type')}
            isMissing={isMissing('type')}
            hint={getReplacedTypeHint()}
          >
            <Show
              when={getNewTypeLabel() === null}
              fallback={
                <div class="flex gap-2">
                  <input
                    id={id('type')}
                    class={aiProcessingInputClass}
                    placeholder={t('ai-processing.review.type.new-placeholder')}
                    value={getNewTypeLabel() ?? ''}
                    onInput={(event) => setNewTypeLabel(event.currentTarget.value)}
                    onKeyDown={(event) => event.key === 'Enter' && confirmNewType()}
                  />
                  <Button size="sm" class="h-9" onClick={confirmNewType}>
                    {t('ai-processing.review.type.new-confirm')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    class="h-9"
                    onClick={() => setNewTypeLabel(null)}
                  >
                    {t('ai-processing.review.cancel')}
                  </Button>
                </div>
              }
            >
              <select
                id={id('type')}
                class={aiProcessingInputClass}
                value={getTypeValue()}
                onChange={(event) => onTypeChange(event.currentTarget.value)}
              >
                <option value="">{t('ai-processing.review.type.none')}</option>
                <For each={getTypeTags()}>
                  {(tag) => (
                    <option value={`tag:${tag.id}`}>
                      {getTypeLabel({ name: tag.name, settings: props.settings })}
                    </option>
                  )}
                </For>
                <For each={props.review.newTypeNames}>
                  {(name) => (
                    <option value={`new:${name}`}>
                      {t('ai-processing.review.type.new-option', {
                        type: getTypeLabel({ name, settings: props.settings }),
                      })}
                    </option>
                  )}
                </For>
                <option value="+new">{t('ai-processing.review.type.add')}</option>
              </select>
            </Show>
          </ReviewField>
        </Show>

        <ReviewField
          label={t('ai-processing.fields.sender')}
          for={id('sender')}
          isMissing={isMissing('sender')}
          hint={hasSenderTags() ? t('ai-processing.review.sender.hint') : null}
        >
          <Show
            when={hasSenderTags()}
            fallback={
              <input
                id={id('sender')}
                class={aiProcessingInputClass}
                value={props.review.sender}
                onInput={(event) => update({ sender: event.currentTarget.value })}
              />
            }
          >
            <Show
              when={getNewSenderLabel() === null}
              fallback={
                <div class="flex gap-2">
                  <input
                    id={id('sender')}
                    class={aiProcessingInputClass}
                    placeholder={t('ai-processing.review.sender.new-placeholder')}
                    value={getNewSenderLabel() ?? ''}
                    onInput={(event) => setNewSenderLabel(event.currentTarget.value)}
                    onKeyDown={(event) => event.key === 'Enter' && confirmNewSender()}
                  />
                  <Button size="sm" class="h-9" onClick={confirmNewSender}>
                    {t('ai-processing.review.type.new-confirm')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    class="h-9"
                    onClick={() => setNewSenderLabel(null)}
                  >
                    {t('ai-processing.review.cancel')}
                  </Button>
                </div>
              }
            >
              <select
                id={id('sender')}
                class={aiProcessingInputClass}
                value={getSenderValue()}
                onChange={(event) => onSenderChange(event.currentTarget.value)}
              >
                <option value="">{t('ai-processing.review.sender.none')}</option>
                <For each={getSenderTags()}>
                  {(tag) => <option value={`tag:${tag.id}`}>{tag.name}</option>}
                </For>
                <For each={getNewSenderNames()}>
                  {(name) => (
                    <option value={`new:${name}`}>
                      {t('ai-processing.review.sender.new-option', { sender: name })}
                    </option>
                  )}
                </For>
                <option value="+new">{t('ai-processing.review.sender.add')}</option>
              </select>
            </Show>
          </Show>
        </ReviewField>

        <ReviewField
          label={t('ai-processing.fields.subject')}
          for={id('subject')}
          isMissing={isMissing('subject')}
        >
          <input
            id={id('subject')}
            class={aiProcessingInputClass}
            maxLength={AI_PROCESSING_MAX_SUBJECT_LENGTH}
            value={props.review.subject}
            onInput={(event) => update({ subject: event.currentTarget.value })}
          />
        </ReviewField>

        <Show when={props.settings.whoTagPrefixes.length > 0}>
          <ReviewField
            label={t('ai-processing.fields.who')}
            for={id('who')}
            isMissing={isMissing('who')}
            hint={t('ai-processing.review.who.hint')}
          >
            <input
              id={id('who')}
              class={aiProcessingInputClass}
              value={props.review.who}
              onInput={(event) => update({ who: event.currentTarget.value, isWhoEdited: true })}
            />
          </ReviewField>
        </Show>

        <ReviewField
          label={t('ai-processing.fields.name')}
          for={id('name')}
          isMissing={isMissing('name')}
          isWide
        >
          <input
            id={id('name')}
            class={aiProcessingInputClass}
            maxLength={DOCUMENT_NAME_MAX_LENGTH}
            value={props.review.name}
            onInput={(event) => update({ name: event.currentTarget.value, isNameEdited: true })}
          />
        </ReviewField>

        <Show when={props.settings.summaryToNotes}>
          <ReviewField
            label={t('ai-processing.review.summary')}
            for={id('summary')}
            isWide
            hint={props.document.notes?.trim() ? t('ai-processing.review.summary.appended') : null}
          >
            <textarea
              id={id('summary')}
              rows={3}
              maxLength={DOCUMENT_NOTES_MAX_LENGTH}
              class="flex min-h-[60px] w-full rounded-md border border-input bg-inherit px-3 py-2 text-sm focus-visible:(outline-none ring-1.5 ring-ring)"
              value={props.review.summary}
              onInput={(event) => update({ summary: event.currentTarget.value })}
            />
          </ReviewField>
        </Show>
      </div>

      <div class="flex flex-col gap-2">
        <span class={cn('text-sm font-medium', { 'text-destructive': isMissing('who') })}>
          {t('ai-processing.review.tags')}
        </span>
        <div class="flex flex-wrap gap-2 items-center">
          <For each={props.review.tagIds}>
            {(tagId) => (
              <Show when={tagById(tagId)}>
                {(getTag) => (
                  <ReviewTagChip
                    name={getTag().name}
                    color={getTag().color}
                    description={getTag().description}
                    kind={documentTagIds().includes(tagId) ? 'existing' : 'suggested'}
                    isSelected={props.review.selectedTagIds.includes(tagId)}
                    onToggle={(isSelected) => selectTag(tagId, isSelected)}
                  />
                )}
              </Show>
            )}
          </For>
          <For each={props.review.newTags}>
            {(newTag) => (
              <ReviewTagChip
                name={newTag.name}
                color={newTag.color}
                description={newTag.description}
                kind="new"
                isSelected={newTag.isSelected}
                onToggle={(isSelected) => selectNewTag(newTag.name, isSelected)}
              />
            )}
          </For>
          <Show when={getAddableTags().length > 0}>
            <select
              aria-label={t('ai-processing.review.tags.add')}
              class={cn(aiProcessingInputClass, 'w-auto h-8')}
              value=""
              onChange={(event) => {
                const tagId = event.currentTarget.value;
                event.currentTarget.value = '';

                if (tagId) {
                  selectTag(tagId, true);
                }
              }}
            >
              <option value="">{t('ai-processing.review.tags.add')}</option>
              <For each={getAddableTags()}>
                {(tag) => <option value={tag.id}>{tag.name}</option>}
              </For>
            </select>
          </Show>
        </div>
      </div>
    </div>
  );
};

export const AiProcessingReviewActions: Component<{
  missingFields: AiProcessingField[];
  isApplying: boolean;
  isDismissing: boolean;
  onApply: () => void;
  onDismiss: () => void;
}> = (props) => {
  const { t } = useI18n();
  const { getFieldLabel } = useAiProcessingFieldLabels();

  return (
    <div class="flex flex-wrap items-center gap-2 justify-end">
      <Show when={props.missingFields.length > 0}>
        <span class="text-sm text-destructive mr-auto">
          {t('ai-processing.review.missing', {
            fields: props.missingFields.map(getFieldLabel).join(', '),
          })}
        </span>
      </Show>
      <Button variant="outline" size="sm" onClick={props.onDismiss} isLoading={props.isDismissing}>
        <div class="i-tabler-x size-4 mr-1" />
        {t('ai-processing.review.dismiss')}
      </Button>
      <Button
        size="sm"
        onClick={props.onApply}
        isLoading={props.isApplying}
        disabled={props.missingFields.length > 0}
      >
        <div class="i-tabler-check size-4 mr-1" />
        {t('ai-processing.review.apply')}
      </Button>
    </div>
  );
};
