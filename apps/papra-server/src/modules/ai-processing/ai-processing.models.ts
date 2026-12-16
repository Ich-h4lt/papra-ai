import * as v from 'valibot';
import type { AiProcessingField } from './ai-processing.constants';
import {
  AI_PROCESSING_FIELDS_LIST,
  AI_PROCESSING_MAX_ADDITIONAL_SENDERS,
  AI_PROCESSING_MAX_NEW_TAGS,
  AI_PROCESSING_MAX_SENDER_LENGTH,
  AI_PROCESSING_MAX_SUBJECT_LENGTH,
  AI_PROCESSING_MAX_SUMMARY_LENGTH,
  AI_PROCESSING_MAX_TYPE_LENGTH,
  DEFAULT_NEW_TAG_COLOR,
  DOCUMENT_NOTES_MAX_LENGTH,
  NOTES_SUMMARY_SEPARATOR,
} from './ai-processing.constants';
import type {
  AiProcessingNewTag,
  AiProcessingSettings,
  AiProcessingSuggestion,
  AiProcessingTag,
} from './ai-processing.types';

const TAG_NAME_MAX_LENGTH = 64;
const TAG_DESCRIPTION_MAX_LENGTH = 256;
const DOCUMENT_NAME_MAX_LENGTH = 255;

export const DEFAULT_AI_PROCESSING_PROMPT = `You file the documents of a personal document archive.

Rules:
- date: the issue date of the document (e.g. invoice date, letter date, notice date), taken from the document text only, never from the file name. Not due dates, delivery dates, service periods or birth dates. If the document only gives a month and a year as issue date, use the first day of that month and set dateIsMonthOnly to true, otherwise false. No issue date in the text: null.
- sender: short name of the sender or issuer, without legal form (e.g. "ACME" for "ACME Corporation Inc."). Unknown: "".
- type: the kind of document, one word in singular (e.g. Invoice, Reminder, Contract, Notice, Statement, Policy). If one of the existing types fits, use it with the exact spelling; only otherwise a new one.
- subject: what the document is specifically about, 1 to 3 words, without sender, type, date and person (e.g. "Car insurance", "Utilities 2025"). Nothing meaningful: "".
- summary: 1 to 3 short sentences in the language of the document: purpose, important amounts, deadlines and reference numbers. No bank account numbers and no tax IDs. Nothing meaningful: "".
- who: the person or group the document concerns (recipient, account holder, insured person, taxpayer), as one name from the list of people and groups. Persons only mentioned in the document do not count. Nobody from the list: null.
- tags: all matching tags from the list of existing tags, with their exact names. Only tags that clearly apply.
- newTags: only if an important tag is missing from the list, at most ${AI_PROCESSING_MAX_NEW_TAGS}, with a short name and a description.`;

export const DEFAULT_AI_PROCESSING_SETTINGS: Omit<
  AiProcessingSettings,
  'prompt' | 'isDefaultPrompt'
> = {
  nameTemplate: null,
  typeTagPrefix: null,
  whoTagPrefixes: [],
  senderTagPrefixes: [],
  ignoredTagPrefixes: [],
  summaryToNotes: false,
  requiredFields: [],
  canCreateNewTags: true,
};

