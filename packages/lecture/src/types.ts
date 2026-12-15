import type { DeepPartial } from '@corentinth/chisels';

export type ExtractorConfig = {
  tesseract: {
    languages: string[];
    forceJs?: boolean;
    binary?: string;
  };
  pdf?: {
    // Recognize the text of every rendered page with OCR, also when the PDF has a text layer,
    // e.g. for scans where only a few parts were read
    forceOcr?: boolean;
  };
};

export type PartialExtractorConfig = undefined | DeepPartial<ExtractorConfig>;

export type Logger = {
  debug: (...args: [data: Record<string, unknown>, message: string] | [message: string]) => void;
  info: (...args: [data: Record<string, unknown>, message: string] | [message: string]) => void;
  warn: (...args: [data: Record<string, unknown>, message: string] | [message: string]) => void;
  error: (...args: [data: Record<string, unknown>, message: string] | [message: string]) => void;
};
