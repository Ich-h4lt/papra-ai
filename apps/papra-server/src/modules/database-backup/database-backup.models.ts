import type { Config } from '../config/config.types';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { CronExpressionParser } from 'cron-parser';
import { fileUrlToPath } from '../shared/path';
import { isNil, isNilOrEmptyString } from '../shared/utils';

// papra-db-2026-12-11T043000Z.sqlite, UTC so that names are unambiguous and sort chronologically
const backupFileNameRegex = /^papra-db-(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})(\d{2})Z\.sqlite$/;
const temporaryBackupFileNameRegex = /^\.papra-db-.+\.tmp(?:-journal|-wal|-shm)?$/;

export function buildBackupFileName({ date }: { date: Date }) {
  const [day = '', time = ''] = date.toISOString().split('T');
  const compactTime = time.slice(0, 8).replaceAll(':', '');

  return `papra-db-${day}T${compactTime}Z.sqlite`;
}

export function buildTemporaryBackupFileName({ fileName }: { fileName: string }) {
  return `.${fileName}.tmp`;
}

export function getBackupDateFromFileName({ fileName }: { fileName: string }) {
  const match = fileName.match(backupFileNameRegex);

  if (!match) {
    return undefined;
  }

  const [, year, month, day, hours, minutes, seconds] = match;

  return new Date(`${year}-${month}-${day}T${hours}:${minutes}:${seconds}Z`);
}

export function isBackupFileName({ fileName }: { fileName: string }) {
  return backupFileNameRegex.test(fileName);
}

export function isTemporaryBackupFileName({ fileName }: { fileName: string }) {
  return temporaryBackupFileNameRegex.test(fileName);
}

export function getBackupFileNamesToDelete({
  fileNames,
  retentionCount,
  keepFileName,
}: {
  fileNames: string[];
  retentionCount: number;
  keepFileName?: string;
}) {
  const backupFileNames = fileNames
    .filter((fileName) => isBackupFileName({ fileName }))
    .toSorted()
    .toReversed();

  return backupFileNames
    .slice(Math.max(retentionCount, 1))
    .filter((fileName) => fileName !== keepFileName);
}

export function getPreviousScheduledDate({ cron, now }: { cron: string; now: Date }) {
  return CronExpressionParser.parse(cron, { currentDate: now }).prev().toDate();
}

// A backup is missed when none was created since the last time the schedule should have run, e.g. the server was stopped at that time
export function isScheduledBackupMissed({
  cron,
  now,
  fileNames,
}: {
  cron: string;
  now: Date;
  fileNames: string[];
}) {
  const previousScheduledDate = getPreviousScheduledDate({ cron, now });

  const latestBackupDate = fileNames
    .map((fileName) => getBackupDateFromFileName({ fileName }))
    .filter((date): date is Date => !isNil(date))
    .reduce<Date | undefined>(
      (latest, date) => (isNil(latest) || date > latest ? date : latest),
      undefined,
    );

  return isNil(latestBackupDate) || latestBackupDate < previousScheduledDate;
}

export function getDatabaseBackupSetup({
  config,
  cwd = process.cwd(),
}: {
  config: Pick<Config, 'database' | 'databaseBackup'>;
  cwd?: string;
}) {
  const { url, encryptionKey } = config.database;

  if (!url.startsWith('file:') || url.includes(':memory:')) {
    return { isSupported: false as const, reason: 'not-a-local-database' as const };
  }

  if (!isNilOrEmptyString(encryptionKey)) {
    return { isSupported: false as const, reason: 'encrypted-database' as const };
  }

  const databasePath = resolve(cwd, fileUrlToPath({ fileUrl: url }));
  const { directory } = config.databaseBackup;
  const backupDirectory = isNilOrEmptyString(directory)
    ? join(dirname(databasePath), 'backups')
    : resolve(cwd, directory);

  return { isSupported: true as const, databasePath, backupDirectory };
}