export function resolveAiProcessingSettings({
  rawSettings,
}: {
  rawSettings?: {
    prompt: string | null;
    nameTemplate: string | null;
    typeTagPrefix: string | null;
    whoTagPrefixes: string[] | null;
    senderTagPrefixes?: string[] | null;
    ignoredTagPrefixes: string[] | null;
    summaryToNotes: boolean | null;
    requiredFields: AiProcessingField[] | null;
    canCreateNewTags: boolean | null;
  } | null;
}): AiProcessingSettings {
  const prompt = rawSettings?.prompt?.trim();

  return {
    prompt: prompt || DEFAULT_AI_PROCESSING_PROMPT,
    isDefaultPrompt: !prompt,
    nameTemplate: rawSettings?.nameTemplate?.trim() || DEFAULT_AI_PROCESSING_SETTINGS.nameTemplate,
    typeTagPrefix: rawSettings?.typeTagPrefix || DEFAULT_AI_PROCESSING_SETTINGS.typeTagPrefix,
    whoTagPrefixes: rawSettings?.whoTagPrefixes ?? DEFAULT_AI_PROCESSING_SETTINGS.whoTagPrefixes,
    senderTagPrefixes:
      rawSettings?.senderTagPrefixes ?? DEFAULT_AI_PROCESSING_SETTINGS.senderTagPrefixes,
    ignoredTagPrefixes:
      rawSettings?.ignoredTagPrefixes ?? DEFAULT_AI_PROCESSING_SETTINGS.ignoredTagPrefixes,
    summaryToNotes: rawSettings?.summaryToNotes ?? DEFAULT_AI_PROCESSING_SETTINGS.summaryToNotes,
    requiredFields: (
      rawSettings?.requiredFields ?? DEFAULT_AI_PROCESSING_SETTINGS.requiredFields
    ).filter((field) => AI_PROCESSING_FIELDS_LIST.includes(field)),
    canCreateNewTags:
      rawSettings?.canCreateNewTags ?? DEFAULT_AI_PROCESSING_SETTINGS.canCreateNewTags,
  };
}

function startsWithPrefix({ name, prefix }: { name: string; prefix: string }) {
  return name.toLowerCase().startsWith(prefix.toLowerCase());
}

function hasAnyPrefix({ name, prefixes }: { name: string; prefixes: string[] }) {
  return prefixes.some((prefix) => startsWithPrefix({ name, prefix }));
}

