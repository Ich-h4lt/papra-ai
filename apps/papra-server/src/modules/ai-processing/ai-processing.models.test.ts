import type { AiProcessingSettings } from './ai-processing.types';
import { describe, expect, test } from 'vitest';
import {
  appendSummaryToNotes,
  buildAiProcessingSystemPrompt,
  buildAiProcessingUserPrompt,
  buildDocumentName,
  cleanAiProcessingResponse,
  DEFAULT_AI_PROCESSING_PROMPT,
  filterModelNames,
  getMissingRequiredFields,
  getWhoNamePart,
  parseSuggestedDate,
  resolveAiProcessingSettings,
} from './ai-processing.models';

const now = new Date('2026-06-15T12:00:00Z');

function buildSettings(overrides: Partial<AiProcessingSettings> = {}): AiProcessingSettings {
  return { ...resolveAiProcessingSettings({ rawSettings: null }), ...overrides };
}

const houseSettings = buildSettings({
  nameTemplate: '{date}-{sender}-{type}-{subject}-{who}',
  typeTagPrefix: 'Type: ',
  whoTagPrefixes: ['Person: ', 'Group: '],
  ignoredTagPrefixes: ['Status: '],
  summaryToNotes: true,
  requiredFields: ['date', 'type', 'who'],
});

const tags = [
  { id: 'tag_invoice', name: 'Type: Invoice', color: '#9FE3D6', description: null },
  { id: 'tag_jane', name: 'Person: Jane', color: '#FFD580', description: 'Jane Doe' },
  { id: 'tag_family', name: 'Group: Jane and John', color: '#FFB0B0', description: null },
  { id: 'tag_acme', name: 'Company: ACME', color: '#A0C4FF', description: 'ACME Corporation' },
  { id: 'tag_status', name: 'Status: reviewed', color: '#000000', description: null },
  { id: 'tag_tax', name: 'Tax', color: '#123456', description: null },
];

