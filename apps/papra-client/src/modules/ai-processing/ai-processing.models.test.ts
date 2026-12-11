import type { AiProcessingSettings, AiProcessingSuggestion } from './ai-processing.types';
import { describe, expect, test } from 'vitest';
import {
  addNewType,
  buildApplyRequest,
  buildDocumentName,
  computeOverview,
  createReview,
  formatTagPrefixes,
  formatTopValues,
  getMissingReviewFields,
  getWhoNamePart,
  normalizeTagPrefix,
  parseTagPrefixes,
  refreshReview,
  toggleReviewNewTag,
  toggleReviewTag,
  toIsoDate,
} from './ai-processing.models';

const settings: AiProcessingSettings = {
  prompt: 'prompt',
  isDefaultPrompt: true,
  nameTemplate: '{date}-{sender}-{type}-{subject}-{who}',
  typeTagPrefix: 'Type: ',
  whoTagPrefixes: ['Person: ', 'Group: '],
  ignoredTagPrefixes: ['Status: '],
  summaryToNotes: true,
  requiredFields: ['date', 'type', 'who'],
  canCreateNewTags: true,
};

const tags = [
  { id: 'tag_invoice', name: 'Type: Invoice', color: '#9FE3D6' },
  { id: 'tag_letter', name: 'Type: Letter', color: '#9FE3D6' },
  { id: 'tag_jane', name: 'Person: Jane', color: '#FFD580' },
  { id: 'tag_family', name: 'Group: Jane and John', color: '#FFB0B0' },
  { id: 'tag_acme', name: 'Company: ACME', color: '#A0C4FF' },
  { id: 'tag_status', name: 'Status: reviewed', color: '#000000' },
  { id: 'tag_tax', name: 'Tax', color: '#123456' },
];

const tagById = (id: string) => ({
  ...tags.find((tag) => tag.id === id)!,
  description: null,
  documentsCount: 0,
  organizationId: 'org',
  createdAt: new Date(),
  updatedAt: new Date(),
});

function buildDocument(overrides: { name?: string; documentDate?: Date; tagIds?: string[] } = {}) {
  return {
    name: overrides.name ?? 'scan.pdf',
    documentDate: overrides.documentDate,
    tags: (overrides.tagIds ?? []).map(tagById),
  };
}

function buildSuggestion(overrides: Partial<AiProcessingSuggestion> = {}): AiProcessingSuggestion {
  return {
    date: '2026-03-01',
    dateIsMonthOnly: false,
    sender: 'ACME Inc.',
    type: 'Invoice',
    typeTagId: 'tag_invoice',
    subject: 'Car',
    summary: 'An invoice for the car.',
    whoTagId: 'tag_jane',
    tagIds: ['tag_acme'],
    newTags: [],
    name: null,
    ...overrides,
  };
}

