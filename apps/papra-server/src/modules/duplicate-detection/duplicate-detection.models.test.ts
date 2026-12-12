import { describe, expect, test } from 'vitest';
import {
  buildDocumentFingerprint,
  buildDuplicateSearchQuery,
  compareFingerprints,
  getDuplicateCheckRunStatus,
  getDuplicateSearchTerms,
  getJaccardSimilarity,
  isDuplicateCheckRunActive,
  isFingerprintComparable,
  orderDuplicatePair,
  shouldWriteDuplicateCheckRunProgress,
  toPercent,
} from './duplicate-detection.models';

// Same values as the defaults of the configuration
const thresholds = { textThreshold: 0.55, numberThreshold: 0.9 };

const invoice = `
  Example Energy Ltd, 12 Sample Street, 10115 Berlin
  Invoice number 2024-118734, customer number 5501234
  Invoice date 03.04.2024, billing period 01.03.2024 to 31.03.2024
  Electricity consumption 312 kWh, base fee 12.50 EUR, energy price 98.34 EUR
  Total amount 110.84 EUR will be debited from your account DE00 1234 5678 9012 3456 78 on 15.04.2024.
  Thank you for choosing Example Energy, your partner for green electricity.
`;

// Same letter scanned again: a few OCR errors, different line breaks
const rescannedInvoice = `
  Example Energy Ltd, 12 Sample Street, 10115 Berlin
  Invoice number 2024-118734, customer number 5501234
  Invoice date 03.04.2024, billing period 01.03.2024 to 31.03.2024
  Electricity consumption 312 kWh, base fee 12.50 EUR, energy prlce 98.34 EUR
  Total amount 110.84 EUR will be debited from your account
  DE00 1234 5678 9012 3456 78 on 15.04.2024.
  Thank you for choosing Example Energy, your partner for green electricity.
`;

// Next month's invoice: same template, different numbers
const nextMonthInvoice = `
  Example Energy Ltd, 12 Sample Street, 10115 Berlin
  Invoice number 2024-121907, customer number 5501234
  Invoice date 03.05.2024, billing period 01.04.2024 to 30.04.2024
  Electricity consumption 287 kWh, base fee 12.50 EUR, energy price 90.46 EUR
  Total amount 102.96 EUR will be debited from your account DE00 1234 5678 9012 3456 78 on 15.05.2024.
  Thank you for choosing Example Energy, your partner for green electricity.
`;

