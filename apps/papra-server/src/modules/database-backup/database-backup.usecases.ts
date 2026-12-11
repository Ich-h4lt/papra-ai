import type { RunDatabaseBackupProcess } from './database-backup.process';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createError } from '../shared/errors/errors';
import {
  buildBackupFileName,
  buildTemporaryBackupFileName,
  getBackupFileNamesToDelete,
  isTemporaryBackupFileName,
} from './database-backup.models';
import { runDatabaseBackupProcess } from './database-backup.process';

export async function listBackupDirectory({ backupDirectory }: { backupDirectory: string }) {
  try {
    return await readdir(backupDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }

    throw error;
  }
}

async function removeTemporaryBackupFiles({ backupDirectory }: { backupDirectory: string }) {
  const fileNames = await listBackupDirectory({ backupDirectory });

  await Promise.all(
    fileNames
      .filter((fileName) => isTemporaryBackupFileName({ fileName }))
      .map(async (fileName) => rm(join(backupDirectory, fileName), { force: true })),
  );
}

export async function createDatabaseBackup({
  databasePath,
  backupDirectory,
  retentionCount,
  now = new Date(),
  runBackupProcess = runDatabaseBackupProcess,
}: {
  databasePath: string;
  backupDirectory: string;
  retentionCount: number;
  now?: Date;
  runBackupProcess?: RunDatabaseBackupProcess;
}) {
  const startedAt = Date.now();

  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });

  // Leftovers of an interrupted backup (e.g. the server was stopped during a backup)
  await removeTemporaryBackupFiles({ backupDirectory });

  const fileName = buildBackupFileName({ date: now });
  const filePath = join(backupDirectory, fileName);
  const temporaryFilePath = join(backupDirectory, buildTemporaryBackupFileName({ fileName }));

  let processResult: Awaited<ReturnType<RunDatabaseBackupProcess>>;

  try {
    processResult = await runBackupProcess({ databasePath, targetPath: temporaryFilePath });

    const { integrityCheck } = processResult;

    if (integrityCheck.length !== 1 || integrityCheck[0] !== 'ok') {
      throw createError({
        message: `Integrity check of the database copy failed: ${integrityCheck.slice(0, 5).join('; ')}`,
        code: 'database_backup.integrity_check_failed',
        statusCode: 500,
        isInternal: true,
      });
    }

    await rename(temporaryFilePath, filePath);
  } finally {
    await removeTemporaryBackupFiles({ backupDirectory });
  }

  const { size: sizeBytes } = await stat(filePath);

  const fileNamesToDelete = getBackupFileNamesToDelete({
    fileNames: await listBackupDirectory({ backupDirectory }),
    retentionCount,
    keepFileName: fileName,
  });

  await Promise.all(
    fileNamesToDelete.map(async (name) => rm(join(backupDirectory, name), { force: true })),
  );

  return {
    filePath,
    sizeBytes,
    durationMs: Date.now() - startedAt,
    deletedFileNames: fileNamesToDelete,
    method: processResult.method,
    sqliteVersion: processResult.sqliteVersion,
  };
}
