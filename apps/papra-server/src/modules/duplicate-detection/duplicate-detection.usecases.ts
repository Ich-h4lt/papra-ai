import type { Config } from '../config/config.types';
import type { OrganizationsRepository } from '../organizations/organizations.repository';
import type { Clock } from '../shared/clock/clock.types';
import type { Logger } from '../shared/logger/logger';
import type { TaskServices } from '../tasks/tasks.services';
import type {
  DuplicateCheckRunsStore,
  StoredDuplicateCheckRun,
} from './duplicate-detection.kv-store';
import type {
  DuplicateDetectionRepository,
  DuplicateFindingToSave,
} from './duplicate-detection.repository';
import { createForbiddenError } from '../app/auth/auth.errors';
import { ORGANIZATION_ROLES } from '../organizations/organizations.constants';
import { systemClock } from '../shared/clock/clock';
import { createLogger } from '../shared/logger/logger';
import { isNil } from '../shared/utils';
import {
  CHECK_DOCUMENT_DUPLICATES_TASK_NAME,
  CHECK_ORGANIZATION_DUPLICATES_TASK_NAME,
  DUPLICATE_CHECK_RUN_STATUSES,
} from './duplicate-detection.constants';
import {
  createDuplicateCheckAlreadyRunningError,
  createDuplicateDetectionDisabledError,
} from './duplicate-detection.errors';
import {
  buildDocumentFingerprint,
  buildDuplicateSearchQuery,
  compareFingerprints,
  getDuplicateCheckRunStatus,
  getDuplicateSearchTerms,
  isDuplicateCheckRunActive,
  isFingerprintComparable,
  orderDuplicatePair,
  shouldWriteDuplicateCheckRunProgress,
  toPercent,
} from './duplicate-detection.models';

// Comparing documents is synchronous work, giving the event loop a turn in between keeps the server responsive
async function yieldToEventLoop() {
  await new Promise((resolve) => setImmediate(resolve));
}

export function ensureDuplicateDetectionIsEnabled({ config }: { config: Config }) {
  if (!config.duplicateDetection.isEnabled) {
    throw createDuplicateDetectionDisabledError();
  }
}

// Checking all documents is a heavy background task, so only owners and admins can start it
export async function ensureUserCanCheckOrganizationDuplicates({
  userId,
  organizationId,
  organizationsRepository,
}: {
  userId: string;
  organizationId: string;
  organizationsRepository: OrganizationsRepository;
}) {
  const { member } = await organizationsRepository.getOrganizationMemberByUserId({
    userId,
    organizationId,
  });

  if (!member || ![ORGANIZATION_ROLES.OWNER, ORGANIZATION_ROLES.ADMIN].includes(member.role)) {
    throw createForbiddenError();
  }
}

export async function scheduleDocumentDuplicatesCheck({
  documentId,
  organizationId,
  taskServices,
}: {
  documentId: string;
  organizationId: string;
  taskServices: TaskServices;
}) {
  await taskServices.scheduleJob({
    taskName: CHECK_DOCUMENT_DUPLICATES_TASK_NAME,
    data: { documentId, organizationId },
  });
}

export async function getOrganizationDuplicatesCheckRun({
  organizationId,
  duplicateCheckRunsStore,
  clock = systemClock,
}: {
  organizationId: string;
  duplicateCheckRunsStore: DuplicateCheckRunsStore;
  clock?: Clock;
}) {
  const run = await duplicateCheckRunsStore.get(organizationId);

  if (isNil(run)) {
    return { checkRun: undefined };
  }

  return {
    checkRun: {
      ...run,
      status: getDuplicateCheckRunStatus({ run, nowMs: clock.now().epochMilliseconds }),
    },
  };
}

// Refuses a second start while a check of the organization is queued or running
export async function startOrganizationDuplicatesCheck({
  organizationId,
  taskServices,
  duplicateCheckRunsStore,
  clock = systemClock,
}: {
  organizationId: string;
  taskServices: TaskServices;
  duplicateCheckRunsStore: DuplicateCheckRunsStore;
  clock?: Clock;
}) {
  const { checkRun } = await getOrganizationDuplicatesCheckRun({
    organizationId,
    duplicateCheckRunsStore,
    clock,
  });

  if (checkRun && isDuplicateCheckRunActive({ status: checkRun.status })) {
    throw createDuplicateCheckAlreadyRunningError();
  }

  const nowMs = clock.now().epochMilliseconds;

  await duplicateCheckRunsStore.set(organizationId, {
    status: DUPLICATE_CHECK_RUN_STATUSES.QUEUED,
    checkedCount: 0,
    totalCount: 0,
    startedAtMs: nowMs,
    updatedAtMs: nowMs,
    finishedAtMs: null,
  });

  const { jobId } = await taskServices.scheduleJob({
    taskName: CHECK_ORGANIZATION_DUPLICATES_TASK_NAME,
    data: { organizationId },
  });

  return { jobId };
}

