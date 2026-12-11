import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { createError } from '../shared/errors/errors';
import { IN_MS } from '../shared/units';

export type DatabaseBackupProcessResult = {
  method: 'file-copy' | 'vacuum-into';
  sqliteVersion: string;
  integrityCheck: string[];
};

export type RunDatabaseBackupProcess = (args: {
  databasePath: string;
  targetPath: string;
}) => Promise<DatabaseBackupProcessResult>;

// Runs in a separate node process with the same libsql client as the server, so that the server event loop is never blocked
// (libsql is synchronous) and the copy is checked with the same SQLite version that the server uses.
// Rollback journal mode (the default): the file is copied while holding a shared lock, which keeps it consistent and only
// blocks writers for the duration of the file copy (milliseconds), the integrity check then runs on the copy without any lock.
// WAL mode: readers don't block writers, VACUUM INTO creates a consistent copy.
const backupProcessScript = `
import { chmodSync, copyFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const firstValue = (row) => String(Object.values(row ?? {})[0] ?? '');

try {
  const { libsqlClientUrl, databasePath, targetPath, busyTimeoutMs } = JSON.parse(process.argv[1]);
  const { createClient } = await import(libsqlClientUrl);

  if (!existsSync(databasePath)) {
    throw new Error('Database file not found: ' + databasePath);
  }

  const source = createClient({ url: pathToFileURL(databasePath).href });
  let method;

  try {
    await source.execute('PRAGMA busy_timeout = ' + Number(busyTimeoutMs));
    const journalMode = firstValue((await source.execute('PRAGMA journal_mode')).rows[0]).toLowerCase();

    if (journalMode === 'wal') {
      method = 'vacuum-into';
      await source.execute({ sql: 'VACUUM INTO ?', args: [targetPath] });
    } else {
      method = 'file-copy';
      await source.execute('BEGIN');
      try {
        await source.execute('SELECT count(*) FROM sqlite_schema');
        copyFileSync(databasePath, targetPath);
      } finally {
        await source.execute('ROLLBACK');
      }
    }
  } finally {
    source.close();
  }

  chmodSync(targetPath, 0o600);

  const copy = createClient({ url: pathToFileURL(targetPath).href });

  try {
    if (method === 'vacuum-into') {
      await copy.execute('PRAGMA journal_mode = DELETE');
    }

    const sqliteVersion = firstValue((await copy.execute('SELECT sqlite_version()')).rows[0]);
    const integrityCheck = (await copy.execute('PRAGMA integrity_check')).rows.map(firstValue);

    process.stdout.write(JSON.stringify({ method, sqliteVersion, integrityCheck }));
  } finally {
    copy.close();
  }
} catch (error) {
  process.stdout.write(JSON.stringify({ error: String(error?.message ?? error).split('\\n')[0] }));
  process.exitCode = 1;
}
`;

function getLibsqlClientUrl() {
  return pathToFileURL(createRequire(import.meta.url).resolve('@libsql/client')).href;
}

export async function runDatabaseBackupProcess({
  databasePath,
  targetPath,
  busyTimeoutMs = 30 * IN_MS.SECOND,
  timeoutMs = 1 * IN_MS.HOUR,
}: {
  databasePath: string;
  targetPath: string;
  busyTimeoutMs?: number;
  timeoutMs?: number;
}): Promise<DatabaseBackupProcessResult> {
  const args = JSON.stringify({
    libsqlClientUrl: getLibsqlClientUrl(),
    databasePath,
    targetPath,
    busyTimeoutMs,
  });

  return new Promise((resolvePromise, rejectPromise) => {
    // NODE_OPTIONS is not passed on, so that modules preloaded into the server (--import, --require) are not loaded in the backup process
    const { NODE_OPTIONS: _nodeOptions, ...env } = process.env;
    const child = spawn(
      process.execPath,
      ['--input-type=module', '--eval', backupProcessScript, args],
      {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });

    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
    }, timeoutMs);

    const fail = (message: string, cause?: unknown) =>
      rejectPromise(
        createError({
          message,
          code: 'database_backup.process_failed',
          statusCode: 500,
          isInternal: true,
          cause,
        }),
      );

    child.on('error', (error) => {
      clearTimeout(timeout);
      fail(`Database backup process could not be started: ${error.message}`, error);
    });

    child.on('close', (code, signal) => {
      clearTimeout(timeout);

      if (signal) {
        fail(
          `Database backup process was terminated (${signal}), the time limit is ${Math.round(timeoutMs / IN_MS.SECOND)} s`,
        );
        return;
      }

      let result: Partial<DatabaseBackupProcessResult> & { error?: string };

      try {
        result = JSON.parse(stdout) as typeof result;
      } catch {
        fail(
          `Database backup process failed (exit code ${code}): ${stderr.trim().split('\n')[0] ?? 'no output'}`,
        );
        return;
      }

      if (code !== 0 || result.error !== undefined || !Array.isArray(result.integrityCheck)) {
        fail(`Database backup process failed: ${result.error ?? `exit code ${code}`}`);
        return;
      }

      resolvePromise(result as DatabaseBackupProcessResult);
    });
  });
}