export function isTypeTag({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  return (
    Boolean(settings.typeTagPrefix) &&
    startsWithPrefix({ name, prefix: settings.typeTagPrefix ?? '' })
  );
}

export function isWhoTag({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  return hasAnyPrefix({ name, prefixes: settings.whoTagPrefixes });
}

export function isSenderTag({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  return hasAnyPrefix({ name, prefixes: settings.senderTagPrefixes });
}

// "Company: ACME" -> "ACME"
export function getSenderNamePart({
  tagName,
  settings,
}: {
  tagName: string;
  settings: AiProcessingSettings;
}) {
  const prefix = settings.senderTagPrefixes.find((p) =>
    startsWithPrefix({ name: tagName, prefix: p }),
  );

  return (prefix ? tagName.slice(prefix.length) : tagName).trim();
}

export function isIgnoredTag({ name, settings }: { name: string; settings: AiProcessingSettings }) {
  return hasAnyPrefix({ name, prefixes: settings.ignoredTagPrefixes });
}

// Tags the AI may see and suggest: no ignored tags, no type tags (handled with the type field)
export function getSuggestableTags({
  tags,
  settings,
}: {
  tags: AiProcessingTag[];
  settings: AiProcessingSettings;
}) {
  return tags.filter(
    (tag) =>
      !isIgnoredTag({ name: tag.name, settings }) && !isTypeTag({ name: tag.name, settings }),
  );
}

export function getTypeTags({
  tags,
  settings,
}: {
  tags: AiProcessingTag[];
  settings: AiProcessingSettings;
}) {
  return tags.filter((tag) => isTypeTag({ name: tag.name, settings }));
}

function formatTagLine({ name, description }: { name: string; description?: string | null }) {
  return description ? `- ${name} (${description})` : `- ${name}`;
}

export function buildAiProcessingSystemPrompt({
  settings,
  tags,
}: {
  settings: AiProcessingSettings;
  tags: AiProcessingTag[];
}) {
  const suggestableTags = getSuggestableTags({ tags, settings });
  const typePrefix = settings.typeTagPrefix ?? '';
  const types = getTypeTags({ tags, settings }).map((tag) =>
    tag.name.slice(typePrefix.length).trim(),
  );
  const whoTags = suggestableTags.filter((tag) => isWhoTag({ name: tag.name, settings }));
  const senderTags = suggestableTags.filter((tag) => isSenderTag({ name: tag.name, settings }));
  const senderPrefixes = settings.senderTagPrefixes
    .map((prefix) => `"${prefix.trim()}"`)
    .join(', ');

  return [
    settings.prompt.trim(),
    '',
    'Answer with a single JSON object with the fields date ("YYYY-MM-DD" or null), dateIsMonthOnly (boolean), sender, type, subject, summary (strings, "" when unknown), who (string or null), tags (array of existing tag names) and newTags (array of objects with name and description).',
    ...(settings.typeTagPrefix
      ? ['', `Existing types: ${types.length > 0 ? types.join(', ') : '(none yet)'}`]
      : []),
    ...(settings.whoTagPrefixes.length > 0
      ? [
          '',
          `People and groups (for who): ${whoTags.length > 0 ? whoTags.map((tag) => tag.name).join(', ') : '(none yet)'}`,
        ]
      : []),
    ...(settings.senderTagPrefixes.length > 0
      ? [
          '',
          `Senders (for sender): ${senderTags.length > 0 ? senderTags.map((tag) => tag.name).join(', ') : '(none yet)'}`,
          settings.canCreateNewTags
            ? `For sender, use one name from the list of senders, exactly as written. If none fits, a new name that starts with one of the prefixes ${senderPrefixes}.`
            : 'For sender, use one name from the list of senders, exactly as written. If none fits: "".',
          settings.canCreateNewTags
            ? `If the document clearly comes from further senders as well (e.g. an insurer and its broker), put the main sender in sender and add the others to tags (names from the list of senders) or, if they are not in the list, to newTags with one of the prefixes ${senderPrefixes}; at most ${AI_PROCESSING_MAX_ADDITIONAL_SENDERS} further senders.`
            : `If the document clearly comes from further senders as well (e.g. an insurer and its broker), put the main sender in sender and add the others to tags (names from the list of senders only); at most ${AI_PROCESSING_MAX_ADDITIONAL_SENDERS} further senders.`,
        ]
      : []),
    '',
    'Existing tags:',
    ...(suggestableTags.length > 0 ? suggestableTags.map(formatTagLine) : ['(none yet)']),
    ...(settings.canCreateNewTags
      ? []
      : ['', 'Do not suggest new tags: newTags must be an empty array.']),
  ].join('\n');
}

export function buildAiProcessingUserPrompt({
  document,
  maxContentChars,
}: {
  document: { name: string; content: string };
  maxContentChars: number;
}) {
  return [
    `File name: ${document.name}`,
    '',
    'Document text:',
    document.content.slice(0, maxContentChars),
  ].join('\n');
}

// Loose on purpose: the answer is cleaned and checked by cleanAiProcessingResponse
export const aiProcessingResponseSchema = v.object({
  date: v.nullable(v.string()),
  dateIsMonthOnly: v.boolean(),
  sender: v.string(),
  type: v.string(),
  subject: v.string(),
  summary: v.string(),
  who: v.nullable(v.string()),
  tags: v.array(v.string()),
  newTags: v.array(v.object({ name: v.string(), description: v.string() })),
});

export type AiProcessingResponse = v.InferOutput<typeof aiProcessingResponseSchema>;

// The same shape as JSON schema for strict structured output of OpenAI-compatible providers
export const AI_PROCESSING_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'date',
    'dateIsMonthOnly',
    'sender',
    'type',
    'subject',
    'summary',
    'who',
    'tags',
    'newTags',
  ],
  properties: {
    date: { type: ['string', 'null'], description: 'YYYY-MM-DD' },
    dateIsMonthOnly: { type: 'boolean' },
    sender: { type: 'string' },
    type: { type: 'string' },
    subject: { type: 'string' },
    summary: { type: 'string' },
    who: { type: ['string', 'null'] },
    tags: { type: 'array', items: { type: 'string' } },
    newTags: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'description'],
        properties: { name: { type: 'string' }, description: { type: 'string' } },
      },
    },
  },
} as const;

export function cleanText({ value, maxLength }: { value: unknown; maxLength: number }) {
  if (typeof value !== 'string') {
    return '';
  }

  return (
    value
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLength)
      .trim()
  );
}

export function parseSuggestedDate({ value, now }: { value: unknown; now: Date }): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const [year = 0, month = 0, day = 0] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  if (year < 1900 || year > now.getUTCFullYear() + 1) {
    return null;
  }

  return value;
}