describe('duplicate-detection models', () => {
  describe('buildDocumentFingerprint', () => {
    test('word 3-grams are built from lowercased words of at least two letters', () => {
      const { shingles } = buildDocumentFingerprint({ content: 'The Quick brown fox, a jumps' });

      expect([...shingles]).to.eql(['the quick brown', 'quick brown fox', 'brown fox jumps']);
    });

    test('numbers are normalized to their digits, so formatting differences do not matter', () => {
      const { numbers } = buildDocumentFingerprint({
        content: 'Total 1.234,56 EUR on 03.04.2024, ref 12-34, page 1 of 9',
      });

      expect([...numbers].sort()).to.eql(['03042024', '1234', '123456']);
    });

    test('documents with too little text cannot be compared', () => {
      expect(
        isFingerprintComparable({ fingerprint: buildDocumentFingerprint({ content: 'Scan 1' }) }),
      ).to.eql(false);
      expect(
        isFingerprintComparable({ fingerprint: buildDocumentFingerprint({ content: invoice }) }),
      ).to.eql(true);
    });

    test('a document needs both enough text and enough words to be compared', () => {
      // Long enough, but only numbers, like a scanned table
      const numbersOnly = '12345 67890 '.repeat(20);
      // Enough words, but too short
      const shortText = 'aa bb cc dd ee ff gg';

      expect(
        isFingerprintComparable({
          fingerprint: buildDocumentFingerprint({ content: numbersOnly }),
        }),
      ).to.eql(false);
      expect(
        isFingerprintComparable({ fingerprint: buildDocumentFingerprint({ content: shortText }) }),
      ).to.eql(false);
    });
  });

  describe('getJaccardSimilarity', () => {
    test('the similarity is the size of the intersection divided by the size of the union', () => {
      expect(getJaccardSimilarity(new Set([1, 2, 3]), new Set([2, 3, 4]))).to.eql(0.5);
      expect(getJaccardSimilarity(new Set([1]), new Set([1]))).to.eql(1);
      expect(getJaccardSimilarity(new Set([1]), new Set([2]))).to.eql(0);
    });

    test('an empty set is never similar', () => {
      expect(getJaccardSimilarity(new Set(), new Set())).to.eql(0);
      expect(getJaccardSimilarity(new Set([1]), new Set())).to.eql(0);
    });
  });

  describe('compareFingerprints', () => {
    test('a rescan of the same document with some OCR errors is a duplicate', () => {
      const result = compareFingerprints({
        a: buildDocumentFingerprint({ content: invoice }),
        b: buildDocumentFingerprint({ content: rescannedInvoice }),
        ...thresholds,
      });

      expect(result.isDuplicate).to.eql(true);
      expect(result.numberScore).to.eql(1);
      expect(result.textScore).to.be.greaterThan(0.8);
    });

    test('two documents based on the same template but with different numbers are not duplicates', () => {
      const result = compareFingerprints({
        a: buildDocumentFingerprint({ content: invoice }),
        b: buildDocumentFingerprint({ content: nextMonthInvoice }),
        ...thresholds,
      });

      expect(result.isDuplicate).to.eql(false);
      expect(result.numberScore).to.be.lessThan(0.75);
    });

    test('a monthly invoice repeating most numbers of the previous month is not a duplicate', () => {
      // Customer number, address, phone numbers and prices repeat, only date, invoice number and amount change
      const buildMonthlyInvoice = ({ date, invoiceNumber, amount }: Record<string, string>) => `
        Example Telecom Ltd, 7 Sample Road, 8001 Zurich, phone 044 555 01 23, fax 044 555 01 24
        Customer number 77812345, contract 5512-8890, invoice ${invoiceNumber} dated ${date}
        Mobile subscription 49.90 CHF, data option 19.90 CHF, roaming 9.90 CHF, device rate 39.00 CHF
        Total amount ${amount} CHF, payable within 30 days to account CH93 0076 2011 6238 5295 7.
        Thank you for being our customer, your team at Example Telecom.
      `;

      const april = buildDocumentFingerprint({
        content: buildMonthlyInvoice({
          date: '03.04.2024',
          invoiceNumber: '2024-0412',
          amount: '118.70',
        }),
      });
      const may = buildDocumentFingerprint({
        content: buildMonthlyInvoice({
          date: '03.05.2024',
          invoiceNumber: '2024-0517',
          amount: '124.10',
        }),
      });

      // The text is identical and 75 % of the numbers are the same, a rescan reaches 94 to 100 %
      expect(compareFingerprints({ a: april, b: may, ...thresholds })).to.eql({
        isDuplicate: false,
        textScore: 1,
        numberScore: 0.75,
      });
    });

    test('documents whose text lengths differ by more than a factor of two are never duplicates', () => {
      const result = compareFingerprints({
        a: buildDocumentFingerprint({ content: invoice }),
        b: buildDocumentFingerprint({ content: invoice.repeat(3) }),
        ...thresholds,
      });

      expect(result).to.eql({ isDuplicate: false, textScore: 0, numberScore: null });
    });

    test('when only one of the documents has enough numbers, only the text is compared', () => {
      // Same letter, but the numbers were not recognized in the second scan
      const invoiceWithoutNumbers = invoice.replace(/\d/g, '');

      const result = compareFingerprints({
        a: buildDocumentFingerprint({ content: invoice }),
        b: buildDocumentFingerprint({ content: invoiceWithoutNumbers }),
        ...thresholds,
      });

      expect(result).to.eql({ isDuplicate: true, textScore: 1, numberScore: null });
    });

    test('when a document has too few numbers, only the text is compared, with a higher threshold', () => {
      const letter =
        'Dear neighbour, we would like to invite you to our summer party in the garden behind the house. Bring something to eat if you like, drinks are on us. Kind regards from the whole family';
      const slightlyDifferentLetter = letter.replace('Kind regards', 'Best wishes');

      const identical = compareFingerprints({
        a: buildDocumentFingerprint({ content: letter }),
        b: buildDocumentFingerprint({ content: letter }),
        ...thresholds,
      });

      const different = compareFingerprints({
        a: buildDocumentFingerprint({ content: letter }),
        b: buildDocumentFingerprint({ content: slightlyDifferentLetter }),
        ...thresholds,
      });

      expect(identical).to.eql({ isDuplicate: true, textScore: 1, numberScore: null });
      expect(different.numberScore).to.eql(null);
      expect(different.textScore).to.be.lessThan(0.85);
      expect(different.isDuplicate).to.eql(false);
    });
  });

  describe('getDuplicateSearchTerms', () => {
    test('long numbers are used as search terms, longest first', () => {
      // Dates and amounts are split at punctuation by the full-text index, so they are not used
      expect(getDuplicateSearchTerms({ content: invoice })).to.eql(['5501234', '118734', '10115']);
    });

    test('tokens are split like the full-text index does, so dates and amounts are cut at punctuation', () => {
      expect(
        getDuplicateSearchTerms({
          content: 'Ref 2024-118734, total 12.345,67 EUR, IBAN DE00123456789012345678',
        }),
      ).to.eql(['de00123456789012345678', '118734']);
    });

    test('when there are not enough long numbers, long words are used as a fallback', () => {
      expect(
        getDuplicateSearchTerms({
          content: 'Termination of the subscription, membership number 123456',
        }),
      ).to.eql(['123456', 'subscription', 'termination', 'membership']);
    });

    test('the number of terms is limited', () => {
      expect(getDuplicateSearchTerms({ content: invoice, maxTerms: 2 })).to.have.length(2);
    });
  });

  describe('buildDuplicateSearchQuery', () => {
    test('the query is restricted to the organization and matches any of the terms in the content column', () => {
      expect(
        buildDuplicateSearchQuery({ organizationId: 'org_1', terms: ['118734', 'abc"def'] }),
      ).to.eql('organization_id:"org_1" AND (content:"118734" OR content:"abc def")');
    });
  });

  describe('orderDuplicatePair', () => {
    test('the most recently created document is reported as the duplicate of the older one', () => {
      const older = { id: 'doc_b', createdAt: new Date('2024-01-01') };
      const newer = { id: 'doc_a', createdAt: new Date('2024-02-01') };

      expect(orderDuplicatePair({ a: older, b: newer })).to.eql({
        document: newer,
        duplicateOf: older,
      });
      expect(orderDuplicatePair({ a: newer, b: older })).to.eql({
        document: newer,
        duplicateOf: older,
      });
    });

    test('when both were created at the same time, the id decides so the order is stable', () => {
      const a = { id: 'doc_a', createdAt: new Date('2024-01-01') };
      const b = { id: 'doc_b', createdAt: new Date('2024-01-01') };

      expect(orderDuplicatePair({ a, b })).to.eql({ document: b, duplicateOf: a });
      expect(orderDuplicatePair({ a: b, b: a })).to.eql({ document: b, duplicateOf: a });
    });
  });

  describe('toPercent', () => {
    test('scores are stored as rounded percentages', () => {
      expect(toPercent(0.8765)).to.eql(88);
      expect(toPercent(1)).to.eql(100);
    });
  });

  describe('getDuplicateCheckRunStatus', () => {
    test('a queued or running check without progress for more than 15 minutes is reported as interrupted', () => {
      const startedAtMs = Date.parse('2026-12-12T10:00:00Z');
      const run = { status: 'running' as const, updatedAtMs: startedAtMs };

      expect(getDuplicateCheckRunStatus({ run, nowMs: startedAtMs + 14 * 60_000 })).to.eql(
        'running',
      );
      expect(getDuplicateCheckRunStatus({ run, nowMs: startedAtMs + 16 * 60_000 })).to.eql(
        'interrupted',
      );
      expect(
        getDuplicateCheckRunStatus({
          run: { status: 'queued', updatedAtMs: startedAtMs },
          nowMs: startedAtMs + 16 * 60_000,
        }),
      ).to.eql('interrupted');
    });

    test('a finished check keeps its status however old it is', () => {
      const run = { status: 'done' as const, updatedAtMs: 0 };

      expect(getDuplicateCheckRunStatus({ run, nowMs: Date.parse('2026-12-12T10:00:00Z') })).to.eql(
        'done',
      );
    });
  });

  describe('isDuplicateCheckRunActive', () => {
    test('only a queued or running check blocks a new one', () => {
      expect(isDuplicateCheckRunActive({ status: 'queued' })).to.eql(true);
      expect(isDuplicateCheckRunActive({ status: 'running' })).to.eql(true);
      expect(isDuplicateCheckRunActive({ status: 'done' })).to.eql(false);
      expect(isDuplicateCheckRunActive({ status: 'failed' })).to.eql(false);
      expect(isDuplicateCheckRunActive({ status: 'interrupted' })).to.eql(false);
    });
  });

  describe('shouldWriteDuplicateCheckRunProgress', () => {
    test('the progress is written every 25 documents or after 2 seconds', () => {
      expect(
        shouldWriteDuplicateCheckRunProgress({ checkedCount: 0, lastWrittenAtMs: 0, nowMs: 0 }),
      ).to.eql(true);
      expect(
        shouldWriteDuplicateCheckRunProgress({ checkedCount: 25, lastWrittenAtMs: 0, nowMs: 500 }),
      ).to.eql(true);
      expect(
        shouldWriteDuplicateCheckRunProgress({ checkedCount: 26, lastWrittenAtMs: 0, nowMs: 500 }),
      ).to.eql(false);
      expect(
        shouldWriteDuplicateCheckRunProgress({
          checkedCount: 26,
          lastWrittenAtMs: 0,
          nowMs: 2_000,
        }),
      ).to.eql(true);
    });
  });
});
