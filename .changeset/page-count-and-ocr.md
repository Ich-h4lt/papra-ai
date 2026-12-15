---
'@papra/app': patch
---

Page count and "Re-read text (OCR)": PDF documents show their number of pages in the Info tab; it is stored on text extraction and filled in once for existing PDFs in the background. "Re-read text (OCR)" reads every page of a PDF with OCR, also when it has a text layer, and replaces the extracted text; the file stays unchanged. The reprocess route accepts `?forceOcr=true` for this. German translations for "Reprocess document".