function stripPrefix({ name, prefix }: { name: string; prefix: string }) {
  return startsWithPrefix({ name, prefix }) ? name.slice(prefix.length).trim() : name;
}

// "Company: ACME" -> "Company: ", null when the name has no prefix
function getNamePrefix({ name }: { name: string }) {
  const match = /^([^:]{1,30}):\s/u.exec(name);

  return match ? `${match[1]}: ` : null;
}

function getColorForNewTag({ name, tags }: { name: string; tags: AiProcessingTag[] }) {
  const prefix = getNamePrefix({ name });

  if (!prefix) {
    return DEFAULT_NEW_TAG_COLOR;
  }

  const sameprefixTag = tags.find((tag) => startsWithPrefix({ name: tag.name, prefix }));

  return sameprefixTag?.color.toUpperCase() ?? DEFAULT_NEW_TAG_COLOR;
}

export function cleanAiProcessingResponse({
  response,
  tags,
  settings,
  documentName,
  now,
}: {
  response: Partial<AiProcessingResponse>;
  tags: AiProcessingTag[];
  settings: AiProcessingSettings;
  documentName: string;
  now: Date;
}): AiProcessingSuggestion {
  const suggestableTags = getSuggestableTags({ tags, settings });
  const tagsByName = new Map(suggestableTags.map((tag) => [tag.name.toLowerCase(), tag]));
  const tagIds: string[] = [];
  const addTag = (tag: AiProcessingTag | undefined) => {
    if (tag && !tagIds.includes(tag.id)) {
      tagIds.push(tag.id);
    }
  };

  // With sender prefixes, sender tags in tags are further senders, added after the main sender
  const hasSenderPrefixes = settings.senderTagPrefixes.length > 0;
  const additionalSenderTags: AiProcessingTag[] = [];

  for (const name of Array.isArray(response.tags) ? response.tags.slice(0, 50) : []) {
    if (typeof name === 'string') {
      const tag = tagsByName.get(name.trim().toLowerCase());

      if (tag && hasSenderPrefixes && isSenderTag({ name: tag.name, settings })) {
        additionalSenderTags.push(tag);
      } else {
        addTag(tag);
      }
    }
  }

  // Who: an existing tag with one of the who prefixes, named with or without prefix
  let whoTag: AiProcessingTag | undefined;
  const whoName = cleanText({ value: response.who, maxLength: TAG_NAME_MAX_LENGTH }).toLowerCase();

  if (whoName && settings.whoTagPrefixes.length > 0) {
    whoTag = [
      whoName,
      ...settings.whoTagPrefixes.map((prefix) => `${prefix.toLowerCase()}${whoName}`),
    ]
      .map((name) => tagsByName.get(name))
      .find((tag) => tag && isWhoTag({ name: tag.name, settings }));
    addTag(whoTag);
  }

  // Type: exactly one, an existing type tag or a new one
  const typePrefix = settings.typeTagPrefix;
  let type = cleanText({ value: response.type, maxLength: AI_PROCESSING_MAX_TYPE_LENGTH });
  let typeTagId: string | null = null;
  const newTags: AiProcessingNewTag[] = [];

  if (typePrefix) {
    type = stripPrefix({ name: type, prefix: typePrefix });
    const typeTags = getTypeTags({ tags, settings });
    const fullName = `${typePrefix}${type}`;
    const existingTypeTag = typeTags.find(
      (tag) => tag.name.toLowerCase() === fullName.toLowerCase(),
    );

    if (existingTypeTag) {
      typeTagId = existingTypeTag.id;
      type = existingTypeTag.name.slice(typePrefix.length).trim();
    } else if (type && fullName.length <= TAG_NAME_MAX_LENGTH && settings.canCreateNewTags) {
      newTags.push({
        name: fullName,
        description: '',
        color: typeTags[0]?.color.toUpperCase() ?? DEFAULT_NEW_TAG_COLOR,
      });
    }
  }

  // Sender: with sender prefixes exactly one sender tag, an existing one or a new one
  let sender = cleanText({
    value: response.sender,
    maxLength:
      settings.senderTagPrefixes.length > 0 ? TAG_NAME_MAX_LENGTH : AI_PROCESSING_MAX_SENDER_LENGTH,
  });
  let senderTagId: string | null = null;

  if (settings.senderTagPrefixes.length > 0) {
    const senderNamePart = getSenderNamePart({ tagName: sender, settings }).toLowerCase();
    const senderTag = suggestableTags.find(
      (tag) =>
        isSenderTag({ name: tag.name, settings }) &&
        (tag.name.toLowerCase() === sender.toLowerCase() ||
          getSenderNamePart({ tagName: tag.name, settings }).toLowerCase() === senderNamePart),
    );

    if (senderTag) {
      senderTagId = senderTag.id;
      addTag(senderTag);
      sender = getSenderNamePart({ tagName: senderTag.name, settings });
    } else if (senderNamePart && settings.canCreateNewTags) {
      const prefix =
        settings.senderTagPrefixes.find((p) => startsWithPrefix({ name: sender, prefix: p })) ??
        settings.senderTagPrefixes[0] ??
        '';
      const label = getSenderNamePart({ tagName: sender, settings }).slice(
        0,
        AI_PROCESSING_MAX_SENDER_LENGTH,
      );
      const fullName = `${prefix}${label}`;

      if (fullName.length <= TAG_NAME_MAX_LENGTH) {
        newTags.push({
          name: fullName,
          description: '',
          color: getColorForNewTag({ name: fullName, tags }),
        });
        sender = label;
      } else {
        sender = '';
      }
    } else {
      sender = '';
    }

    // Further senders: only tags, the main sender stays in the sender field. Without a main
    // sender, the first further sender becomes the main sender.
    let additionalSendersCount = 0;

    for (const tag of additionalSenderTags) {
      if (tag.id === senderTagId || tagIds.includes(tag.id)) {
        continue;
      }

      if (!senderTagId && !sender) {
        senderTagId = tag.id;
        sender = getSenderNamePart({ tagName: tag.name, settings });
        addTag(tag);
        continue;
      }

      if (additionalSendersCount >= AI_PROCESSING_MAX_ADDITIONAL_SENDERS) {
        break;
      }

      additionalSendersCount += 1;
      addTag(tag);
    }

    if (settings.canCreateNewTags) {
      const suggestedNewTags = Array.isArray(response.newTags) ? response.newTags.slice(0, 10) : [];

      for (const item of suggestedNewTags) {
        const name = cleanText({ value: item?.name, maxLength: 200 });

        if (
          !name ||
          name.length > TAG_NAME_MAX_LENGTH ||
          !isSenderTag({ name, settings }) ||
          !getSenderNamePart({ tagName: name, settings }) ||
          additionalSendersCount >= AI_PROCESSING_MAX_ADDITIONAL_SENDERS
        ) {
          continue;
        }

        const existingTag = tagsByName.get(name.toLowerCase());

        if (existingTag) {
          if (existingTag.id !== senderTagId && !tagIds.includes(existingTag.id)) {
            additionalSendersCount += 1;
            addTag(existingTag);
          }
          continue;
        }

        if (newTags.some((tag) => tag.name.toLowerCase() === name.toLowerCase())) {
          continue;
        }

        additionalSendersCount += 1;
        newTags.push({ name, description: '', color: getColorForNewTag({ name, tags }) });
      }
    }
  }

  if (settings.canCreateNewTags) {
    const suggestedNewTags = Array.isArray(response.newTags) ? response.newTags.slice(0, 10) : [];
    let newTagsCount = 0;

    for (const item of suggestedNewTags) {
      const name = cleanText({ value: item?.name, maxLength: 200 });

      if (!name || name.length > TAG_NAME_MAX_LENGTH) {
        continue;
      }

      // Types and senders come from their own fields (further senders are handled above)
      if (
        isIgnoredTag({ name, settings }) ||
        isTypeTag({ name, settings }) ||
        isSenderTag({ name, settings })
      ) {
        continue;
      }

      const existingTag = tagsByName.get(name.toLowerCase());

      if (existingTag) {
        addTag(existingTag);
        continue;
      }

      if (newTags.some((tag) => tag.name.toLowerCase() === name.toLowerCase())) {
        continue;
      }

      if (newTagsCount >= AI_PROCESSING_MAX_NEW_TAGS) {
        continue;
      }

      newTagsCount += 1;
      newTags.push({
        name,
        description: cleanText({ value: item?.description, maxLength: TAG_DESCRIPTION_MAX_LENGTH }),
        color: getColorForNewTag({ name, tags }),
      });
    }
  }

  const date = parseSuggestedDate({ value: response.date, now });
  const subject = cleanText({
    value: response.subject,
    maxLength: AI_PROCESSING_MAX_SUBJECT_LENGTH,
  });

  return {
    date,
    dateIsMonthOnly: response.dateIsMonthOnly === true && Boolean(date?.endsWith('-01')),
    sender,
    senderTagId,
    type,
    typeTagId,
    subject,
    summary: cleanText({ value: response.summary, maxLength: AI_PROCESSING_MAX_SUMMARY_LENGTH }),
    whoTagId: whoTag?.id ?? null,
    tagIds,
    newTags,
    name: buildDocumentName({
      template: settings.nameTemplate,
      currentName: documentName,
      values: {
        date,
        sender,
        type,
        subject,
        who: whoTag ? getWhoNamePart({ tagName: whoTag.name, settings }) : '',
      },
    }),
  };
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

export function toNamePart({ value }: { value: string }) {
  return (
    value
      .normalize('NFC')
      // eslint-disable-next-line no-control-regex
      .replace(/[\\/:*?"<>|\u0000-\u001F\u007F]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
  );
}

export function getFileExtension({ name }: { name: string }) {
  return /\.[a-z0-9]{1,6}$/i.exec(name)?.[0]?.toLowerCase() ?? '';
}

// Template like "{date}-{sender}-{type}-{subject}-{who}": repeated separators left by empty
// parts are collapsed, the extension of the current name is kept.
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
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001F\u007F]/g, '')
    .replace(/([\s\-_.])\1+/g, '$1')
    .replace(/^[\s\-_.]+|[\s\-_.]+$/g, '');

  if (!baseName) {
    return null;
  }

  const extension = getFileExtension({ name: currentName });

  return baseName.slice(0, DOCUMENT_NAME_MAX_LENGTH - extension.length) + extension;
}