export async function checkDocumentForDuplicates({
  documentId,
  organizationId,
  duplicateDetectionRepository,
  config,
  logger = createLogger({ namespace: 'duplicate-detection' }),
}: {
  documentId: string;
  organizationId: string;
  duplicateDetectionRepository: DuplicateDetectionRepository;
  config: Config;
  logger?: Logger;
}): Promise<{ duplicatesCount: number; candidatesCount: number }> {
  const { textThreshold, numberThreshold, maxCandidates } = config.duplicateDetection;

  const { document } = await duplicateDetectionRepository.getDocumentForDuplicateCheck({
    documentId,
    organizationId,
  });

  if (isNil(document) || document.isDeleted) {
    return { duplicatesCount: 0, candidatesCount: 0 };
  }

  const fingerprint = buildDocumentFingerprint({ content: document.content });
  const terms = getDuplicateSearchTerms({ content: document.content });

  if (!isFingerprintComparable({ fingerprint }) || terms.length === 0) {
    await duplicateDetectionRepository.replaceOpenFindingsOfDocument({
      organizationId,
      documentId,
      findings: [],
    });

    return { duplicatesCount: 0, candidatesCount: 0 };
  }

  const { candidates } = await duplicateDetectionRepository.findDuplicateCandidates({
    organizationId,
    excludedDocumentId: documentId,
    ftsQuery: buildDuplicateSearchQuery({ organizationId, terms }),
    limit: maxCandidates,
  });

  const findings: DuplicateFindingToSave[] = [];

  for (const candidate of candidates) {
    await yieldToEventLoop();

    const comparison = compareFingerprints({
      a: fingerprint,
      b: buildDocumentFingerprint({ content: candidate.content }),
      textThreshold,
      numberThreshold,
    });

    if (!comparison.isDuplicate) {
      continue;
    }

    const { document: newerDocument, duplicateOf } = orderDuplicatePair({
      a: { id: document.id, createdAt: document.createdAt },
      b: { id: candidate.id, createdAt: candidate.createdAt },
    });

    findings.push({
      documentId: newerDocument.id,
      duplicateOfDocumentId: duplicateOf.id,
      textScore: toPercent(comparison.textScore),
      numberScore: isNil(comparison.numberScore) ? null : toPercent(comparison.numberScore),
    });
  }

  await duplicateDetectionRepository.replaceOpenFindingsOfDocument({
    organizationId,
    documentId,
    findings,
  });

  if (findings.length > 0) {
    logger.info(
      { documentId, organizationId, duplicatesCount: findings.length },
      'Possible duplicates found',
    );
  }

  return { duplicatesCount: findings.length, candidatesCount: candidates.length };
}

// Used to check the documents imported before the feature was enabled, runs in a single background task
export async function checkOrganizationForDuplicates({
  organizationId,
  duplicateDetectionRepository,
  config,
  logger = createLogger({ namespace: 'duplicate-detection' }),
  onProgress,
}: {
  organizationId: string;
  duplicateDetectionRepository: DuplicateDetectionRepository;
  config: Config;
  logger?: Logger;
  onProgress?: (progress: { checkedCount: number; totalCount: number }) => Promise<void>;
}) {
  const { documentsCount: totalCount } =
    await duplicateDetectionRepository.getOrganizationUndeletedDocumentsCount({ organizationId });

  const documentIdsIterator =
    duplicateDetectionRepository.getOrganizationUndeletedDocumentIdsIterator({ organizationId });

  let checkedCount = 0;
  let duplicatesCount = 0;

  await onProgress?.({ checkedCount, totalCount });

  for await (const { id: documentId } of documentIdsIterator) {
    const result = await checkDocumentForDuplicates({
      documentId,
      organizationId,
      duplicateDetectionRepository,
      config,
      logger,
    });

    checkedCount++;
    duplicatesCount += result.duplicatesCount;

    await onProgress?.({ checkedCount, totalCount });
    await yieldToEventLoop();
  }

  return { checkedCount, duplicatesCount, totalCount };
}

// Runs the check of all documents and keeps its progress in the kv store for the Duplicates page
export async function runOrganizationDuplicatesCheck({
  organizationId,
  duplicateDetectionRepository,
  duplicateCheckRunsStore,
  config,
  clock = systemClock,
  logger = createLogger({ namespace: 'duplicate-detection' }),
}: {
  organizationId: string;
  duplicateDetectionRepository: DuplicateDetectionRepository;
  duplicateCheckRunsStore: DuplicateCheckRunsStore;
  config: Config;
  clock?: Clock;
  logger?: Logger;
}) {
  const startedAtMs = clock.now().epochMilliseconds;
  let lastWrittenAtMs = startedAtMs;

  const writeRun = async ({
    status,
    checkedCount,
    totalCount,
  }: {
    status: StoredDuplicateCheckRun['status'];
    checkedCount: number;
    totalCount: number;
  }) => {
    const nowMs = clock.now().epochMilliseconds;
    lastWrittenAtMs = nowMs;

    await duplicateCheckRunsStore.set(organizationId, {
      status,
      checkedCount,
      totalCount,
      startedAtMs,
      updatedAtMs: nowMs,
      finishedAtMs: status === DUPLICATE_CHECK_RUN_STATUSES.RUNNING ? null : nowMs,
    });
  };

  let lastProgress = { checkedCount: 0, totalCount: 0 };

  try {
    const result = await checkOrganizationForDuplicates({
      organizationId,
      duplicateDetectionRepository,
      config,
      logger,
      onProgress: async (progress) => {
        lastProgress = progress;

        // Also true for the first call (0 documents checked), which switches the run from queued to running
        const shouldWrite = shouldWriteDuplicateCheckRunProgress({
          checkedCount: progress.checkedCount,
          lastWrittenAtMs,
          nowMs: clock.now().epochMilliseconds,
        });

        if (shouldWrite) {
          await writeRun({ status: DUPLICATE_CHECK_RUN_STATUSES.RUNNING, ...progress });
        }
      },
    });

    await writeRun({
      status: DUPLICATE_CHECK_RUN_STATUSES.DONE,
      checkedCount: result.checkedCount,
      totalCount: result.totalCount,
    });

    return { ...result, durationMs: clock.now().epochMilliseconds - startedAtMs };
  } catch (error) {
    await writeRun({ status: DUPLICATE_CHECK_RUN_STATUSES.FAILED, ...lastProgress });

    throw error;
  }
}
