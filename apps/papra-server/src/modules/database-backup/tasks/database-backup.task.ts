import type { Config } from '../../config/config.types';
import type { TaskServices } from '../../tasks/tasks.services';
import type { RunDatabaseBackupProcess } from '../database-backup.process';
import { createLogger } from '../../shared/logger/logger';
import { IN_MS } from '../../shared/units';
import { getDatabaseBackupSetup, isScheduledBackupMissed } from '../database-backup.models';
import { createDatabaseBackup, listBackupDirectory } from '../database-backup.usecases';

const logger = createLogger({ namespace: 'database-backup:tasks:databaseBackup' });

const unsupportedSetupMessages = {
  'not-a-local-database':
    'Database backups are enabled but only supported for local SQLite databases (file: URL), no backup will be created',
  'encrypted-database':
    'Database backups are enabled but not supported for encrypted databases, no backup will be created',
} as const;

export async function registerDatabaseBackupTask({
  taskServices,
  config,
  catchUpDelayMs = 10 * IN_MS.MINUTE,
  now = () => new Date(),
  runBackupProcess,
}: {
  taskServices: TaskServices;
  config: Config;
  catchUpDelayMs?: number;
  now?: () => Date;
  runBackupProcess?: RunDatabaseBackupProcess;
}) {
  const { isEnabled, cron, retentionCount } = config.databaseBackup;

  if (!isEnabled) {
    logger.debug('Database backups are disabled, skipping task registration');
    return;
  }

  const setup = getDatabaseBackupSetup({ config });

  if (!setup.isSupported) {
    logger.warn({ reason: setup.reason }, unsupportedSetupMessages[setup.reason]);
    return;
  }

  const { databasePath, backupDirectory } = setup;
  const taskName = 'database-backup';
  let isRunning = false;

  taskServices.registerTask({
    taskName,
    handler: async ({ data }) => {
      const trigger = (data as { trigger?: string } | undefined)?.trigger ?? 'schedule';

      if (isRunning) {
        logger.warn({ trigger }, 'A database backup is already running, skipping');
        return;
      }

      isRunning = true;

      try {
        // The scheduled backup may already have run between the startup and the catch-up
        if (
          trigger === 'catch-up' &&
          !isScheduledBackupMissed({
            cron,
            now: now(),
            fileNames: await listBackupDirectory({ backupDirectory }),
          })
        ) {
          logger.info(
            { trigger },
            'A database backup was created since startup, skipping catch-up',
          );
          return;
        }

        const backup = await createDatabaseBackup({
          databasePath,
          backupDirectory,
          retentionCount,
          now: now(),
          runBackupProcess,
        });

        logger.info({ ...backup, trigger }, 'Database backup created');
      } catch (error) {
        // Not rethrown: a failed backup is reported in the logs and retried at the next scheduled time, old backups are kept
        logger.error({ error, trigger, backupDirectory }, 'Database backup failed');
      } finally {
        isRunning = false;
      }
    },
  });

  await taskServices.schedulePeriodicJob({
    scheduleId: `periodic-${taskName}`,
    taskName,
    cron,
    immediate: false,
  });

  logger.info(
    { taskName, cron, backupDirectory, retentionCount },
    'Database backup task registered',
  );

  try {
    const fileNames = await listBackupDirectory({ backupDirectory });

    if (isScheduledBackupMissed({ cron, now: now(), fileNames })) {
      const scheduledAt = new Date(now().getTime() + catchUpDelayMs);

      await taskServices.scheduleJob({
        taskName,
        data: { trigger: 'catch-up' },
        scheduledAt,
      });

      logger.info(
        { scheduledAt },
        'No database backup since the last scheduled time, catching up after startup',
      );
    }
  } catch (error) {
    logger.error({ error, backupDirectory }, 'Could not check for a missed database backup');
  }
}
