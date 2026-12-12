import type { DuplicateCheckRunStatus } from './duplicate-detection.constants';
import {
  DUPLICATE_CHECK_RUN_PROGRESS_WRITE_EVERY_DOCUMENTS,
  DUPLICATE_CHECK_RUN_PROGRESS_WRITE_EVERY_MS,
  DUPLICATE_CHECK_RUN_STALE_AFTER_MS,
  DUPLICATE_CHECK_RUN_STATUSES,
  DUPLICATE_DETECTION_MAX_LENGTH_RATIO,
  DUPLICATE_DETECTION_MAX_SEARCH_TERMS,
  DUPLICATE_DETECTION_MIN_CONTENT_LENGTH,
  DUPLICATE_DETECTION_MIN_NUMBERS,
  DUPLICATE_DETECTION_MIN_SEARCH_NUMBER_DIGITS,
  DUPLICATE_DETECTION_MIN_SEARCH_WORD_LENGTH,
  DUPLICATE_DETECTION_MIN_SHINGLES,
  DUPLICATE_DETECTION_TEXT_ONLY_MIN_THRESHOLD,
} from './duplicate-detection.constants';

export type DocumentFingerprint = {
  shingles: Set<string>;
  numbers: Set<string>;
  length: number;
};

export type DuplicateComparison = {
  isDuplicate: boolean;
  textScore: number;
  // null when one of the documents has too few numbers to compare them
  numberScore: number | null;
};

const WORD_REGEX = /\p{L}{2,}/gu;
const NUMBER_REGEX = /\d[\d.,:/-]*\d|\d/g;
// Same token boundaries as the default FTS5 "unicode61" tokenizer: runs of letters and digits
const TOKEN_REGEX = /[\p{L}\p{N}]+/gu;

export function buildDocumentFingerprint({ content }: { content: string }): DocumentFingerprint {
  const text = content.toLowerCase();
  const words = text.match(WORD_REGEX) ?? [];

  const shingles = new Set<string>();
  for (let index = 0; index + 2 < words.length; index++) {
    shingles.add(`${words[index]} ${words[index + 1]} ${words[index + 2]}`);
  }

  const numbers = new Set<string>();
  for (const token of text.match(NUMBER_REGEX) ?? []) {
    const digits = token.replace(/\D/g, '');

    if (digits.length >= 2) {
      numbers.add(digits);
    }
  }

  return { shingles, numbers, length: text.trim().length };
}

export function isFingerprintComparable({ fingerprint }: { fingerprint: DocumentFingerprint }) {
  return (
    fingerprint.length >= DUPLICATE_DETECTION_MIN_CONTENT_LENGTH &&
    fingerprint.shingles.size >= DUPLICATE_DETECTION_MIN_SHINGLES
  );
}

export function getJaccardSimilarity<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }

  let intersectionSize = 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];

  for (const value of smaller) {
    if (larger.has(value)) {
      intersectionSize++;
    }
  }

  return intersectionSize / (a.size + b.size - intersectionSize);
}

export function compareFingerprints({
  a,
  b,
  textThreshold,
  numberThreshold,
}: {
  a: DocumentFingerprint;
  b: DocumentFingerprint;
  textThreshold: number;
  numberThreshold: number;
}): DuplicateComparison {
  const shorter = Math.min(a.length, b.length);
  const longer = Math.max(a.length, b.length);

  if (shorter === 0 || longer > shorter * DUPLICATE_DETECTION_MAX_LENGTH_RATIO) {
    return { isDuplicate: false, textScore: 0, numberScore: null };
  }

  const textScore = getJaccardSimilarity(a.shingles, b.shingles);
  const hasEnoughNumbers =
    a.numbers.size >= DUPLICATE_DETECTION_MIN_NUMBERS &&
    b.numbers.size >= DUPLICATE_DETECTION_MIN_NUMBERS;

  if (!hasEnoughNumbers) {
    const textOnlyThreshold = Math.max(DUPLICATE_DETECTION_TEXT_ONLY_MIN_THRESHOLD, textThreshold);

    return { isDuplicate: textScore >= textOnlyThreshold, textScore, numberScore: null };
  }

  const numberScore = getJaccardSimilarity(a.numbers, b.numbers);

  return {
    isDuplicate: textScore >= textThreshold && numberScore >= numberThreshold,
    textScore,
    numberScore,
  };
}

