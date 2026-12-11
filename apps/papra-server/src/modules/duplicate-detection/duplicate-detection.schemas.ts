import { createRegexSchema } from '../shared/schemas/string.schemas';
import { DOCUMENT_DUPLICATE_FINDING_ID_REGEX } from './duplicate-detection.constants';

export const duplicateFindingIdSchema = createRegexSchema(DOCUMENT_DUPLICATE_FINDING_ID_REGEX);