describe('ai-processing models', () => {
  describe('resolveAiProcessingSettings', () => {
    test('without stored settings, the defaults apply and the default prompt is used', () => {
      expect(resolveAiProcessingSettings({ rawSettings: null })).to.eql({
        prompt: DEFAULT_AI_PROCESSING_PROMPT,
        isDefaultPrompt: true,
        nameTemplate: null,
        typeTagPrefix: null,
        whoTagPrefixes: [],
        senderTagPrefixes: [],
        ignoredTagPrefixes: [],
        summaryToNotes: false,
        requiredFields: [],
        canCreateNewTags: true,
      });
    });

    test('stored values override the defaults, an empty prompt falls back to the default', () => {
      const settings = resolveAiProcessingSettings({
        rawSettings: {
          prompt: '   ',
          nameTemplate: '{date}-{type}',
          typeTagPrefix: 'Type: ',
          whoTagPrefixes: ['Person: '],
          ignoredTagPrefixes: null,
          summaryToNotes: true,
          requiredFields: ['date', 'unknown' as 'date'],
          canCreateNewTags: false,
        },
      });

      expect(settings.isDefaultPrompt).to.eql(true);
      expect(settings.nameTemplate).to.eql('{date}-{type}');
      expect(settings.requiredFields).to.eql(['date']);
      expect(settings.canCreateNewTags).to.eql(false);
      expect(settings.ignoredTagPrefixes).to.eql([]);
    });
  });

  describe('buildAiProcessingSystemPrompt', () => {
    test('the prompt is followed by the answer format, the types, the people and the tags without ignored and type tags', () => {
      const prompt = buildAiProcessingSystemPrompt({
        settings: { ...houseSettings, prompt: 'Custom rules.' },
        tags,
      });

      expect(prompt).to.eql(
        [
          'Custom rules.',
          '',
          'Answer with a single JSON object with the fields date ("YYYY-MM-DD" or null), dateIsMonthOnly (boolean), sender, type, subject, summary (strings, "" when unknown), who (string or null), tags (array of existing tag names) and newTags (array of objects with name and description).',
          '',
          'Existing types: Invoice',
          '',
          'People and groups (for who): Person: Jane, Group: Jane and John',
          '',
          'Existing tags:',
          '- Person: Jane (Jane Doe)',
          '- Group: Jane and John',
          '- Company: ACME (ACME Corporation)',
          '- Tax',
        ].join('\n'),
      );
    });

    test('without type and who prefixes and without permission to create tags', () => {
      const prompt = buildAiProcessingSystemPrompt({
        settings: buildSettings({ prompt: 'Rules.', canCreateNewTags: false }),
        tags: [],
      });

      expect(prompt).to.contain('Existing tags:\n(none yet)');
      expect(prompt).not.to.contain('Existing types');
      expect(prompt).not.to.contain('People and groups');
      expect(prompt).to.contain('newTags must be an empty array');
    });
  });

  describe('sender tags', () => {
    const senderSettings = { ...houseSettings, senderTagPrefixes: ['Company: ', 'Authority: '] };
    const senderTags = [
      ...tags,
      { id: 'tag_tax_office', name: 'Authority: Tax office', color: '#B5C7D3', description: null },
    ];

    test('the prompt lists the senders and how to name a new one', () => {
      const prompt = buildAiProcessingSystemPrompt({
        settings: { ...senderSettings, prompt: 'Rules.' },
        tags: senderTags,
      });

      expect(prompt).to.contain(
        [
          'Senders (for sender): Company: ACME, Authority: Tax office',
          'For sender, use one name from the list of senders, exactly as written. If none fits, a new name that starts with one of the prefixes "Company:", "Authority:".',
        ].join('\n'),
      );

      const withoutNewTags = buildAiProcessingSystemPrompt({
        settings: { ...senderSettings, prompt: 'Rules.', canCreateNewTags: false },
        tags: [],
      });

      expect(withoutNewTags).to.contain(
        'Senders (for sender): (none yet)\nFor sender, use one name from the list of senders, exactly as written. If none fits: "".',
      );
    });

    test('an existing sender tag is found with or without prefix and gives the sender of the name', () => {
      for (const answer of ['Company: ACME', 'acme', 'ACME ']) {
        const suggestion = cleanAiProcessingResponse({
          response: { sender: answer, type: 'Invoice', tags: [], newTags: [] },
          tags: senderTags,
          settings: senderSettings,
          documentName: 'a.pdf',
          now,
        });

        expect(suggestion.senderTagId).to.eql('tag_acme');
        expect(suggestion.sender).to.eql('ACME');
        expect(suggestion.tagIds).to.eql(['tag_acme']);
        expect(suggestion.newTags).to.eql([]);
      }
    });

    test('an unknown sender becomes one new sender tag, with the prefix of the answer or the first prefix', () => {
      const withPrefix = cleanAiProcessingResponse({
        response: {
          sender: 'Authority: Town hall',
          tags: [],
          newTags: [
            { name: 'Company: Globex', description: '' },
            { name: 'Car', description: '' },
          ],
        },
        tags: senderTags,
        settings: senderSettings,
        documentName: 'a.pdf',
        now,
      });

      expect(withPrefix.senderTagId).to.eql(null);
      expect(withPrefix.sender).to.eql('Town hall');
      // The sender field gives the main sender, a sender tag among the new tags is a further sender
      expect(withPrefix.newTags).to.eql([
        { name: 'Authority: Town hall', description: '', color: '#B5C7D3' },
        { name: 'Company: Globex', description: '', color: '#A0C4FF' },
        { name: 'Car', description: '', color: '#CCCCCC' },
      ]);

      const withoutPrefix = cleanAiProcessingResponse({
        response: { sender: 'Globex', tags: [], newTags: [] },
        tags: senderTags,
        settings: senderSettings,
        documentName: 'a.pdf',
        now,
      });

      expect(withoutPrefix.sender).to.eql('Globex');
      expect(withoutPrefix.newTags).to.eql([
        { name: 'Company: Globex', description: '', color: '#A0C4FF' },
      ]);
    });

    test('the prompt explains further senders', () => {
      const prompt = buildAiProcessingSystemPrompt({
        settings: { ...senderSettings, prompt: 'Rules.' },
        tags: senderTags,
      });

      expect(prompt).to.contain(
        'If the document clearly comes from further senders as well (e.g. an insurer and its broker), put the main sender in sender and add the others to tags (names from the list of senders) or, if they are not in the list, to newTags with one of the prefixes "Company:", "Authority:"; at most 3 further senders.',
      );
    });

    test('further sender tags in tags are kept as tags, the main sender stays in the sender field', () => {
      const suggestion = cleanAiProcessingResponse({
        response: {
          sender: 'Authority: Tax office',
          tags: ['Company: ACME', 'Authority: Tax office', 'Tax'],
          newTags: [],
        },
        tags: senderTags,
        settings: { ...senderSettings, nameTemplate: '{sender}' },
        documentName: 'a.pdf',
        now,
      });

      expect(suggestion.senderTagId).to.eql('tag_tax_office');
      expect(suggestion.sender).to.eql('Tax office');
      expect(suggestion.tagIds).to.eql(['tag_tax', 'tag_tax_office', 'tag_acme']);
      expect(suggestion.name).to.eql('Tax-office.pdf');
    });

    test('without a main sender, the first further sender becomes the main sender', () => {
      const suggestion = cleanAiProcessingResponse({
        response: { sender: '', tags: ['Company: ACME', 'Authority: Tax office'], newTags: [] },
        tags: senderTags,
        settings: senderSettings,
        documentName: 'a.pdf',
        now,
      });

      expect(suggestion.senderTagId).to.eql('tag_acme');
      expect(suggestion.sender).to.eql('ACME');
      expect(suggestion.tagIds).to.eql(['tag_acme', 'tag_tax_office']);
    });

    test('at most 3 further senders, existing ones first, new ones only when new tags are allowed', () => {
      const manySenders = [
        ...senderTags,
        { id: 'tag_s1', name: 'Company: One', color: '#A0C4FF', description: null },
        { id: 'tag_s2', name: 'Company: Two', color: '#A0C4FF', description: null },
        { id: 'tag_s3', name: 'Company: Three', color: '#A0C4FF', description: null },
      ];
      const response = {
        sender: 'ACME',
        tags: ['Company: One', 'Company: Two'],
        newTags: [
          { name: 'Company: Globex', description: '' },
          { name: 'Company: Initech', description: '' },
          { name: 'Company: Three', description: '' },
        ],
      };
      const suggestion = cleanAiProcessingResponse({
        response,
        tags: manySenders,
        settings: senderSettings,
        documentName: 'a.pdf',
        now,
      });

      expect(suggestion.senderTagId).to.eql('tag_acme');
      expect(suggestion.tagIds).to.eql(['tag_acme', 'tag_s1', 'tag_s2']);
      expect(suggestion.newTags.map(({ name }) => name)).to.eql(['Company: Globex']);

      const withoutNewTags = cleanAiProcessingResponse({
        response,
        tags: manySenders,
        settings: { ...senderSettings, canCreateNewTags: false },
        documentName: 'a.pdf',
        now,
      });

      expect(withoutNewTags.tagIds).to.eql(['tag_acme', 'tag_s1', 'tag_s2']);
      expect(withoutNewTags.newTags).to.eql([]);
    });

    test('without permission to create tags, an unknown sender stays empty', () => {
      const suggestion = cleanAiProcessingResponse({
        response: { sender: 'Globex', tags: [], newTags: [] },
        tags: senderTags,
        settings: { ...senderSettings, canCreateNewTags: false },
        documentName: 'a.pdf',
        now,
      });

      expect(suggestion.sender).to.eql('');
      expect(suggestion.senderTagId).to.eql(null);
      expect(suggestion.newTags).to.eql([]);
    });
  });

  describe('buildAiProcessingUserPrompt', () => {
    test('the document text is cut to the configured length', () => {
      expect(
        buildAiProcessingUserPrompt({
          document: { name: 'scan.pdf', content: 'abcdefghij' },
          maxContentChars: 4,
        }),
      ).to.eql('File name: scan.pdf\n\nDocument text:\nabcd');
    });
  });

  describe('parseSuggestedDate', () => {
    test('only real calendar dates between 1900 and next year are accepted', () => {
      expect(parseSuggestedDate({ value: '2026-02-28', now })).to.eql('2026-02-28');
      expect(parseSuggestedDate({ value: '2026-02-30', now })).to.eql(null);
      expect(parseSuggestedDate({ value: '1899-12-31', now })).to.eql(null);
      expect(parseSuggestedDate({ value: '2028-01-01', now })).to.eql(null);
      expect(parseSuggestedDate({ value: '01.02.2026', now })).to.eql(null);
      expect(parseSuggestedDate({ value: null, now })).to.eql(null);
    });
  });

  describe('cleanAiProcessingResponse', () => {
    test('maps the answer to existing tags, the type tag and the who tag and builds the name', () => {
      const suggestion = cleanAiProcessingResponse({
        response: {
          date: '2026-03-01',
          dateIsMonthOnly: true,
          sender: '  ACME  ',
          type: 'invoice',
          subject: 'Electricity 2025',
          summary: 'Yearly statement.\nAmount 42 EUR.',
          who: 'Jane',
          tags: ['Company: ACME', 'tax', 'Unknown tag', 'Status: reviewed', 'Type: Invoice'],
          newTags: [],
        },
        tags,
        settings: houseSettings,
        documentName: 'scan_001.PDF',
        now,
      });

      expect(suggestion).to.eql({
        date: '2026-03-01',
        dateIsMonthOnly: true,
        sender: 'ACME',
        senderTagId: null,
        type: 'Invoice',
        typeTagId: 'tag_invoice',
        subject: 'Electricity 2025',
        summary: 'Yearly statement. Amount 42 EUR.',
        whoTagId: 'tag_jane',
        tagIds: ['tag_acme', 'tag_tax', 'tag_jane'],
        newTags: [],
        name: '20260301-ACME-Invoice-Electricity-2025-Jane.pdf',
      });
    });

    test('an unknown type becomes a new type tag with the color of the existing types', () => {
      const suggestion = cleanAiProcessingResponse({
        response: { type: 'Type: Contract', tags: [], newTags: [] },
        tags,
        settings: houseSettings,
        documentName: 'a.pdf',
        now,
      });

      expect(suggestion.typeTagId).to.eql(null);
      expect(suggestion.type).to.eql('Contract');
      expect(suggestion.newTags).to.eql([
        { name: 'Type: Contract', description: '', color: '#9FE3D6' },
      ]);
    });

    test('new tags: existing names are reused, ignored and type prefixes skipped, at most three, color of the same prefix', () => {
      const suggestion = cleanAiProcessingResponse({
        response: {
          type: '',
          tags: [],
          newTags: [
            { name: 'Company: Globex', description: 'Globex Inc.' },
            { name: 'company: acme', description: '' },
            { name: 'Status: new', description: '' },
            { name: 'Type: Letter', description: '' },
            { name: 'Insurance', description: 'All insurance documents' },
            { name: 'Insurance', description: 'duplicate' },
            { name: 'Car', description: '' },
            { name: 'Too many', description: '' },
          ],
        },
        tags,
        settings: houseSettings,
        documentName: 'a.pdf',
        now,
      });

      expect(suggestion.tagIds).to.eql(['tag_acme']);
      expect(suggestion.newTags).to.eql([
        { name: 'Company: Globex', description: 'Globex Inc.', color: '#A0C4FF' },
        { name: 'Insurance', description: 'All insurance documents', color: '#CCCCCC' },
        { name: 'Car', description: '', color: '#CCCCCC' },
      ]);
    });

    test('nothing new is suggested when the organization does not allow new tags', () => {
      const suggestion = cleanAiProcessingResponse({
        response: { type: 'Contract', tags: [], newTags: [{ name: 'Car', description: '' }] },
        tags,
        settings: { ...houseSettings, canCreateNewTags: false },
        documentName: 'a.pdf',
        now,
      });

      expect(suggestion.newTags).to.eql([]);
      expect(suggestion.type).to.eql('Contract');
      expect(suggestion.typeTagId).to.eql(null);
    });

    test('a missing or broken answer gives an empty suggestion without name', () => {
      expect(
        cleanAiProcessingResponse({
          response: {},
          tags,
          settings: houseSettings,
          documentName: 'a.pdf',
          now,
        }),
      ).to.eql({
        date: null,
        dateIsMonthOnly: false,
        sender: '',
        senderTagId: null,
        type: '',
        typeTagId: null,
        subject: '',
        summary: '',
        whoTagId: null,
        tagIds: [],
        newTags: [],
        name: null,
      });
    });

    test('without who prefixes, the who answer is ignored; month only needs the first day', () => {
      const suggestion = cleanAiProcessingResponse({
        response: {
          date: '2026-03-15',
          dateIsMonthOnly: true,
          who: 'Person: Jane',
          tags: [],
          newTags: [],
        },
        tags,
        settings: buildSettings(),
        documentName: 'a.pdf',
        now,
      });

      expect(suggestion.whoTagId).to.eql(null);
      expect(suggestion.tagIds).to.eql([]);
      expect(suggestion.dateIsMonthOnly).to.eql(false);
      expect(suggestion.name).to.eql(null);
    });
  });

  describe('getWhoNamePart', () => {
    test('the prefix and connecting words are removed', () => {
      expect(getWhoNamePart({ tagName: 'Group: Jane and John', settings: houseSettings })).to.eql(
        'Jane John',
      );
      expect(
        getWhoNamePart({ tagName: 'Group: Jane & John, Max', settings: houseSettings }),
      ).to.eql('Jane John Max');
      expect(getWhoNamePart({ tagName: 'Person: Jane', settings: houseSettings })).to.eql('Jane');
    });
  });

  describe('buildDocumentName', () => {
    const values = {
      date: '2026-03-01',
      sender: 'ACME Inc.',
      type: 'Invoice',
      subject: 'Car/Bike',
      who: 'Jane John',
    };

    test('placeholders are filled, empty parts leave no double separators and the extension is kept', () => {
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
    });

    test('no template or no values: the name stays as it is', () => {
      expect(buildDocumentName({ template: null, currentName: 'a.pdf', values })).to.eql(null);
      expect(
        buildDocumentName({
          template: '{date}-{type}',
          currentName: 'a.pdf',
          values: { date: null, sender: '', type: '', subject: '', who: '' },
        }),
      ).to.eql(null);
    });

    test('the name is limited to 255 characters including the extension', () => {
      const name = buildDocumentName({
        template: '{subject}',
        currentName: 'a.pdf',
        values: { ...values, subject: 'x'.repeat(400) },
      });

      expect(name?.length).to.eql(255);
      expect(name?.endsWith('.pdf')).to.eql(true);
    });
  });

  describe('appendSummaryToNotes', () => {
    test('the summary is added below the existing notes', () => {
      expect(appendSummaryToNotes({ notes: 'Paid.\n\n', summary: 'Yearly statement.' })).to.eql({
        notes: 'Paid.\n\n---\nYearly statement.',
        isTruncated: false,
        isSkipped: false,
      });
      expect(appendSummaryToNotes({ notes: null, summary: 'Yearly statement.' }).notes).to.eql(
        'Yearly statement.',
      );
    });

    test('an empty or already present summary changes nothing', () => {
      expect(appendSummaryToNotes({ notes: 'a', summary: '  ' }).notes).to.eql(null);
      expect(appendSummaryToNotes({ notes: 'x\n\n---\nSame.', summary: 'Same.' }).notes).to.eql(
        null,
      );
    });

    test('the notes stay within 2048 characters', () => {
      const truncated = appendSummaryToNotes({ notes: 'n'.repeat(2000), summary: 's'.repeat(100) });

      expect(truncated.isTruncated).to.eql(true);
      expect(truncated.notes?.length).to.eql(2048);
      expect(truncated.notes?.endsWith('…')).to.eql(true);

      expect(appendSummaryToNotes({ notes: 'n'.repeat(2030), summary: 's'.repeat(100) })).to.eql({
        notes: null,
        isTruncated: false,
        isSkipped: true,
      });
    });
  });

  describe('getMissingRequiredFields', () => {
    test('lists the required fields that are not present', () => {
      expect(
        getMissingRequiredFields({
          requiredFields: ['date', 'type', 'who'],
          values: { date: true, type: false },
        }),
      ).to.eql(['type', 'who']);
    });
  });

  describe('filterModelNames', () => {
    test('embedding and audio models and duplicate names are removed, the default comes first', () => {
      expect(
        filterModelNames({
          modelNames: ['glm-5', 'text-embedding-3', 'z-ai/glm-5', 'whisper-1', 'kolibri', 42, ''],
          defaultModelName: 'kolibri',
        }),
      ).to.eql(['kolibri', 'glm-5']);
    });
  });
});
