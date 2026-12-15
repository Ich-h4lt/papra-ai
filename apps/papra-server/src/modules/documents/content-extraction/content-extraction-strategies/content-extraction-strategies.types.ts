import type { Config } from '../../../config/config.types';

export type ContentExtractionStrategy = {
  canExtractTextFromDocument: (args: { file: File }) => Promise<boolean>;
  extractTextFromDocument: (args: {
    file: File;
    ocrLanguages?: string[];
    // Read every page of a PDF with OCR, also when it has a text layer (papra-ai)
    forceOcr?: boolean;
  }) => Promise<{
    text: string;
    extractionContext?: Record<string, unknown>;
    pageCount?: number;
  }>;
};

export type ContentExtractionStrategyFactory = (args: {
  config: Config;
}) => ContentExtractionStrategy;
