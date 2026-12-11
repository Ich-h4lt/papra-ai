---
'@papra/app': patch
---

Near-duplicate detection, opt-in with `DUPLICATE_DETECTION_ENABLED=true`: once its content is extracted, a new document is compared with similar documents found through the full-text index. Possible duplicates, like a letter scanned twice, are listed on a new "Duplicates" page and shown on the document page, where they can be moved to the trash or marked as not a duplicate. Existing documents can be checked from the "Duplicates" page.