// Distinctive tokens of a document, used to find candidates in the full-text index:
// long numbers (invoice, customer or contract numbers, IBAN parts) first, rare-looking long words as a fallback
export function getDuplicateSearchTerms({
  content,
  maxTerms = DUPLICATE_DETECTION_MAX_SEARCH_TERMS,
}: {
  content: string;
  maxTerms?: number;
}): string[] {
  const tokens = [...new Set(content.toLowerCase().match(TOKEN_REGEX) ?? [])];

  const numberTokens = tokens
    .filter((token) => countDigits(token) >= DUPLICATE_DETECTION_MIN_SEARCH_NUMBER_DIGITS)
    .sort(byLengthDescThenAlphabetically);

  if (numberTokens.length >= 2) {
    return numberTokens.slice(0, maxTerms);
  }

  const wordTokens = tokens
    .filter(
      (token) =>
        countDigits(token) === 0 && token.length >= DUPLICATE_DETECTION_MIN_SEARCH_WORD_LENGTH,
    )
    .sort(byLengthDescThenAlphabetically);

  return [...numberTokens, ...wordTokens].slice(0, maxTerms);
}

function countDigits(value: string) {
  return value.replace(/\D/g, '').length;
}

// Longer tokens are more distinctive, the alphabetical order keeps the result stable
function byLengthDescThenAlphabetically(a: string, b: string) {
  return b.length - a.length || a.localeCompare(b);
}

// FTS5 query: documents of the organization whose content contains at least one of the terms, best matches ranked first
export function buildDuplicateSearchQuery({
  organizationId,
  terms,
}: {
  organizationId: string;
  terms: string[];
}): string {
  const sanitize = (value: string) => value.replace(/["'‘’“”]/g, ' ').trim();
  const contentTerms = terms
    .map(sanitize)
    .filter(Boolean)
    .map((term) => `content:"${term}"`)
    .join(' OR ');

  // FTS5 needs an explicit AND before a parenthesized group
  return `organization_id:"${sanitize(organizationId)}" AND (${contentTerms})`;
}

export function toPercent(score: number): number {
  return Math.round(score * 100);
}

// The more recently created document is reported as the duplicate of the older one
export function orderDuplicatePair<T extends { id: string; createdAt: Date }>({
  a,
  b,
}: {
  a: T;
  b: T;
}): { document: T; duplicateOf: T } {
  const isAOlder =
    a.createdAt.getTime() < b.createdAt.getTime() ||
    (a.createdAt.getTime() === b.createdAt.getTime() && a.id < b.id);

  return isAOlder ? { document: b, duplicateOf: a } : { document: a, duplicateOf: b };
}

// A queued or running check that made no progress for too long was interrupted, e.g. by a restart of the server
export function getDuplicateCheckRunStatus({
  run,
  nowMs,
}: {
  run: { status: DuplicateCheckRunStatus; updatedAtMs: number };
  nowMs: number;
}): DuplicateCheckRunStatus {
  const isStale = nowMs - run.updatedAtMs > DUPLICATE_CHECK_RUN_STALE_AFTER_MS;

  if (isDuplicateCheckRunActive({ status: run.status }) && isStale) {
    return DUPLICATE_CHECK_RUN_STATUSES.INTERRUPTED;
  }

  return run.status;
}

export function isDuplicateCheckRunActive({ status }: { status: DuplicateCheckRunStatus }) {
  return (
    status === DUPLICATE_CHECK_RUN_STATUSES.QUEUED ||
    status === DUPLICATE_CHECK_RUN_STATUSES.RUNNING
  );
}

// Writing the progress after every document would be wasteful, every few documents or seconds is enough for the progress bar
export function shouldWriteDuplicateCheckRunProgress({
  checkedCount,
  lastWrittenAtMs,
  nowMs,
}: {
  checkedCount: number;
  lastWrittenAtMs: number;
  nowMs: number;
}) {
  return (
    checkedCount % DUPLICATE_CHECK_RUN_PROGRESS_WRITE_EVERY_DOCUMENTS === 0 ||
    nowMs - lastWrittenAtMs >= DUPLICATE_CHECK_RUN_PROGRESS_WRITE_EVERY_MS
  );
}
