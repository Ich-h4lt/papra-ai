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

export function getSenderTagPrefixes({ settings }: { settings: AiProcessingSettings }) {
  return settings.senderTagPrefixes ?? [];
}

export function isSenderTag({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  return getSenderTagPrefixes({ settings }).some((prefix) => startsWithPrefix({ name, prefix }));
}

// "Company: ACME" -> "ACME"
export function getSenderLabel({
  name,
  settings,
}: {
  name: string;
  settings: AiProcessingSettings;
}) {
  const prefix = getSenderTagPrefixes({ settings }).find((p) =>
    startsWithPrefix({ name, prefix: p }),
  );

  return (prefix ? name.slice(prefix.length) : name).trim();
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
  // With sender tag prefixes: the sender shown in the sender field, further sender tags stay tags
  mainSender: AiProcessingReviewSender;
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
  const parts = names.map((tagName) => getWhoNamePart({ tagName, settings }));
  const wordsOf = (part: string) => new Set(part.toLowerCase().split(' ').filter(Boolean));

  // A person also named in a selected group is left out: "Jane" and "Jane John" give "Jane John"
  return parts
    .filter((part) => {
      const words = wordsOf(part);

      return !parts.some((other) => {
        const otherWords = wordsOf(other);

        return otherWords.size > words.size && [...words].every((word) => otherWords.has(word));
      });
    })
    .filter((part, index, all) => all.indexOf(part) === index)
    .join(' ');
}

export type AiProcessingReviewSender =
  | { kind: 'none' }
  | { kind: 'tag'; tagId: string }
  | { kind: 'new'; name: string };

function isSelectedSender({
  review,
  sender,
}: {
  review: AiProcessingReview;
  sender: AiProcessingReviewSender;
}) {
  if (sender.kind === 'tag') {
    return review.selectedTagIds.includes(sender.tagId);
  }

  if (sender.kind === 'new') {
    return review.newTags.some(({ name, isSelected }) => isSelected && name === sender.name);
  }

  return false;
}

// With sender tag prefixes, the sender is the main sender (from the suggestion or the sender
// field) while it is selected; otherwise the first selected sender tag (existing tags first,
// then new ones). Further sender tags are only tags.
export function getReviewSender({
  review,
  settings,
  tags,
}: { review: AiProcessingReview } & Omit<ReviewContext, 'document'>): AiProcessingReviewSender {
  if (isSelectedSender({ review, sender: review.mainSender })) {
    return review.mainSender;
  }

  const tagId = review.selectedTagIds.find((id) => {
    const tag = tags.find((candidate) => candidate.id === id);

    return tag ? isSenderTag({ name: tag.name, settings }) : false;
  });

  if (tagId) {
    return { kind: 'tag', tagId };
  }

  const newSender = review.newTags.find(
    ({ isSelected, name }) => isSelected && isSenderTag({ name, settings }),
  );

  return newSender ? { kind: 'new', name: newSender.name } : { kind: 'none' };
}

function getReviewSenderText({
  review,
  settings,
  tags,
}: { review: AiProcessingReview } & Omit<ReviewContext, 'document'>) {
  if (getSenderTagPrefixes({ settings }).length === 0) {
    return review.sender;
  }

  const sender = getReviewSender({ review, settings, tags });

  if (sender.kind === 'none') {
    return '';
  }

  const name =
    sender.kind === 'new' ? sender.name : (tags.find(({ id }) => id === sender.tagId)?.name ?? '');

  return getSenderLabel({ name, settings });
}

// Choosing a sender in the sender field replaces the main sender (the previous one is
// deselected), further sender tags stay selected. "No sender" deselects all sender tags.
export function setReviewSender({
  review,
  sender,
  settings,
  tags,
}: { review: AiProcessingReview; sender: AiProcessingReviewSender } & Omit<
  ReviewContext,
  'document'
>): AiProcessingReview {
  const isSenderTagId = (id: string) => {
    const tag = tags.find((candidate) => candidate.id === id);

    return tag ? isSenderTag({ name: tag.name, settings }) : false;
  };
  if (sender.kind === 'none') {
    return {
      ...review,
      mainSender: sender,
      selectedTagIds: review.selectedTagIds.filter((id) => !isSenderTagId(id)),
      newTags: review.newTags.map((tag) =>
        isSenderTag({ name: tag.name, settings }) ? { ...tag, isSelected: false } : tag,
      ),
    };
  }

  const previous = getReviewSender({ review, settings, tags });
  const withoutPrevious: AiProcessingReview = {
    ...review,
    selectedTagIds:
      previous.kind === 'tag'
        ? review.selectedTagIds.filter((id) => id !== previous.tagId)
        : review.selectedTagIds,
    newTags:
      previous.kind === 'new'
        ? review.newTags.map((tag) =>
            tag.name === previous.name ? { ...tag, isSelected: false } : tag,
          )
        : review.newTags,
  };

  if (sender.kind === 'tag') {
    return {
      ...withoutPrevious,
      mainSender: sender,
      tagIds: review.tagIds.includes(sender.tagId)
        ? review.tagIds
        : [...review.tagIds, sender.tagId],
      selectedTagIds: [
        ...withoutPrevious.selectedTagIds.filter((id) => id !== sender.tagId),
        sender.tagId,
      ],
    };
  }

  const newTags = withoutPrevious.newTags.map((tag) =>
    tag.name === sender.name ? { ...tag, isSelected: true } : tag,
  );

  if (!newTags.some(({ name }) => name === sender.name)) {
    newTags.push({
      name: sender.name,
      description: '',
      color: getColorForNewTag({ name: sender.name, tags }),
      isSelected: true,
    });
  }

  return { ...withoutPrevious, mainSender: sender, newTags };
}

// A new sender typed by hand: "ACME" gets the first sender prefix, "Authority: Town hall" keeps its own
export function addNewSender({
  review,
  label,
  settings,
  tags,
}: { review: AiProcessingReview; label: string } & Omit<
  ReviewContext,
  'document'
>): AiProcessingReview {
  const cleanedLabel = label.replace(/\s+/g, ' ').trim();
  const prefixes = getSenderTagPrefixes({ settings });

  if (!cleanedLabel || prefixes.length === 0) {
    return review;
  }

  const prefix =
    prefixes.find((p) => startsWithPrefix({ name: cleanedLabel, prefix: p })) ?? prefixes[0] ?? '';
  const senderLabel = getSenderLabel({ name: cleanedLabel, settings });

  if (!senderLabel) {
    return review;
  }

  const name = `${prefix}${senderLabel}`;
  const existingTag = tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
  const existingNewTag = review.newTags.find(
    (tag) => tag.name.toLowerCase() === name.toLowerCase(),
  );

  return setReviewSender({
    review,
    sender: existingTag
      ? { kind: 'tag', tagId: existingTag.id }
      : { kind: 'new', name: existingNewTag?.name ?? name },
    settings,
    tags,
  });
}

// Who and name follow the other fields until they are edited by hand
export function refreshReview({
  review,
  document,
  settings,
  tags,
}: { review: AiProcessingReview } & ReviewContext): AiProcessingReview {
  const who = review.isWhoEdited ? review.who : getSelectedWhoText({ review, settings, tags });
  const sender = getReviewSenderText({ review, settings, tags });
  const name = review.isNameEdited
    ? review.name
    : (buildDocumentName({
        template: settings.nameTemplate,
        currentName: document.name,
        values: {
          date: review.date || null,
          sender,
          type: getReviewTypeName({ review, settings, tags }),
          subject: review.subject,
          who,
        },
      }) ?? document.name);

  return { ...review, sender, who, name };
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
    ...(suggestion.senderTagId ? [suggestion.senderTagId] : []),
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

  const suggestedNewSender = suggestion.newTags.find(
    ({ name }) =>
      isSenderTag({ name, settings }) &&
      getSenderLabel({ name, settings }).toLowerCase() === suggestion.sender.trim().toLowerCase(),
  );
  const mainSender: AiProcessingReviewSender = suggestion.senderTagId
    ? { kind: 'tag', tagId: suggestion.senderTagId }
    : suggestedNewSender
      ? { kind: 'new', name: suggestedNewSender.name }
      : { kind: 'none' };

  const review: AiProcessingReview = {
    date: suggestion.date ?? toIsoDate(document.documentDate),
    type,
    newTypeNames,
    sender: suggestion.sender,
    mainSender,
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
    sender:
      getSenderTagPrefixes({ settings }).length > 0
        ? getReviewSender({ review, settings, tags }).kind !== 'none'
        : Boolean(review.sender.trim()),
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

// The first values of an overview line; the rest is counted until the line is expanded
export function getTopValues({
  counts,
  top = AI_PROCESSING_OVERVIEW_TOP,
  isExpanded = false,
}: {
  counts: [string, number][];
  top?: number;
  isExpanded?: boolean;
}) {
  const shown = isExpanded ? counts : counts.slice(0, top);

  return {
    text: shown.map(([value, count]) => `${value} ${count}`).join(' · '),
    hiddenCount: counts.length - shown.length,
    canCollapse: isExpanded && counts.length > top,
  };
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
