import type { Config } from '../config/config.types';
import type { OrganizationsRepository } from '../organizations/organizations.repository';
import type { Logger } from '../shared/logger/logger';
import type { TaskServices } from '../tasks/tasks.services';
import type {
  DuplicateDetectionRepository,
  DuplicateFindingToSave,
} from './duplicate-detection.repository';
import { createForbiddenError } from '../app/auth/auth.errors';
import { ORGANIZATION_ROLES } from '../organizations/organizations.constants';
import { createLogger } from '../shared/logger/logger';
import { isNil } from '../shared/utils';
import {
  CHECK_DOCUMENT_DUPLICATES_TASK_NAME,
  CHECK_ORGANIZATION_DUPLICATES_TASK_NAME,
} from './duplicate-detection.constants';
import { createDuplicateDetectionDisabledError } from './duplicate-detection.errors';
import {
  buildDocumentFingerprint,
  buildDuplicateSearchQuery,
  compareFingerprints,
  getDuplicateSearchTerms,
  isFingerprintComparable,
  orderDuplicatePair,
  toPercent,
} from './duplicate-detection.models';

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

export async function scheduleOrganizationDuplicatesCheck({
  organizationId,
  taskServices,
}: {
  organizationId: string;
  taskServices: TaskServices;
}) {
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
}: {
  organizationId: string;
  duplicateDetectionRepository: DuplicateDetectionRepository;
  config: Config;
  logger?: Logger;
}) {
  const documentIdsIterator =
    duplicateDetectionRepository.getOrganizationUndeletedDocumentIdsIterator({ organizationId });

  let checkedCount = 0;
  let duplicatesCount = 0;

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
  }

  return { checkedCount, duplicatesCount };
}
