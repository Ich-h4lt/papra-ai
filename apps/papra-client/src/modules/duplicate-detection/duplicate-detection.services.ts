import type { AsDto } from '../shared/http/http-client.types';
import type { DuplicateCheckRun, DuplicateFinding } from './duplicate-detection.types';
import { apiClient } from '../shared/http/api-client';
import { coerceDates } from '../shared/http/http-client.models';

// AsDto only converts the top-level dates, the dates of the nested documents are coerced here too
function coerceFinding(finding: AsDto<DuplicateFinding>): DuplicateFinding {
  return {
    ...coerceDates(finding),
    document: coerceDates(finding.document),
    duplicateOf: coerceDates(finding.duplicateOf),
  };
}

export function getDuplicatesQueryKey({ organizationId }: { organizationId: string }) {
  return ['organizations', organizationId, 'duplicates'] as const;
}

export async function fetchDuplicateFindings({
  organizationId,
  pageIndex,
  pageSize,
}: {
  organizationId: string;
  pageIndex: number;
  pageSize: number;
}) {
  const { findings, findingsCount } = await apiClient<{
    findings: AsDto<DuplicateFinding>[];
    findingsCount: number;
  }>({
    path: `/api/organizations/${organizationId}/duplicates`,
    method: 'GET',
    query: { pageIndex, pageSize },
  });

  return { findings: findings.map(coerceFinding), findingsCount };
}

export async function fetchDuplicateFindingsCount({ organizationId }: { organizationId: string }) {
  return apiClient<{ findingsCount: number }>({
    path: `/api/organizations/${organizationId}/duplicates/count`,
    method: 'GET',
  });
}

export async function fetchDocumentDuplicateFindings({
  organizationId,
  documentId,
}: {
  organizationId: string;
  documentId: string;
}) {
  const { findings } = await apiClient<{ findings: AsDto<DuplicateFinding>[] }>({
    path: `/api/organizations/${organizationId}/documents/${documentId}/duplicates`,
    method: 'GET',
  });

  return { findings: findings.map(coerceFinding) };
}

export async function dismissDuplicateFinding({
  organizationId,
  findingId,
}: {
  organizationId: string;
  findingId: string;
}) {
  await apiClient({
    path: `/api/organizations/${organizationId}/duplicates/${findingId}/dismiss`,
    method: 'POST',
  });
}

export async function checkOrganizationDuplicates({ organizationId }: { organizationId: string }) {
  return apiClient<{ taskId: string }>({
    path: `/api/organizations/${organizationId}/duplicates/check`,
    method: 'POST',
  });
}

export async function fetchDuplicateCheckRun({ organizationId }: { organizationId: string }) {
  const { checkRun } = await apiClient<{
    checkRun:
      | (Omit<DuplicateCheckRun, 'startedAt' | 'finishedAt'> & {
          startedAt: string;
          finishedAt: string | null;
        })
      | null;
  }>({
    path: `/api/organizations/${organizationId}/duplicates/check`,
    method: 'GET',
  });

  if (!checkRun) {
    return { checkRun: undefined };
  }

  return {
    checkRun: {
      ...checkRun,
      startedAt: new Date(checkRun.startedAt),
      finishedAt: checkRun.finishedAt ? new Date(checkRun.finishedAt) : undefined,
    } satisfies DuplicateCheckRun,
  };
}
