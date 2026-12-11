---
'@papra/app': patch
---

Added optional scheduled database backups (`DATABASE_BACKUP_ENABLED`): a verified copy of the local SQLite database is created in a separate process on a cron schedule (`DATABASE_BACKUP_CRON`), missed backups are caught up after startup, and only the most recent backups are kept (`DATABASE_BACKUP_RETENTION_COUNT`).
