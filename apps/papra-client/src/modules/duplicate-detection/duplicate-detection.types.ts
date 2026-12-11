export type DuplicateDocumentSummary = {
  id: string;
  name: string;
  mimeType: string;
  originalSize: number;
  createdAt: Date;
  documentDate?: Date;
};

export type DuplicateFinding = {
  id: string;
  // Similarities in percent, the number score is null when the documents contain too few numbers
  textScore: number;
  numberScore: number | null;
  createdAt: Date;
  // The more recent document, reported as a possible duplicate of the older one
  document: DuplicateDocumentSummary;
  duplicateOf: DuplicateDocumentSummary;
};
