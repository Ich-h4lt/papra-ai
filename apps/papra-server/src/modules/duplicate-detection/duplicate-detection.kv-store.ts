import type { KvStore } from '../kv-store/kv-store.types';
import * as v from 'valibot';
import { positiveIntegerSchema } from '../shared/schemas/number.schemas';
import { DUPLICATE_CHECK_RUN_STATUSES } from './duplicate-detection.constants';

const duplicateCheckRunSchema = v.object({
  status: v.picklist([
    DUPLICATE_CHECK_RUN_STATUSES.QUEUED,
    DUPLICATE_CHECK_RUN_STATUSES.RUNNING,
    DUPLICATE_CHECK_RUN_STATUSES.DONE,
    DUPLICATE_CHECK_RUN_STATUSES.FAILED,
  ]),
  checkedCount: positiveIntegerSchema,
  totalCount: positiveIntegerSchema,
  startedAtMs: positiveIntegerSchema,
  updatedAtMs: positiveIntegerSchema,
  finishedAtMs: v.nullable(positiveIntegerSchema),
});

export type StoredDuplicateCheckRun = v.InferOutput<typeof duplicateCheckRunSchema>;
export type DuplicateCheckRunsStore = ReturnType<typeof scopeKvStoreForDuplicateCheckRuns>;

// One entry per organization, keyed by its id
export function scopeKvStoreForDuplicateCheckRuns({ kvStore }: { kvStore: KvStore }) {
  return kvStore.defineScope({
    prefix: 'duplicate-detection-check-run',
    schema: duplicateCheckRunSchema,
  });
}
