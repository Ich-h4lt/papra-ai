import type { TaskServices } from '../../tasks/tasks.services';
import type { RunDatabaseBackupProcess } from '../database-backup.process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { overrideConfig } from '../../config/config.test-utils';
import { createDisposableTmpDirectory } from '../../shared/fs/fs.test-utils';
import { registerDatabaseBackupTask } from './database-backup.task';

type TaskHandler = (args: { data?: unknown }) => Promise<void>;

function createTaskServicesSpy() {
  const registeredTasks = new Map<string, TaskHandler>();
  const periodicJobs: {
    scheduleId: string;
    taskName: string;
    cron: string;
    immediate?: boolean;
  }[] = [];
  const jobs: { taskName: string; data?: unknown; scheduledAt?: Date }[] = [];

  const taskServices = {
    registerTask: ({ taskName, handler }: { taskName: string; handler: TaskHandler }) => {
      registeredTasks.set(taskName, handler);
    },
    schedulePeriodicJob: async (job: (typeof periodicJobs)[number]) => {
      periodicJobs.push(job);
      return { jobId: job.scheduleId };
    },
    scheduleJob: async (job: (typeof jobs)[number]) => {
      jobs.push(job);
      return { jobId: `job-${jobs.length}` };
    },
  } as unknown as TaskServices;

  return { taskServices, registeredTasks, periodicJobs, jobs };
}

// Fake backup process, writes a file at the target path and reports a successful integrity check
const fakeBackupProcess: RunDatabaseBackupProcess = async ({ targetPath }) => {
  await writeFile(targetPath, 'backup');
  return { method: 'file-copy', sqliteVersion: '3.45.1', integrityCheck: ['ok'] };
};