describe('ai-processing models', () => {
  describe('buildDocumentName', () => {
    const values = {
      date: '2026-03-01',
      sender: 'ACME Inc.',
      type: 'Invoice',
      subject: 'Car/Bike',
      who: 'Jane John',
    };

    test('works like on the server: placeholders filled, no double separators, extension kept, null without values', () => {
      expect(
        buildDocumentName({
          template: '{date}-{sender}-{type}-{subject}-{who}',
          currentName: 'scan.PDF',
          values,
        }),
      ).to.eql('20260301-ACME-Inc-Invoice-CarBike-Jane-John.pdf');
      expect(
        buildDocumentName({
          template: '{date}-{sender}-{type}-{subject}-{who}',
          currentName: 'scan',
          values: { ...values, date: null, sender: '', subject: '' },
        }),
      ).to.eql('Invoice-Jane-John');
      expect(
        buildDocumentName({
          template: '{type} {date}',
          currentName: 'a.txt',
          values: { ...values, type: '' },
        }),
      ).to.eql('20260301.txt');
      expect(buildDocumentName({ template: null, currentName: 'a.pdf', values })).to.eql(null);
      expect(
        buildDocumentName({
          template: '{date}-{type}',
          currentName: 'a.pdf',
          values: { date: null, sender: '', type: '', subject: '', who: '' },
        }),
      ).to.eql(null);
      expect(
        buildDocumentName({
          template: '{subject}',
          currentName: 'a.pdf',
          values: { ...values, subject: 'x'.repeat(400) },
        }),
      ).to.have.length(255);
    });

    test('who tags become short name parts', () => {
      expect(getWhoNamePart({ tagName: 'Group: Jane & John, Max', settings })).to.eql(
        'Jane John Max',
      );
      expect(getWhoNamePart({ tagName: 'Person: Jane', settings })).to.eql('Jane');
    });
  });

  describe('toIsoDate', () => {
    test('uses the local calendar day', () => {
      expect(toIsoDate(new Date(2026, 0, 5))).to.eql('2026-01-05');
      expect(toIsoDate(undefined)).to.eql('');
    });
  });

  describe('createReview', () => {
    test('existing and suggested tags are selected, type and ignored tags are not shown as chips, the name follows the template', () => {
      const document = buildDocument({ tagIds: ['tag_tax', 'tag_letter', 'tag_status'] });
      const review = createReview({ suggestion: buildSuggestion(), document, settings, tags });

      expect(review.tagIds).to.eql(['tag_tax', 'tag_acme', 'tag_jane']);
      expect(review.selectedTagIds).to.eql(['tag_tax', 'tag_acme', 'tag_jane']);
      expect(review.type).to.eql({ kind: 'tag', tagId: 'tag_invoice' });
      expect(review.who).to.eql('Jane');
      expect(review.name).to.eql('20260301-ACME-Inc-Invoice-Car-Jane.pdf');
      expect(review.date).to.eql('2026-03-01');
    });

    test('a new type from the suggestion is preselected, the current type is kept when nothing is suggested', () => {
      const withNewType = createReview({
        suggestion: buildSuggestion({
          typeTagId: null,
          type: 'Contract',
          newTags: [
            { name: 'Type: Contract', description: '', color: '#9FE3D6' },
            { name: 'Insurance', description: 'Insurance papers', color: '#CCCCCC' },
          ],
        }),
        document: buildDocument(),
        settings,
        tags,
      });

      expect(withNewType.type).to.eql({ kind: 'new', name: 'Type: Contract' });
      expect(withNewType.newTypeNames).to.eql(['Type: Contract']);
      expect(withNewType.newTags).to.eql([
        { name: 'Insurance', description: 'Insurance papers', color: '#CCCCCC', isSelected: true },
      ]);

      const keepsCurrent = createReview({
        suggestion: buildSuggestion({ typeTagId: null, type: '' }),
        document: buildDocument({ tagIds: ['tag_letter'] }),
        settings,
        tags,
      });

      expect(keepsCurrent.type).to.eql({ kind: 'tag', tagId: 'tag_letter' });
    });

    test('without a suggested date the current date of the document is used', () => {
      const review = createReview({
        suggestion: buildSuggestion({ date: null }),
        document: buildDocument({ documentDate: new Date(2025, 11, 24) }),
        settings,
        tags,
      });

      expect(review.date).to.eql('2025-12-24');
    });
  });

  describe('refreshReview', () => {
    test('name and who follow the fields and tags until edited by hand', () => {
      const document = buildDocument();
      let review = createReview({ suggestion: buildSuggestion(), document, settings, tags });

      review = refreshReview({
        review: toggleReviewTag({
          review: { ...review, subject: 'Bike' },
          tagId: 'tag_family',
          isSelected: true,
        }),
        document,
        settings,
        tags,
      });
      expect(review.who).to.eql('Jane Jane John');
      expect(review.name).to.eql('20260301-ACME-Inc-Invoice-Bike-Jane-Jane-John.pdf');

      review = refreshReview({
        review: {
          ...review,
          name: 'my-name.pdf',
          isNameEdited: true,
          who: 'Max',
          isWhoEdited: true,
          subject: 'Other',
        },
        document,
        settings,
        tags,
      });
      expect(review.name).to.eql('my-name.pdf');
      expect(review.who).to.eql('Max');
    });

    test('without a template the current name is kept', () => {
      const document = buildDocument({ name: 'kept.pdf' });
      const review = createReview({
        suggestion: buildSuggestion(),
        document,
        settings: { ...settings, nameTemplate: null },
        tags,
      });

      expect(review.name).to.eql('kept.pdf');
    });
  });

  describe('addNewType', () => {
    test('an existing type is reused, a new one is added once', () => {
      const document = buildDocument();
      const review = createReview({ suggestion: buildSuggestion(), document, settings, tags });

      expect(addNewType({ review, label: 'letter', settings, tags }).type).to.eql({
        kind: 'tag',
        tagId: 'tag_letter',
      });

      const withNew = addNewType({ review, label: '  Tax  notice ', settings, tags });

      expect(withNew.type).to.eql({ kind: 'new', name: 'Type: Tax notice' });
      expect(
        addNewType({ review: withNew, label: 'tax notice', settings, tags }).newTypeNames,
      ).to.eql(['Type: Tax notice']);
    });
  });

  describe('getMissingReviewFields', () => {
    test('date, type and who are checked as configured', () => {
      const document = buildDocument();
      const review = createReview({
        suggestion: buildSuggestion({ date: null, typeTagId: null, type: '', whoTagId: null }),
        document,
        settings,
        tags,
      });

      expect(getMissingReviewFields({ review, settings, tags })).to.eql(['date', 'type', 'who']);

      const complete = toggleReviewTag({
        review: { ...review, date: '2026-01-01', type: { kind: 'tag', tagId: 'tag_letter' } },
        tagId: 'tag_family',
        isSelected: true,
      });

      expect(getMissingReviewFields({ review: complete, settings, tags })).to.eql([]);
    });

    test('a selected new who tag counts, sender and subject must not be blank', () => {
      const review = createReview({
        suggestion: buildSuggestion({
          whoTagId: null,
          sender: ' ',
          newTags: [{ name: 'Person: Max', description: '', color: '#CCCCCC' }],
        }),
        document: buildDocument(),
        settings: { ...settings, requiredFields: ['who', 'sender'] },
        tags,
      });

      expect(
        getMissingReviewFields({
          review,
          settings: { ...settings, requiredFields: ['who', 'sender'] },
          tags,
        }),
      ).to.eql(['sender']);
      expect(
        getMissingReviewFields({
          review: toggleReviewNewTag({ review, name: 'Person: Max', isSelected: false }),
          settings: { ...settings, requiredFields: ['who'] },
          tags,
        }),
      ).to.eql(['who']);
    });
  });

  describe('buildApplyRequest', () => {
    test('only changes are sent: new name and date, added and removed tags, new tags and the summary', () => {
      const document = buildDocument({
        documentDate: new Date(2026, 2, 1),
        tagIds: ['tag_tax', 'tag_letter'],
      });
      let review = createReview({
        suggestion: buildSuggestion({
          newTags: [
            { name: 'Insurance', description: 'd', color: '#CCCCCC' },
            { name: 'Unwanted', description: '', color: '#CCCCCC' },
          ],
        }),
        document,
        settings,
        tags,
      });

      review = toggleReviewTag({ review, tagId: 'tag_tax', isSelected: false });
      review = toggleReviewNewTag({ review, name: 'Unwanted', isSelected: false });

      expect(buildApplyRequest({ review, document, settings, tags })).to.eql({
        name: '20260301-ACME-Inc-Invoice-Car-Jane.pdf',
        addTagIds: ['tag_acme', 'tag_jane', 'tag_invoice'],
        removeTagIds: ['tag_tax'],
        newTags: [{ name: 'Insurance', description: 'd', color: '#CCCCCC' }],
        summary: 'An invoice for the car.',
      });
    });

    test('a new type is created with the color of the other types, a cleared date is sent as null, no summary without summaryToNotes', () => {
      const document = buildDocument({ name: 'x.pdf', documentDate: new Date(2026, 0, 1) });
      const settingsWithoutNotes = { ...settings, summaryToNotes: false, nameTemplate: null };
      const review = addNewType({
        review: {
          ...createReview({
            suggestion: buildSuggestion(),
            document,
            settings: settingsWithoutNotes,
            tags,
          }),
          date: '',
        },
        label: 'Contract',
        settings,
        tags,
      });

      expect(buildApplyRequest({ review, document, settings: settingsWithoutNotes, tags })).to.eql({
        documentDate: null,
        addTagIds: ['tag_acme', 'tag_jane'],
        removeTagIds: [],
        newTags: [{ name: 'Type: Contract', description: '', color: '#9FE3D6' }],
      });
    });
  });

  describe('computeOverview', () => {
    test('counts states, dates, senders, types, tags and models of the current page', () => {
      const document = buildDocument({ documentDate: new Date(2025, 0, 1) });
      const ready = (suggestion: AiProcessingSuggestion) => ({
        document,
        status: 'ready',
        suggestion,
        review: createReview({ suggestion, document, settings, tags }),
        modelId: 'openai://org/fast-model',
        reasoningEffort: 'low',
        durationMs: 2000,
      });

      const overview = computeOverview({
        rows: [
          ready(buildSuggestion()),
          ready(buildSuggestion({ date: '2026-02-01', dateIsMonthOnly: true, whoTagId: null })),
          {
            document,
            status: 'failed',
            suggestion: null,
            review: null,
            modelId: null,
            reasoningEffort: null,
            durationMs: null,
          },
          {
            document,
            status: 'running',
            suggestion: null,
            review: null,
            modelId: null,
            reasoningEffort: null,
            durationMs: null,
          },
        ],
        settings,
        tags,
      });

      expect(overview).to.deep.include({
        documentsCount: 4,
        readyCount: 2,
        failedCount: 1,
        runningCount: 1,
        appliedCount: 0,
        missingFieldsCount: 1,
        averageDurationMs: 2000,
      });
      expect(overview.date).to.eql({ detected: 1, monthOnly: 1, missing: 0, differing: 2 });
      expect(overview.senders).to.eql([['ACME Inc.', 2]]);
      expect(overview.types).to.eql([['Invoice', 2]]);
      expect(overview.models).to.eql([['fast-model (low)', 2]]);
      expect(overview.tags).to.eql([
        ['Company: ACME', 2],
        ['Person: Jane', 1],
      ]);
    });

    test('top values are limited with a hint about the rest', () => {
      expect(
        formatTopValues({
          counts: [
            ['a', 3],
            ['b', 2],
            ['c', 1],
          ],
          top: 2,
          moreLabel: (count) => `+ ${count} more`,
        }),
      ).to.eql('a 3 · b 2 · + 1 more');
    });
  });

  describe('tag prefixes in the settings form', () => {
    test('a colon gets a trailing space, the list is split by commas or lines without duplicates', () => {
      expect(normalizeTagPrefix({ prefix: ' Type:' })).to.eql('Type: ');
      expect(normalizeTagPrefix({ prefix: 'Type: ' })).to.eql('Type: ');
      expect(normalizeTagPrefix({ prefix: 'Doc-' })).to.eql('Doc-');
      expect(parseTagPrefixes({ value: 'Person:, Group: \nPerson: ,  ' })).to.eql([
        'Person: ',
        'Group: ',
      ]);
      expect(formatTagPrefixes({ prefixes: ['Person: ', 'Group: '] })).to.eql('Person:, Group:');
    });
  });
});
