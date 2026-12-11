import { describe, expect, test } from 'vitest';
import { overrideConfig } from '../config/config.test-utils';
import {
  buildBackupFileName,
  buildTemporaryBackupFileName,
  getBackupDateFromFileName,
  getBackupFileNamesToDelete,
  getDatabaseBackupSetup,
  getPreviousScheduledDate,
  isBackupFileName,
  isScheduledBackupMissed,
  isTemporaryBackupFileName,
} from './database-backup.models';

describe('database-backup models', () => {
  describe('buildBackupFileName', () => {
    test('the backup file name contains the UTC date and time of the backup, so that names are unambiguous and sort chronologically', () => {
      expect(buildBackupFileName({ date: new Date('2026-12-11T04:30:05.123Z') })).to.eql(
        'papra-db-2026-12-11T043005Z.sqlite',
      );
    });
  });

  describe('getBackupDateFromFileName', () => {
    test('the date of a backup is read back from its file name', () => {
      expect(getBackupDateFromFileName({ fileName: 'papra-db-2026-12-11T043005Z.sqlite' })).to.eql(
        new Date('2026-12-11T04:30:05Z'),
      );
    });

    test('files that are not backups created by papra have no backup date', () => {
      expect(getBackupDateFromFileName({ fileName: 'db-2026-12-11.sqlite' })).to.eql(undefined);
      expect(
        getBackupDateFromFileName({ fileName: 'papra-db-2026-12-11T043005Z.sqlite.tmp' }),
      ).to.eql(undefined);
      expect(
        getBackupDateFromFileName({ fileName: '.papra-db-2026-12-11T043005Z.sqlite.tmp' }),
      ).to.eql(undefined);
    });
  });

  describe('isBackupFileName and isTemporaryBackupFileName', () => {
    test('only backup files and the temporary files of an interrupted backup are matched, never other files of the directory', () => {
      const fileName = buildBackupFileName({ date: new Date('2026-12-11T04:30:05Z') });
      const temporaryFileName = buildTemporaryBackupFileName({ fileName });

      expect(isBackupFileName({ fileName })).to.eql(true);
      expect(isBackupFileName({ fileName: temporaryFileName })).to.eql(false);
      expect(isBackupFileName({ fileName: 'my-own-copy.sqlite' })).to.eql(false);

      expect(isTemporaryBackupFileName({ fileName: temporaryFileName })).to.eql(true);
      expect(isTemporaryBackupFileName({ fileName: `${temporaryFileName}-journal` })).to.eql(true);
      expect(isTemporaryBackupFileName({ fileName })).to.eql(false);
      expect(isTemporaryBackupFileName({ fileName: 'notes.tmp' })).to.eql(false);
    });
  });

  describe('getBackupFileNamesToDelete', () => {
    test('the most recent backups are kept, older ones are returned for deletion, other files are ignored', () => {
      const fileNames = [
        'papra-db-2026-12-09T040000Z.sqlite',
        'papra-db-2026-12-11T040000Z.sqlite',
        'notes.txt',
        'papra-db-2026-12-10T040000Z.sqlite',
        'db-2026-12-01.sqlite',
        '.papra-db-2026-12-12T040000Z.sqlite.tmp',
      ];

      expect(getBackupFileNamesToDelete({ fileNames, retentionCount: 2 })).to.eql([
        'papra-db-2026-12-09T040000Z.sqlite',
      ]);
      expect(getBackupFileNamesToDelete({ fileNames, retentionCount: 3 })).to.eql([]);
      expect(getBackupFileNamesToDelete({ fileNames, retentionCount: 1 })).to.eql([
        'papra-db-2026-12-10T040000Z.sqlite',
        'papra-db-2026-12-09T040000Z.sqlite',
      ]);
    });

    test('the backup that was just created is never deleted, even if the clock went backwards', () => {
      const fileNames = [
        'papra-db-2026-12-11T040000Z.sqlite',
        'papra-db-2026-12-10T040000Z.sqlite',
      ];

      expect(
        getBackupFileNamesToDelete({
          fileNames,
          retentionCount: 1,
          keepFileName: 'papra-db-2026-12-10T040000Z.sqlite',
        }),
      ).to.eql([]);
    });

    test('at least one backup is always kept', () => {
      const fileNames = [
        'papra-db-2026-12-11T040000Z.sqlite',
        'papra-db-2026-12-10T040000Z.sqlite',
      ];

      expect(getBackupFileNamesToDelete({ fileNames, retentionCount: 0 })).to.eql([
        'papra-db-2026-12-10T040000Z.sqlite',
      ]);
    });
  });

  describe('getPreviousScheduledDate', () => {
    test('returns the last time the cron schedule should have run before the given date', () => {
      expect(
        getPreviousScheduledDate({ cron: '0 4 * * *', now: new Date('2026-12-11T10:00:00Z') }),
      ).to.eql(new Date('2026-12-11T04:00:00Z'));
      expect(
        getPreviousScheduledDate({ cron: '0 4 * * *', now: new Date('2026-12-11T03:00:00Z') }),
      ).to.eql(new Date('2026-12-10T04:00:00Z'));
    });
  });

  describe('isScheduledBackupMissed', () => {
    const cron = '0 4 * * *';
    const now = new Date('2026-12-11T10:00:00Z');

    test('a backup is missed when there is no backup at all', () => {
      expect(isScheduledBackupMissed({ cron, now, fileNames: [] })).to.eql(true);
      expect(
        isScheduledBackupMissed({ cron, now, fileNames: ['notes.txt', 'db-2026-12-11.sqlite'] }),
      ).to.eql(true);
    });

    test('a backup is missed when the latest backup is older than the last scheduled time', () => {
      expect(
        isScheduledBackupMissed({
          cron,
          now,
          fileNames: ['papra-db-2026-12-10T040003Z.sqlite', 'papra-db-2026-12-09T040003Z.sqlite'],
        }),
      ).to.eql(true);
    });

    test('no backup is missed when a backup was created at or after the last scheduled time', () => {
      expect(
        isScheduledBackupMissed({
          cron,
          now,
          fileNames: ['papra-db-2026-12-10T040003Z.sqlite', 'papra-db-2026-12-11T040003Z.sqlite'],
        }),
      ).to.eql(false);
      expect(
        isScheduledBackupMissed({ cron, now, fileNames: ['papra-db-2026-12-11T040000Z.sqlite'] }),
      ).to.eql(false);
      expect(
        isScheduledBackupMissed({ cron, now, fileNames: ['papra-db-2026-12-11T091500Z.sqlite'] }),
      ).to.eql(false);
    });
  });

  describe('getDatabaseBackupSetup', () => {
    test('by default, backups are stored in a backups directory next to the local database file', () => {
      const config = overrideConfig({ database: { url: 'file:./app-data/db/db.sqlite' } });

      expect(getDatabaseBackupSetup({ config, cwd: '/app' })).to.eql({
        isSupported: true,
        databasePath: '/app/app-data/db/db.sqlite',
        backupDirectory: '/app/app-data/db/backups',
      });
    });

    test('the backup directory can be configured, relative paths are resolved from the working directory', () => {
      expect(
        getDatabaseBackupSetup({
          config: overrideConfig({
            database: { url: 'file:///data/db.sqlite' },
            databaseBackup: { directory: '/backups/papra' },
          }),
          cwd: '/app',
        }),
      ).to.eql({
        isSupported: true,
        databasePath: '/data/db.sqlite',
        backupDirectory: '/backups/papra',
      });

      expect(
        getDatabaseBackupSetup({
          config: overrideConfig({
            database: { url: 'file:./db.sqlite' },
            databaseBackup: { directory: './my-backups' },
          }),
          cwd: '/app',
        }),
      ).to.eql({
        isSupported: true,
        databasePath: '/app/db.sqlite',
        backupDirectory: '/app/my-backups',
      });
    });

    test('remote and in-memory databases are not supported', () => {
      expect(
        getDatabaseBackupSetup({
          config: overrideConfig({ database: { url: 'libsql://example.turso.io' } }),
        }),
      ).to.eql({
        isSupported: false,
        reason: 'not-a-local-database',
      });

      expect(
        getDatabaseBackupSetup({ config: overrideConfig({ database: { url: 'file::memory:' } }) }),
      ).to.eql({
        isSupported: false,
        reason: 'not-a-local-database',
      });
    });

    test('encrypted databases are not supported, as a copy would not be encrypted', () => {
      expect(
        getDatabaseBackupSetup({
          config: overrideConfig({
            database: { url: 'file:./db.sqlite', encryptionKey: 'some-key' },
          }),
        }),
      ).to.eql({
        isSupported: false,
        reason: 'encrypted-database',
      });
    });
  });
});