describe('database-backup task', () => {
  describe('registerDatabaseBackupTask', () => {
    test('when database backups are disabled (default), no task is registered', async () => {
      const { taskServices, registeredTasks, periodicJobs, jobs } = createTaskServicesSpy();

      await registerDatabaseBackupTask({ taskServices, config: overrideConfig() });

      expect(registeredTasks.size).to.eql(0);
      expect(periodicJobs).to.eql([]);
      expect(jobs).to.eql([]);
    });

    test('when the database is not supported (remote or encrypted), no task is registered even if backups are enabled', async () => {
      for (const database of [
        { url: 'libsql://example.turso.io' },
        { url: 'file:./db.sqlite', encryptionKey: 'some-key' },
      ]) {
        const { taskServices, registeredTasks, periodicJobs } = createTaskServicesSpy();

        await registerDatabaseBackupTask({
          taskServices,
          config: overrideConfig({ database, databaseBackup: { isEnabled: true } }),
        });

        expect(registeredTasks.size).to.eql(0);
        expect(periodicJobs).to.eql([]);
      }
    });

    test('when enabled, the backup is scheduled with the configured cron and a missing backup is caught up shortly after startup', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const { taskServices, registeredTasks, periodicJobs, jobs } = createTaskServicesSpy();
      const now = new Date('2026-12-11T10:00:00Z');

      await registerDatabaseBackupTask({
        taskServices,
        config: overrideConfig({
          database: { url: pathToFileURL(join(tmp.tmpDirectoryPath, 'db.sqlite')).href },
          databaseBackup: { isEnabled: true, cron: '30 0 * * *' },
        }),
        now: () => now,
        catchUpDelayMs: 10 * 60 * 1_000,
      });

      expect([...registeredTasks.keys()]).to.eql(['database-backup']);
      expect(periodicJobs).to.eql([
        {
          scheduleId: 'periodic-database-backup',
          taskName: 'database-backup',
          cron: '30 0 * * *',
          immediate: false,
        },
      ]);
      expect(jobs).to.eql([
        {
          taskName: 'database-backup',
          data: { trigger: 'catch-up' },
          scheduledAt: new Date('2026-12-11T10:10:00Z'),
        },
      ]);
    });

    test('no catch-up is scheduled when a backup exists since the last scheduled time', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const backupDirectory = join(tmp.tmpDirectoryPath, 'backups');
      await mkdir(backupDirectory);
      await writeFile(join(backupDirectory, 'papra-db-2026-12-11T003000Z.sqlite'), 'backup');
      const { taskServices, periodicJobs, jobs } = createTaskServicesSpy();

      await registerDatabaseBackupTask({
        taskServices,
        config: overrideConfig({
          database: { url: pathToFileURL(join(tmp.tmpDirectoryPath, 'db.sqlite')).href },
          databaseBackup: { isEnabled: true, cron: '30 0 * * *' },
        }),
        now: () => new Date('2026-12-11T10:00:00Z'),
      });

      expect(periodicJobs).to.have.length(1);
      expect(jobs).to.eql([]);
    });

    test('the task creates a backup and keeps the configured number of backups', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const backupDirectory = join(tmp.tmpDirectoryPath, 'my-backups');
      const { taskServices, registeredTasks } = createTaskServicesSpy();
      let now = new Date('2026-12-11T00:30:00Z');

      await registerDatabaseBackupTask({
        taskServices,
        config: overrideConfig({
          database: { url: pathToFileURL(join(tmp.tmpDirectoryPath, 'db.sqlite')).href },
          databaseBackup: { isEnabled: true, directory: backupDirectory, retentionCount: 2 },
        }),
        now: () => now,
        runBackupProcess: fakeBackupProcess,
      });

      const handler = registeredTasks.get('database-backup');

      for (const date of ['2026-12-11T00:30:00Z', '2026-12-12T00:30:00Z', '2026-12-13T00:30:00Z']) {
        now = new Date(date);
        await handler?.({ data: undefined });
      }

      expect((await readdir(backupDirectory)).toSorted()).to.eql([
        'papra-db-2026-12-12T003000Z.sqlite',
        'papra-db-2026-12-13T003000Z.sqlite',
      ]);
    });

    test('the catch-up is skipped when the scheduled backup already ran in the meantime', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const backupDirectory = join(tmp.tmpDirectoryPath, 'backups');
      const { taskServices, registeredTasks, jobs } = createTaskServicesSpy();
      let now = new Date('2026-12-11T03:55:00Z');
      let processCount = 0;

      await registerDatabaseBackupTask({
        taskServices,
        config: overrideConfig({
          database: { url: pathToFileURL(join(tmp.tmpDirectoryPath, 'db.sqlite')).href },
          databaseBackup: { isEnabled: true, cron: '0 4 * * *' },
        }),
        now: () => now,
        runBackupProcess: async (args) => {
          processCount++;
          return fakeBackupProcess(args);
        },
      });

      expect(jobs).to.have.length(1);
      const handler = registeredTasks.get('database-backup');

      now = new Date('2026-12-11T04:00:00Z');
      await handler?.({ data: undefined });

      now = new Date('2026-12-11T04:05:00Z');
      await handler?.({ data: { trigger: 'catch-up' } });

      expect(processCount).to.eql(1);
      expect(await readdir(backupDirectory)).to.eql(['papra-db-2026-12-11T040000Z.sqlite']);
    });

    test('a failing backup does not throw, so that the server and the task worker keep running', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const { taskServices, registeredTasks } = createTaskServicesSpy();

      await registerDatabaseBackupTask({
        taskServices,
        config: overrideConfig({
          database: { url: pathToFileURL(join(tmp.tmpDirectoryPath, 'db.sqlite')).href },
          databaseBackup: { isEnabled: true },
        }),
        runBackupProcess: async () => {
          throw new Error('disk full');
        },
      });

      await expect(
        registeredTasks.get('database-backup')?.({ data: undefined }),
      ).resolves.toBeUndefined();
      expect(await readdir(join(tmp.tmpDirectoryPath, 'backups'))).to.eql([]);
    });

    test('a backup is skipped while another one is still running, e.g. a catch-up overlapping the scheduled time', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const { taskServices, registeredTasks } = createTaskServicesSpy();
      let processCount = 0;
      let releaseFirstBackup: () => void = () => {};
      const isFirstBackupReleased = new Promise<void>((resolve) => {
        releaseFirstBackup = resolve;
      });

      await registerDatabaseBackupTask({
        taskServices,
        config: overrideConfig({
          database: { url: pathToFileURL(join(tmp.tmpDirectoryPath, 'db.sqlite')).href },
          databaseBackup: { isEnabled: true },
        }),
        runBackupProcess: async (args) => {
          processCount++;
          await isFirstBackupReleased;
          return fakeBackupProcess(args);
        },
      });

      const handler = registeredTasks.get('database-backup');
      const firstRun = handler?.({ data: { trigger: 'catch-up' } });
      await new Promise((resolve) => setTimeout(resolve, 50));
      await handler?.({ data: undefined });
      releaseFirstBackup();
      await firstRun;

      expect(processCount).to.eql(1);
      expect(await readdir(join(tmp.tmpDirectoryPath, 'backups'))).to.have.length(1);
    });
  });
});
