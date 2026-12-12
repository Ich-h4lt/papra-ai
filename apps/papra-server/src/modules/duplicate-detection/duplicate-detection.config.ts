import type { AppConfigDefinition } from '../config/config.types';
import * as v from 'valibot';
import { booleanishSchema } from '../config/config.schemas';
import {
  coercedNumberSchema,
  coercedStrictlyPositiveIntegerSchema,
} from '../shared/schemas/number.schemas';

const ratioSchema = v.pipe(coercedNumberSchema, v.minValue(0), v.maxValue(1));

export const duplicateDetectionConfig = {
  isEnabled: {
    doc: 'Whether near-duplicate detection is enabled. New documents are compared with the existing ones once their content has been extracted, and possible duplicates are listed on the "Duplicates" page.',
    schema: booleanishSchema,
    env: 'DUPLICATE_DETECTION_ENABLED',
    default: false,
  },
  textThreshold: {
    doc: 'Minimum text similarity (0 to 1, Jaccard similarity of word 3-grams) for two documents to be considered duplicates.',
    schema: ratioSchema,
    env: 'DUPLICATE_DETECTION_TEXT_THRESHOLD',
    default: 0.55,
  },
  numberThreshold: {
    doc: 'Minimum similarity (0 to 1) of the numbers found in both documents (amounts, invoice numbers, dates) for two documents to be considered duplicates. Keeps documents based on the same template, like monthly invoices, apart: their customer number, address, phone numbers and prices repeat every month, so around 80 % of their numbers are identical, while a rescan of the same document reaches 94 to 100 %.',
    schema: ratioSchema,
    env: 'DUPLICATE_DETECTION_NUMBER_THRESHOLD',
    default: 0.9,
  },
  maxCandidates: {
    doc: 'Maximum number of existing documents, taken from the full-text index, that are compared with a new document.',
    schema: coercedStrictlyPositiveIntegerSchema,
    env: 'DUPLICATE_DETECTION_MAX_CANDIDATES',
    default: 50,
  },
} as const satisfies AppConfigDefinition;
