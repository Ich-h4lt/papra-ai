import { createErrorFactory } from '../shared/errors/errors';

export const createAiProcessingDisabledError = createErrorFactory({
  message: 'AI processing is not enabled on this instance',
  code: 'ai_processing.disabled',
  statusCode: 404,
});

export const createAiProcessingModelNotAvailableError = createErrorFactory({
  message: 'The requested AI model is not available',
  code: 'ai_processing.model_not_available',
  statusCode: 400,
});

export const createAiProcessingModelNotConfiguredError = createErrorFactory({
  message: 'No AI model is configured for AI processing',
  code: 'ai_processing.model_not_configured',
  statusCode: 400,
});

export const createAiProcessingReasoningEffortNotAvailableError = createErrorFactory({
  message: 'The requested reasoning effort is not available',
  code: 'ai_processing.reasoning_effort_not_available',
  statusCode: 400,
});

export const createAiProcessingMissingRequiredFieldsError = createErrorFactory({
  message: 'Some required fields are missing',
  code: 'ai_processing.missing_required_fields',
  statusCode: 400,
});

export const createAiProcessingSeveralTypeTagsError = createErrorFactory({
  message: 'A document can only have one type tag',
  code: 'ai_processing.several_type_tags',
  statusCode: 400,
});

export const createAiProcessingNothingToDismissError = createErrorFactory({
  message: 'There is no suggestion to dismiss for this document',
  code: 'ai_processing.nothing_to_dismiss',
  statusCode: 404,
});

export const createUserNotOrganizationOwnerOrAdminError = createErrorFactory({
  message: 'Only owners and admins of the organization can do this',
  code: 'organizations.not_owner_or_admin',
  statusCode: 403,
});