export function appendSummaryToNotes({
  notes,
  summary,
}: {
  notes: string | null | undefined;
  summary: string;
}): { notes: string | null; isTruncated: boolean; isSkipped: boolean } {
  const cleanedSummary = summary.trim();
  const currentNotes = (notes ?? '').replace(/\s+$/, '');

  if (!cleanedSummary || currentNotes.includes(cleanedSummary)) {
    return { notes: null, isTruncated: false, isSkipped: false };
  }

  const prefix = currentNotes ? `${currentNotes}${NOTES_SUMMARY_SEPARATOR}` : '';
  const availableLength = DOCUMENT_NOTES_MAX_LENGTH - prefix.length;

  if (availableLength >= cleanedSummary.length) {
    return { notes: `${prefix}${cleanedSummary}`, isTruncated: false, isSkipped: false };
  }

  if (availableLength < 20) {
    return { notes: null, isTruncated: false, isSkipped: true };
  }

  return {
    notes: `${prefix}${cleanedSummary.slice(0, availableLength - 1)}…`,
    isTruncated: true,
    isSkipped: false,
  };
}

export function getMissingRequiredFields({
  requiredFields,
  values,
}: {
  requiredFields: AiProcessingField[];
  values: Partial<Record<AiProcessingField, boolean>>;
}) {
  return requiredFields.filter((field) => !values[field]);
}

// Models from the provider list, without embedding, reranking and audio models and
// without duplicate names; the default model always comes first.
export function filterModelNames({
  modelNames,
  defaultModelName,
}: {
  modelNames: unknown[];
  defaultModelName?: string;
}) {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const name of [defaultModelName, ...modelNames]) {
    if (typeof name !== 'string' || !name || name.length > 200) {
      continue;
    }

    if (/embed|bge-|rerank|whisper|tts/i.test(name)) {
      continue;
    }

    const key = name.toLowerCase().split('/').pop() ?? name.toLowerCase();

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(name);
  }

  return result;
}
