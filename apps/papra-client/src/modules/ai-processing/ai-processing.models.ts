import type {
  AiProcessingApplyRequest,
  AiProcessingDocument,
  AiProcessingField,
  AiProcessingNewTag,
  AiProcessingSettings,
  AiProcessingSuggestion,
  AiProcessingTagLike,
} from './ai-processing.types';
import {
  AI_PROCESSING_OVERVIEW_TOP,
  DEFAULT_NEW_TAG_COLOR,
  DOCUMENT_NAME_MAX_LENGTH,
} from './ai-processing.constants';

// ---------------------------------------------------------------------------
// Tags and prefixes (same rules as the server)

function startsWithPrefix({ name, prefix }: { name: string; prefix: string }) {
  return name.toLowerCase().startsWith(prefix.toLowerCase());
}

export function isTypeTag({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  return (
    Boolean(settings.typeTagPrefix) &&
    startsWithPrefix({ name, prefix: settings.typeTagPrefix ?? '' })
  );
}

export function isWhoTag({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  return settings.whoTagPrefixes.some((prefix) => startsWithPrefix({ name, prefix }));
}

export function isIgnoredTag({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  return settings.ignoredTagPrefixes.some((prefix) => startsWithPrefix({ name, prefix }));
}

export function getTypeLabel({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  const prefix = settings.typeTagPrefix ?? '';

  return prefix && startsWithPrefix({ name, prefix }) ? name.slice(prefix.length).trim() : name;
}

// "Person: Jane" -> "Jane", "Group: Jane & John" -> "Jane John"
export function getWhoNamePart({
  tagName,
  settings,
}: {
  tagName: string;
  settings: AiProcessingSettings;
}) {
  const prefix = settings.whoTagPrefixes.find((p) =>
    startsWithPrefix({ name: tagName, prefix: p }),
  );
  const name = prefix ? tagName.slice(prefix.length) : tagName;

  return name
    .replace(/\s*(?:,|&|\+|\band\b|\bund\b)\s*/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getNamePrefix({ name }: { name: string }) {
  const match = /^([^:]{1,30}):\s/u.exec(name);

  return match ? `${match[1]}: ` : null;
}

export function getColorForNewTag({ name, tags }: { name: string; tags: AiProcessingTagLike[] }) {
  const prefix = getNamePrefix({ name });
  const samePrefixTag = prefix
    ? tags.find((tag) => startsWithPrefix({ name: tag.name, prefix }))
    : undefined;

  return samePrefixTag?.color.toUpperCase() ?? DEFAULT_NEW_TAG_COLOR;
}

// ---------------------------------------------------------------------------
// Document name (same rules as the server)

// eslint-disable-next-line no-control-regex
const FORBIDDEN_NAME_CHARACTERS = /[\\/:*?"<>|\u0000-\u001F\u007F]/g;

export function toNamePart({ value }: { value: string }) {
  return value
    .normalize('NFC')
    .replace(FORBIDDEN_NAME_CHARACTERS, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
}

export function getFileExtension({ name }: { name: string }) {
  return /\.[a-z0-9]{1,6}$/i.exec(name)?.[0]?.toLowerCase() ?? '';
}

export function buildDocumentName({
  template,
  currentName,
  values,
}: {
  template: string | null;
  currentName: string;
  values: { date: string | null; sender: string; type: string; subject: string; who: string };
}): string | null {
  if (!template) {
    return null;
  }

  const parts: Record<string, string> = {
    date: values.date ? values.date.replaceAll('-', '') : '',
    sender: toNamePart({ value: values.sender }),
    type: toNamePart({ value: values.type }),
    subject: toNamePart({ value: values.subject }),
    who: toNamePart({ value: values.who }),
  };

  if (Object.values(parts).every((part) => !part)) {
    return null;
  }

  const baseName = template
    .replace(/\{([a-z]+)\}/g, (_match, placeholder: string) => parts[placeholder] ?? '')
    .replace(FORBIDDEN_NAME_CHARACTERS, '')
    .replace(/([\s\-_.])\1+/g, '$1')
    .replace(/^[\s\-_.]+|[\s\-_.]+$/g, '');

  if (!baseName) {
    return null;
  }

  const extension = getFileExtension({ name: currentName });

  return baseName.slice(0, DOCUMENT_NAME_MAX_LENGTH - extension.length) + extension;
}

// ---------------------------------------------------------------------------
// Dates

export function toIsoDate(date: Date | null | undefined): string {
  if (!date || Number.isNaN(date.getTime())) {
    return '';
  }

  const pad = (value: number) => String(value).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// ---------------------------------------------------------------------------
// Review of one suggestion

export type AiProcessingReviewType =
  | { kind: 'none' }
  | { kind: 'tag'; tagId: string }
  | { kind: 'new'; name: string };

export type AiProcessingReviewNewTag = AiProcessingNewTag & { isSelected: boolean };

export type AiProcessingReview = {
  date: string;
  type: AiProcessingReviewType;
  newTypeNames: string[];
  sender: string;
  subject: string;
  who: string;
  name: string;
  summary: string;
  // Tags shown as chips (no type tags, no ignored tags), in display order
  tagIds: string[];
  selectedTagIds: string[];
  newTags: AiProcessingReviewNewTag[];
  isNameEdited: boolean;
  isWhoEdited: boolean;
};

type ReviewDocument = Pick<AiProcessingDocument, 'name' | 'documentDate' | 'tags'>;

type ReviewContext = {
  document: ReviewDocument;
  settings: AiProcessingSettings;
  tags: AiProcessingTagLike[];
};

function isChipTag({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  return !isTypeTag({ name, settings }) && !isIgnoredTag({ name, settings });
}

export function getReviewTypeName({
  review,
  settings,
  tags,
}: { review: AiProcessingReview } & Omit<ReviewContext, 'document'>) {
  if (review.type.kind === 'none') {
    return '';
  }

  if (review.type.kind === 'new') {
    return getTypeLabel({ name: review.type.name, settings });
  }

  const { tagId } = review.type;
  const tag = tags.find(({ id }) => id === tagId);

  return tag ? getTypeLabel({ name: tag.name, settings }) : '';
}

function getSelectedWhoText({
  review,
  settings,
  tags,
}: { review: AiProcessingReview } & Omit<ReviewContext, 'document'>) {
  const names = [
    ...review.selectedTagIds.map((id) => tags.find((tag) => tag.id === id)?.name ?? ''),
    ...review.newTags.filter(({ isSelected }) => isSelected).map(({ name }) => name),
  ].filter((name) => name && isWhoTag({ name, settings }));

  return names.map((tagName) => getWhoNamePart({ tagName, settings })).join(' ');
}

// Who and name follow the other fields until they are edited by hand
export function refreshReview({
  review,
  document,
  settings,
  tags,
}: { review: AiProcessingReview } & ReviewContext): AiProcessingReview {
  const who = review.isWhoEdited ? review.who : getSelectedWhoText({ review, settings, tags });
  const name = review.isNameEdited
    ? review.name
    : (buildDocumentName({
        template: settings.nameTemplate,
        currentName: document.name,
        values: {
          date: review.date || null,
          sender: review.sender,
          type: getReviewTypeName({ review, settings, tags }),
          subject: review.subject,
          who,
        },
      }) ?? document.name);

  return { ...review, who, name };
}

export function createReview({
  suggestion,
  document,
  settings,
  tags,
}: { suggestion: AiProcessingSuggestion } & ReviewContext): AiProcessingReview {
  const documentTags = document.tags ?? [];
  const documentChipTagIds = documentTags
    .filter(({ name }) => isChipTag({ name, settings }))
    .map(({ id }) => id);
  const tagsById = new Map(tags.map((tag) => [tag.id, tag]));
  const suggestedTagIds = [
    ...suggestion.tagIds,
    ...(suggestion.whoTagId ? [suggestion.whoTagId] : []),
  ].filter((id) => {
    const tag = tagsById.get(id);

    return tag && isChipTag({ name: tag.name, settings });
  });
  const tagIds = [...new Set([...documentChipTagIds, ...suggestedTagIds])];

  const newTypeNames = suggestion.newTags
    .filter(({ name }) => isTypeTag({ name, settings }))
    .map(({ name }) => name);
  const currentTypeTag = documentTags.find(({ name }) => isTypeTag({ name, settings }));
  const type: AiProcessingReviewType = suggestion.typeTagId
    ? { kind: 'tag', tagId: suggestion.typeTagId }
    : newTypeNames[0]
      ? { kind: 'new', name: newTypeNames[0] }
      : currentTypeTag
        ? { kind: 'tag', tagId: currentTypeTag.id }
        : { kind: 'none' };

  const review: AiProcessingReview = {
    date: suggestion.date ?? toIsoDate(document.documentDate),
    type,
    newTypeNames,
    sender: suggestion.sender,
    subject: suggestion.subject,
    who: '',
    name: document.name,
    summary: suggestion.summary,
    tagIds,
    selectedTagIds: tagIds,
    newTags: suggestion.newTags
      .filter(({ name }) => !isTypeTag({ name, settings }))
      .map((tag) => ({ ...tag, isSelected: true })),
    isNameEdited: false,
    isWhoEdited: false,
  };

  return refreshReview({ review, document, settings, tags });
}

export function addNewType({
  review,
  label,
  settings,
  tags,
}: { review: AiProcessingReview; label: string } & Omit<
  ReviewContext,
  'document'
>): AiProcessingReview {
  const cleanedLabel = label.replace(/\s+/g, ' ').trim();

  if (!cleanedLabel || !settings.typeTagPrefix) {
    return review;
  }

  const name = `${settings.typeTagPrefix}${cleanedLabel}`;
  const existingTag = tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());

  if (existingTag) {
    return { ...review, type: { kind: 'tag', tagId: existingTag.id } };
  }

  const existingNewName = review.newTypeNames.find(
    (typeName) => typeName.toLowerCase() === name.toLowerCase(),
  );

  return {
    ...review,
    type: { kind: 'new', name: existingNewName ?? name },
    newTypeNames: existingNewName ? review.newTypeNames : [...review.newTypeNames, name],
  };
}

export function getMissingReviewFields({
  review,
  settings,
  tags,
}: { review: AiProcessingReview } & Omit<ReviewContext, 'document'>): AiProcessingField[] {
  const hasWhoTag =
    review.selectedTagIds.some((id) => {
      const tag = tags.find((t) => t.id === id);

      return tag ? isWhoTag({ name: tag.name, settings }) : false;
    }) || review.newTags.some(({ isSelected, name }) => isSelected && isWhoTag({ name, settings }));

  const presentFields: Record<AiProcessingField, boolean> = {
    date: Boolean(review.date),
    type: !settings.typeTagPrefix || review.type.kind !== 'none',
    sender: Boolean(review.sender.trim()),
    subject: Boolean(review.subject.trim()),
    who: settings.whoTagPrefixes.length === 0 || hasWhoTag,
    name: Boolean(review.name.trim()),
  };

  return settings.requiredFields.filter((field) => !presentFields[field]);
}

export function buildApplyRequest({
  review,
  document,
  settings,
  tags,
}: { review: AiProcessingReview } & ReviewContext): AiProcessingApplyRequest {
  const documentTagIds = (document.tags ?? []).map(({ id }) => id);
  const name = review.name.trim();
  const currentDate = toIsoDate(document.documentDate);
  const typeTagIds = review.type.kind === 'tag' ? [review.type.tagId] : [];

  const newTags: AiProcessingNewTag[] = review.newTags
    .filter(({ isSelected }) => isSelected)
    .map(({ name: tagName, description, color }) => ({ name: tagName, description, color }));

  if (review.type.kind === 'new') {
    newTags.unshift({
      name: review.type.name,
      description: '',
      color: getColorForNewTag({ name: review.type.name, tags }),
    });
  }

  return {
    ...(name && name !== document.name ? { name } : {}),
    ...(review.date !== currentDate ? { documentDate: review.date || null } : {}),
    addTagIds: [...review.selectedTagIds, ...typeTagIds].filter(
      (id, index, ids) => !documentTagIds.includes(id) && ids.indexOf(id) === index,
    ),
    removeTagIds: review.tagIds.filter(
      (id) => documentTagIds.includes(id) && !review.selectedTagIds.includes(id),
    ),
    newTags,
    ...(settings.summaryToNotes && review.summary.trim() ? { summary: review.summary.trim() } : {}),
  };
}

// ---------------------------------------------------------------------------
// Overview of the suggestions on the current page

export type AiProcessingOverviewRow = {
  document: ReviewDocument;
  status: string | null;
  review: AiProcessingReview | null;
  suggestion: AiProcessingSuggestion | null;
  modelId: string | null;
  reasoningEffort: string | null;
  durationMs: number | null;
};

export function countValues(values: string[]) {
  const counts = new Map<string, number>();

  for (const value of values) {
    const key = value.trim();

    if (key) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function formatTopValues({
  counts,
  top = AI_PROCESSING_OVERVIEW_TOP,
  moreLabel,
}: {
  counts: [string, number][];
  top?: number;
  moreLabel: (count: number) => string;
}) {
  const parts = counts.slice(0, top).map(([value, count]) => `${value} ${count}`);

  if (counts.length > top) {
    parts.push(moreLabel(counts.length - top));
  }

  return parts.join(' · ');
}

export function computeOverview({
  rows,
  settings,
  tags,
}: { rows: AiProcessingOverviewRow[] } & Omit<ReviewContext, 'document'>) {
  const reviewed = rows.filter(
    (
      row,
    ): row is AiProcessingOverviewRow & {
      review: AiProcessingReview;
      suggestion: AiProcessingSuggestion;
    } => Boolean(row.review && row.suggestion && row.status === 'ready'),
  );
  const tagName = (id: string) => tags.find((tag) => tag.id === id)?.name ?? '';
  const date = { detected: 0, monthOnly: 0, missing: 0, differing: 0 };

  for (const { review, suggestion, document } of reviewed) {
    if (!review.date) {
      date.missing += 1;
    } else if (suggestion.dateIsMonthOnly && review.date === suggestion.date) {
      date.monthOnly += 1;
    } else {
      date.detected += 1;
    }

    const currentDate = toIsoDate(document.documentDate);

    if (currentDate && suggestion.date && currentDate !== suggestion.date) {
      date.differing += 1;
    }
  }

  const durations = reviewed
    .map(({ durationMs }) => durationMs)
    .filter((value): value is number => typeof value === 'number');

  return {
    documentsCount: rows.length,
    readyCount: reviewed.length,
    failedCount: rows.filter(({ status }) => status === 'failed').length,
    runningCount: rows.filter(({ status }) => status === 'queued' || status === 'running').length,
    appliedCount: rows.filter(({ status }) => status === 'applied').length,
    missingFieldsCount: reviewed.filter(
      ({ review }) => getMissingReviewFields({ review, settings, tags }).length > 0,
    ).length,
    date,
    senders: countValues(reviewed.map(({ review }) => review.sender)),
    types: countValues(reviewed.map(({ review }) => getReviewTypeName({ review, settings, tags }))),
    who: countValues(reviewed.map(({ review }) => review.who)),
    newTags: countValues(
      reviewed.flatMap(({ review }) =>
        review.newTags.filter(({ isSelected }) => isSelected).map(({ name }) => name),
      ),
    ),
    tags: countValues(reviewed.flatMap(({ review }) => review.selectedTagIds.map(tagName))),
    models: countValues(
      reviewed.map(({ modelId, reasoningEffort }) =>
        modelId
          ? `${modelId.split('/').pop()}${reasoningEffort ? ` (${reasoningEffort})` : ''}`
          : '',
      ),
    ),
    averageDurationMs: durations.length
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : null,
  };
}

export function isPendingStatus(status: string | null | undefined) {
  return status === 'queued' || status === 'running';
}

export function toggleReviewTag({
  review,
  tagId,
  isSelected,
}: {
  review: AiProcessingReview;
  tagId: string;
  isSelected: boolean;
}): AiProcessingReview {
  const selectedTagIds = review.selectedTagIds.filter((id) => id !== tagId);

  return {
    ...review,
    tagIds: review.tagIds.includes(tagId) ? review.tagIds : [...review.tagIds, tagId],
    selectedTagIds: isSelected ? [...selectedTagIds, tagId] : selectedTagIds,
  };
}

export function toggleReviewNewTag({
  review,
  name,
  isSelected,
}: {
  review: AiProcessingReview;
  name: string;
  isSelected: boolean;
}): AiProcessingReview {
  return {
    ...review,
    newTags: review.newTags.map((tag) => (tag.name === name ? { ...tag, isSelected } : tag)),
  };
}

// ---------------------------------------------------------------------------
// Settings form

// "Type:" and "Type: " both become "Type: ", so new tags are named like the existing ones
export function normalizeTagPrefix({ prefix }: { prefix: string }) {
  const trimmed = prefix.trim();

  return trimmed.endsWith(':') ? `${trimmed} ` : trimmed;
}

export function parseTagPrefixes({ value }: { value: string }) {
  return [
    ...new Set(
      value
        .split(/[\n,]/)
        .map((prefix) => normalizeTagPrefix({ prefix }))
        .filter(Boolean),
    ),
  ];
}

export function formatTagPrefixes({ prefixes }: { prefixes: string[] }) {
  return prefixes.map((prefix) => prefix.trim()).join(', ');
}
