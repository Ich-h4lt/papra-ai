import { readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createNoopLogger } from '@crowlog/logger';
import { sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { runMigrations } from '../../migrations/migrations.usecases';
import { setupDatabase } from '../app/database/database';
import { createDisposableTmpDirectory } from '../shared/fs/fs.test-utils';
import { createDatabaseBackup } from './database-backup.usecases';

async function createFileDatabase({ path }: { path: string }) {
  const { db, client } = setupDatabase({ url: pathToFileURL(path).href });
  await runMigrations({ db, logger: createNoopLogger() });

  return { db, client };
}

async function fillDatabase({
  client,
  documentCount,
  contentSize = 1_000,
}: {
  client: ReturnType<typeof setupDatabase>['client'];
  documentCount: number;
  contentSize?: number;
}) {
  await client.execute(
    'CREATE TABLE IF NOT EXISTS backup_test_rows (id INTEGER PRIMARY KEY, content TEXT NOT NULL)',
  );

  for (let offset = 0; offset < documentCount; offset += 100) {
    await client.batch(
      Array.from({ length: Math.min(100, documentCount - offset) }, (_, index) => ({
        sql: 'INSERT INTO backup_test_rows (content) VALUES (?)',
        args: [`row ${offset + index} `.padEnd(contentSize, 'x')],
      })),
      'write',
    );
  }
}

async function countRows({ path }: { path: string }) {
  const { client } = setupDatabase({ url: pathToFileURL(path).href });

  try {
    const { rows } = await client.execute('SELECT count(*) AS count FROM backup_test_rows');
    return Number(rows[0]?.count);
  } finally {
    client.close();
  }
}

describe('database-backup usecases', () => {
  describe('createDatabaseBackup', () => {
    test('a checked copy of the database is stored in the backup directory, readable only by its owner', async () => {
      await using tmp = await createDisposableTmpDirectory({ prefix: 'papra backup tests ' });
      const databasePath = join(tmp.tmpDirectoryPath, 'db.sqlite');
      const backupDirectory = join(tmp.tmpDirectoryPath, 'backups');
      const { client } = await createFileDatabase({ path: databasePath });
      await fillDatabase({ client, documentCount: 50 });
      client.close();

      const backup = await createDatabaseBackup({
        databasePath,
        backupDirectory,
        retentionCount: 14,
        now: new Date('2026-12-11T04:00:00Z'),
      });

      expect(backup).to.deep.include({
        filePath: join(backupDirectory, 'papra-db-2026-12-11T040000Z.sqlite'),
        method: 'file-copy',
        deletedFileNames: [],
      });
      expect(backup.sizeBytes).to.be.greaterThan(0);
      expect(backup.sqliteVersion).to.match(/^\d+\.\d+\.\d+$/);

      expect(await readdir(backupDirectory)).to.eql(['papra-db-2026-12-11T040000Z.sqlite']);
      expect((await stat(backup.filePath)).mode & 0o777).to.eql(0o600);
      expect((await stat(backupDirectory)).mode & 0o777).to.eql(0o700);
      expect(await countRows({ path: backup.filePath })).to.eql(50);
    });

    test(
      'the backup is consistent while the server keeps writing to the database, in rollback journal mode',
      { timeout: 60_000 },
      async () => {
        await using tmp = await createDisposableTmpDirectory();
        const databasePath = join(tmp.tmpDirectoryPath, 'db.sqlite');
        const backupDirectory = join(tmp.tmpDirectoryPath, 'backups');
        const { db, client } = await createFileDatabase({ path: databasePath });
        await fillDatabase({ client, documentCount: 2_000 });

        let isBackupDone = false;
        let successfulWrites = 0;
        const writer = (async () => {
          while (!isBackupDone) {
            // In rollback journal mode, a write that happens exactly while the file is copied fails with SQLITE_BUSY
            await db
              .run(sql`INSERT INTO backup_test_rows (content) VALUES ('concurrent write')`)
              .then(
                () => successfulWrites++,
                () => {},
              );
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
        })();

        const backup = await createDatabaseBackup({
          databasePath,
          backupDirectory,
          retentionCount: 14,
        });
        isBackupDone = true;
        await writer;

        const rowCount = await countRows({ path: backup.filePath });
        client.close();

        expect(backup.method).to.eql('file-copy');
        expect(successfulWrites).to.be.greaterThan(0);
        expect(rowCount).to.be.within(2_000, 2_000 + successfulWrites);
      },
    );

    test(
      'in WAL mode, the backup is created with VACUUM INTO and is a single self-contained file',
      { timeout: 60_000 },
      async () => {
        await using tmp = await createDisposableTmpDirectory();
        const databasePath = join(tmp.tmpDirectoryPath, 'db.sqlite');
        const backupDirectory = join(tmp.tmpDirectoryPath, 'backups');
        const { db, client } = await createFileDatabase({ path: databasePath });
        await client.execute('PRAGMA journal_mode = WAL');
        await fillDatabase({ client, documentCount: 500 });

        let isBackupDone = false;
        let failedWrites = 0;
        const writer = (async () => {
          while (!isBackupDone) {
            await db
              .run(sql`INSERT INTO backup_test_rows (content) VALUES ('concurrent write')`)
              .catch(() => failedWrites++);
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
        })();

        const backup = await createDatabaseBackup({
          databasePath,
          backupDirectory,
          retentionCount: 14,
        });
        isBackupDone = true;
        await writer;
        client.close();

        expect(backup.method).to.eql('vacuum-into');
        expect(failedWrites).to.eql(0);
        expect(await readdir(backupDirectory)).to.eql([backup.filePath.split('/').at(-1)]);
        expect(await countRows({ path: backup.filePath })).to.be.greaterThanOrEqual(500);

        const { client: backupClient } = setupDatabase({
          url: pathToFileURL(backup.filePath).href,
        });
        const { rows } = await backupClient.execute('PRAGMA journal_mode');
        backupClient.close();
        expect(rows[0]?.journal_mode).to.eql('delete');
      },
    );

    test(
      'the server event loop stays responsive during the backup, the work is done in a separate process',
      { timeout: 60_000 },
      async () => {
        await using tmp = await createDisposableTmpDirectory();
        const databasePath = join(tmp.tmpDirectoryPath, 'db.sqlite');
        const { client } = await createFileDatabase({ path: databasePath });
        await fillDatabase({ client, documentCount: 4_000, contentSize: 10_000 });
        client.close();

        let maxEventLoopDelayMs = 0;
        let lastTick = Date.now();
        const interval = setInterval(() => {
          const now = Date.now();
          maxEventLoopDelayMs = Math.max(maxEventLoopDelayMs, now - lastTick - 10);
          lastTick = now;
        }, 10);

        try {
          await createDatabaseBackup({
            databasePath,
            backupDirectory: join(tmp.tmpDirectoryPath, 'backups'),
            retentionCount: 14,
          });
        } finally {
          clearInterval(interval);
        }

        expect(maxEventLoopDelayMs).to.be.lessThan(300);
      },
    );

    test('when the database file is missing, the backup fails without creating a database or leaving files behind', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const databasePath = join(tmp.tmpDirectoryPath, 'missing.sqlite');
      const backupDirectory = join(tmp.tmpDirectoryPath, 'backups');

      await expect(
        createDatabaseBackup({ databasePath, backupDirectory, retentionCount: 14 }),
      ).rejects.toThrow('Database file not found');

      expect(await readdir(tmp.tmpDirectoryPath)).to.eql(['backups']);
      expect(await readdir(backupDirectory)).to.eql([]);
    });

    test('when the database file is not a valid database, the backup fails, no file is left behind and the previous backups are kept', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const databasePath = join(tmp.tmpDirectoryPath, 'db.sqlite');
      const backupDirectory = join(tmp.tmpDirectoryPath, 'backups');
      const { client } = await createFileDatabase({ path: databasePath });
      client.close();
      await createDatabaseBackup({
        databasePath,
        backupDirectory,
        retentionCount: 14,
        now: new Date('2026-12-10T04:00:00Z'),
      });

      await writeFile(databasePath, 'this is not a database'.repeat(1000));

      await expect(
        createDatabaseBackup({
          databasePath,
          backupDirectory,
          retentionCount: 1,
          now: new Date('2026-12-11T04:00:00Z'),
        }),
      ).rejects.toThrow('Database backup process failed');

      expect(await readdir(backupDirectory)).to.eql(['papra-db-2026-12-10T040000Z.sqlite']);
    });

    test('when the integrity check of the copy fails, the copy is discarded and the previous backups are kept', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const databasePath = join(tmp.tmpDirectoryPath, 'db.sqlite');
      const backupDirectory = join(tmp.tmpDirectoryPath, 'backups');
      const { db, client } = await createFileDatabase({ path: databasePath });
      await db.run(
        sql`INSERT INTO documents_fts (document_id, organization_id, name, content) VALUES ('doc_1', 'org_1', 'Invoice', 'Electricity invoice for december')`,
      );
      await createDatabaseBackup({
        databasePath,
        backupDirectory,
        retentionCount: 14,
        now: new Date('2026-12-10T04:00:00Z'),
      });

      // The stored text no longer matches the full-text index, a real corruption detected by the integrity check
      await db.run(sql`UPDATE documents_fts_content SET c3 = 'Water bill' WHERE id = 1`);
      client.close();

      await expect(
        createDatabaseBackup({
          databasePath,
          backupDirectory,
          retentionCount: 1,
          now: new Date('2026-12-11T04:00:00Z'),
        }),
      ).rejects.toThrow(
        'Integrity check of the database copy failed: malformed inverted index for FTS5 table main.documents_fts',
      );

      expect(await readdir(backupDirectory)).to.eql(['papra-db-2026-12-10T040000Z.sqlite']);
    });

    test('older backups beyond the retention count are deleted, other files in the directory are left untouched', async () => {
      await using tmp = await createDisposableTmpDirectory();
      const databasePath = join(tmp.tmpDirectoryPath, 'db.sqlite');
      const backupDirectory = join(tmp.tmpDirectoryPath, 'backups');
      const { client } = await createFileDatabase({ path: databasePath });
      client.close();

      for (const day of ['07', '08', '09', '10']) {
        await createDatabaseBackup({
          databasePath,
          backupDirectory,
          retentionCount: 14,
          now: new Date(`2026-12-${day}T04:00:00Z`),
        });
      }
      await writeFile(join(backupDirectory, 'my-manual-copy.sqlite'), 'keep me');
      await writeFile(
        join(backupDirectory, '.papra-db-2026-12-09T040000Z.sqlite.tmp'),
        'leftover of an interrupted backup',
      );

      const backup = await createDatabaseBackup({
        databasePath,
        backupDirectory,
        retentionCount: 2,
        now: new Date('2026-12-11T04:00:00Z'),
      });

      expect(backup.deletedFileNames.toSorted()).to.eql([
        'papra-db-2026-12-07T040000Z.sqlite',
        'papra-db-2026-12-08T040000Z.sqlite',
        'papra-db-2026-12-09T040000Z.sqlite',
      ]);
      expect((await readdir(backupDirectory)).toSorted()).to.eql([
        'my-manual-copy.sqlite',
        'papra-db-2026-12-10T040000Z.sqlite',
        'papra-db-2026-12-11T040000Z.sqlite',
      ]);
    });
  });
});
