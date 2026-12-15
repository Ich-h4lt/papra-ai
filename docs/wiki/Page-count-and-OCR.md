papra-ai shows the number of pages of PDF documents and can read the text of a PDF again with OCR.

Both work without configuration. They use Papra's built-in text extraction (`@papra/lecture`) and the OCR languages from `documents.ocrLanguages` (`DOCUMENTS_OCR_LANGUAGES`).

## Page count

The **Info** tab of a PDF document shows **Pages**. The page count is stored when the text of a document is extracted: on upload and when a document is reprocessed.

**Existing documents:** about 5 minutes after the first start with this version, papra-ai reads the page count of all PDFs that do not have one yet, in batches of 50 in the background. Only the page count is read, the text is not extracted again. The log shows `Filled in page counts of PDF documents` per batch. A PDF whose page count cannot be read (e.g. a damaged file) shows no page count; reprocessing the document tries again.

Other file types (images, text, office documents) have no page count.

## Re-read text (OCR)

Papra reads the text layer of a PDF if it has one and only uses OCR for PDFs without text. Some scanners and apps add a poor or incomplete text layer, so parts of the document are missing in the content, the search and AI processing.

**Re-read text (OCR)** renders every page of the PDF and reads it with OCR, also when the PDF has a text layer. It is available for PDFs:

- on the document page, tab **Content**, next to **Reprocess document**,
- in the actions menu (⋮) of the document list.

**What it does:**

- The extracted text (content) is **replaced** with the OCR text. Manual changes to the content are lost.
- The **file stays unchanged**: papra-ai does not add a text layer to the PDF.
- Tagging rules are applied again, the search index and duplicate detection are updated, like after **Reprocess document**.
- It runs in the background. Long documents can take a few minutes; refresh the page to see the new content.
- It counts against the reprocessing rate limit (`documents.reprocessingRateLimit`) and is not available when reprocessing is disabled (`documents.isReprocessingEnabled: false`).

**When to use which:**

| Situation | Action |
| --- | --- |
| The content is empty or the extraction failed | **Reprocess document** (OCR is used anyway when the PDF has no text) |
| The content is incomplete or garbled although the PDF has text | **Re-read text (OCR)** |
| The OCR text is worse than before | **Reprocess document** brings back the text layer |

OCR quality depends on the scan: black and white or grayscale at 300 dpi or more works best. Set `documents.ocrLanguages` to the languages of your documents, e.g. `[deu, eng]`.

**API:** `POST /api/organizations/{organizationId}/documents/{documentId}/reprocess?forceOcr=true` (API key permission `documents:update`). Without `forceOcr`, the route behaves as in Papra. With a content extraction provider other than the built-in one (e.g. Azure Document Intelligence), `forceOcr` has no effect.
