import type { ContentExtractionStrategy } from '../content-extraction-strategies.types';
import { extractTextFromFile } from '@papra/lecture';

export function buildLectureContentExtractionStrategy(): ContentExtractionStrategy {
  return {
    canExtractTextFromDocument: async () => true,

    extractTextFromDocument: async ({ file, ocrLanguages, forceOcr }) => {
      const { textContent, extractorType, pageCount } = await extractTextFromFile({
        file,
        config: { tesseract: { languages: ocrLanguages }, pdf: { forceOcr } },
      });

      return {
        text: textContent ?? '',
        extractionContext: { extractorType },
        pageCount,
      };
    },
  };
}
