---
'@papra/app': patch
---

Duplicate detection: the Duplicates page shows the progress of "Check existing documents" and when the last check finished, and the server refuses a second check while one is running. The check no longer blocks the server while it runs, and the default `DUPLICATE_DETECTION_NUMBER_THRESHOLD` is now `0.9`, so monthly invoices from the same sender are no longer reported as duplicates.
