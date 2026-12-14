Duplicate detection finds documents that are **almost the same as another one**: the same letter scanned twice, a PDF received by email and the paper version scanned later, a phone photo and a scan of the same document. Papra already rejects exact copies (same file) on upload; these near-duplicates have a different file and slightly different text, so they end up twice in the archive.

No AI is used, and no document content leaves the server or is written to the logs.

Contributed by [@Romano-CH](https://github.com/Romano-CH) (#10, #11, #15).

## Enabling it

```yaml
duplicateDetection:
  isEnabled: true
```

Restart, then open **Duplicates** in the organization menu. To check the documents that existed before, click **Check existing documents** once (owners and admins).

## How it works

1. When a document gets its text (after content extraction, or when its content changes), a background task compares **this document** with the other documents of the organization.
2. **Candidates** come from Papra's full-text index: documents sharing distinctive tokens with it, mainly long numbers such as customer, invoice or contract numbers, or long words if there are too few numbers. At most `maxCandidates` are compared.
3. Each candidate is compared twice:
   - **Text similarity:** how many sequences of three words both documents share (Jaccard similarity of word 3-grams).
   - **Number similarity:** how many of the numbers in both documents are identical.
4. A pair is reported when the text similarity reaches `textThreshold` **and** the number similarity reaches `numberThreshold`. If one of the documents has fewer than 3 numbers, only the text counts, with at least 85 %. Pairs whose text length differs by more than a factor of 2 are skipped.

The number check is what keeps **documents from the same template** apart, such as monthly invoices: their text is nearly identical, but dates, amounts and invoice numbers differ. A rescan of the same document matches on both.

The newer document is reported as the duplicate of the older one.

## Settings

| `papra.config.yaml` | Environment variable | Default | Meaning |
| --- | --- | --- | --- |
| `duplicateDetection.isEnabled` | `DUPLICATE_DETECTION_ENABLED` | `false` | Enables the check, the page and the notice. |
| `duplicateDetection.textThreshold` | `DUPLICATE_DETECTION_TEXT_THRESHOLD` | `0.55` | Minimum text similarity, 0 to 1. |
| `duplicateDetection.numberThreshold` | `DUPLICATE_DETECTION_NUMBER_THRESHOLD` | `0.9` | Minimum number similarity, 0 to 1. |
| `duplicateDetection.maxCandidates` | `DUPLICATE_DETECTION_MAX_CANDIDATES` | `50` | Candidates from the full-text index per document. |

### Choosing the thresholds

The defaults come from a real archive of about 1,800 documents:

- **`numberThreshold`** does most of the work. Monthly invoices from the same sender share most of their numbers (customer number, address, phone numbers, prices) and reached 78–82 % identical numbers. Real rescans reached 94–100 %. Up to 26.7.1-ai.3-rc.2 the default was `0.75`, which reported about 300 pairs, almost all of them monthly invoices; with `0.9`, 40 were left.
- **`textThreshold`** hardly separates them: monthly invoices reached up to 97 % text similarity. A higher value would rather miss paper scans with OCR errors, so keep `0.55` or a value close to it.
- **Too many false findings?** Look at the percentages on the Duplicates page and raise `numberThreshold` slightly.
- **Real duplicates missing?** Usually OCR misread digits, e.g. on short thermal-paper receipts (71–88 % identical numbers in tests). A lower `numberThreshold` would bring back the monthly invoices; better scans help more (black and white, 600 dpi).

After changing a threshold, restart and run **Check existing documents**: open findings are recomputed, pairs marked "Not a duplicate" stay dismissed.

## Duplicates page

- One card per pair: the similarities ("text 77 % similar · numbers 100 % identical"), both documents with name, date added and size, which one was added first.
- **Move to trash** for one of the two (Papra's normal trash, restorable).
- **Not a duplicate:** the finding is closed and the pair is not reported again.
- The menu entry shows the number of open findings.
- **Check existing documents** (owners and admins): checks all documents of the organization in one background task. The page shows the progress ("312 of 1,771 documents checked") and afterwards when the last check finished. A second check cannot be started while one is running; a check without progress for 15 minutes counts as interrupted, e.g. after a restart, and can be started again.

Findings with a document in the trash are hidden and come back when it is restored; they are removed when the document is deleted for good.

## Notice on the document page

A document with an open finding shows a notice "Possible duplicate" with a link to the other document, the similarities and "Not a duplicate".

## Good to know

- Background tasks run one after another. While "Check existing documents" runs, other tasks such as the text extraction of new uploads wait. On about 1,800 documents the check took about 2 minutes. Start it at a quiet time, not right before a scheduled backup.
- Documents with very little text (under 80 characters) are not compared.
- The log shows `Possible duplicates found` (document id and count) and `Duplicate check of the organization completed` (counts and duration).
