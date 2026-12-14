papra-ai creates scheduled, verified backups of Papra's SQLite database.

```yaml
databaseBackup:
  isEnabled: true
  cron: '0 4 * * *'      # every day at 4:00, in the time zone of the container (TZ)
  retentionCount: 14
```

| `papra.config.yaml` | Environment variable | Default | Meaning |
| --- | --- | --- | --- |
| `databaseBackup.isEnabled` | `DATABASE_BACKUP_ENABLED` | `false` | Enables scheduled backups. Only for local, unencrypted SQLite databases. |
| `databaseBackup.cron` | `DATABASE_BACKUP_CRON` | `0 4 * * *` | When to back up, cron expression in the server time zone. |
| `databaseBackup.directory` | `DATABASE_BACKUP_DIRECTORY` | `backups` next to the database | Where to store the backups. With Docker: `/app/app-data/db/backups`, inside the data volume. |
| `databaseBackup.retentionCount` | `DATABASE_BACKUP_RETENTION_COUNT` | `14` | How many backups to keep. |

**What it does:** the backup runs in a separate process, so Papra stays responsive. Each copy is checked with `PRAGMA integrity_check` before it is kept; older backups are deleted after a successful backup. A backup missed because the server was down is made about 10 minutes after the next start. Files are named like `papra-db-2026-12-11T040000Z.sqlite` (UTC).

**What it does not include:** the document files and your configuration and secrets. Back up the document storage and the configuration separately.

**Monitoring:** the log shows `Database backup created` (path, size, duration, deleted old backups) or `Database backup failed` (error). Both messages are stable, so you can alert on them.

**Restoring:**

1. Stop Papra.
2. Move the current database file aside (e.g. `db.sqlite` → `db.sqlite.old`), together with `db.sqlite-wal`, `db.sqlite-shm` or `db.sqlite-journal` if present.
3. Copy the backup to the database location under the database file name (e.g. `app-data/db/db.sqlite`), owned by the user running Papra.
4. Start Papra. Migrations of newer versions are applied on start.

Full details: [database backups guide](https://github.com/Ich-h4lt/papra-ai/blob/main/apps/docs/src/content/docs/03-guides/14-database-backups.mdx) in the repository.
