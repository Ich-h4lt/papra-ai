import type { FakeAiProviderReply } from './ai-processing.test-utils';
import { afterEach, describe, expect, test } from 'vitest';
import {
  AiProviderRequestError,
  getRetryDelayMs,
  parseJsonObject,
  requestOpenAiCompatibleJson,
  toAiProviderRequestError,
} from './ai-processing.provider-client';
import { startFakeAiProvider } from './ai-processing.test-utils';

const SECRET = 'customer 987654';

let provider: Awaited<ReturnType<typeof startFakeAiProvider>> | undefined;

afterEach(async () => {
  await provider?.close();
  provider = undefined;
});

async function startWithReplies(replies: FakeAiProviderReply[]) {
  let index = 0;

  provider = await startFakeAiProvider({
    reply: () => replies[Math.min(index++, replies.length - 1)] ?? { kind: 'hang' },
  });

  return provider;
}

async function request({
  maxRetries = 2,
  signal = new AbortController().signal,
}: { maxRetries?: number; signal?: AbortSignal } = {}) {
  return requestOpenAiCompatibleJson({
    baseUrl: provider?.baseUrl ?? '',
    apiKey: 'test-key',
    body: { model: 'fake-model', messages: [] },
    signal,
    maxRetries,
  });
}

async function getError(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }

  throw new Error('Expected an error');
}

describe('ai-processing provider client', () => {
  describe('requestOpenAiCompatibleJson', () => {
    test('returns the parsed answer and the token usage', async () => {
      await startWithReplies([
        {
          kind: 'json',
          content: { sender: 'ACME' },
          usage: { prompt_tokens: 12, completion_tokens: 3 },
        },
      ]);

      expect(await request()).to.eql({
        response: { sender: 'ACME' },
        inputTokens: 12,
        outputTokens: 3,
        attempts: 1,
      });

      const [sent] = provider?.getChatRequests() ?? [];

      expect(sent?.headers.authorization).to.eql('Bearer test-key');
      expect(sent?.body).to.eql({ model: 'fake-model', messages: [] });
    });

    test('an answer wrapped in a markdown code block is accepted', async () => {
      await startWithReplies([
        { kind: 'raw-content', content: '```json\n{"sender": "ACME"}\n```' },
      ]);

      expect((await request()).response).to.eql({ sender: 'ACME' });
    });

    test('rate limits and server errors are retried, respecting retry-after-ms', async () => {
      await startWithReplies([
        { kind: 'error', status: 429, headers: { 'retry-after-ms': '10' } },
        { kind: 'error', status: 503, headers: { 'retry-after-ms': '10' } },
        { kind: 'json', content: { sender: 'ACME' } },
      ]);

      const result = await request();

      expect(result.attempts).to.eql(3);
      expect(provider?.getChatRequests()).to.have.length(3);
    });

    test('after the last retry, the status is kept and the body of the error is not', async () => {
      await startWithReplies([
        {
          kind: 'error',
          status: 500,
          headers: { 'retry-after-ms': '10' },
          body: { error: { message: SECRET } },
        },
      ]);

      const error = await getError(request({ maxRetries: 1 }));

      expect(error).to.be.instanceOf(AiProviderRequestError);
      expect(error).to.include({ kind: 'http', status: 500 });
      expect(JSON.stringify(error) + String(error)).not.to.contain('987654');
      expect(provider?.getChatRequests()).to.have.length(2);
    });

    test('client errors such as a wrong API key are not retried', async () => {
      await startWithReplies([{ kind: 'error', status: 401 }]);

      expect(await getError(request())).to.include({ kind: 'http', status: 401 });
      expect(provider?.getChatRequests()).to.have.length(1);
    });

    test('an answer cut off at the token limit is reported as such', async () => {
      await startWithReplies([
        { kind: 'raw-content', content: '{"sender": "AC', finishReason: 'length' },
      ]);

      expect(await getError(request())).to.include({ kind: 'max_tokens', status: null });
    });

    test('an unreadable answer is reported without its content', async () => {
      await startWithReplies([{ kind: 'raw-content', content: `Sorry, ${SECRET} is unclear` }]);

      const error = await getError(request());

      expect(error).to.include({ kind: 'unreadable' });
      expect(JSON.stringify(error) + String(error)).not.to.contain('987654');
    });

    test('an unreachable provider is reported as connection error after the retries', async () => {
      provider = await startFakeAiProvider();
      const { baseUrl } = provider;

      await provider.close();
      provider = undefined;

      const error = await getError(
        requestOpenAiCompatibleJson({
          baseUrl,
          apiKey: 'k',
          body: {},
          signal: new AbortController().signal,
          maxRetries: 0,
        }),
      );

      expect(error).to.include({ kind: 'connection' });
    });

    test('an abort while waiting for a retry stops at once', async () => {
      await startWithReplies([{ kind: 'error', status: 429, headers: { 'retry-after': '30' } }]);
      const controller = new AbortController();
      const startedAt = Date.now();
      const pending = request({ signal: controller.signal });

      setTimeout(() => controller.abort(), 100);

      const error = await getError(pending);

      expect(error).not.to.be.instanceOf(AiProviderRequestError);
      expect(Date.now() - startedAt).to.be.below(5_000);
      expect(provider?.getChatRequests()).to.have.length(1);
    });
  });

  describe('getRetryDelayMs', () => {
    test('uses retry-after-ms, then retry-after in seconds or as a date, else exponential backoff, at most 30 seconds', () => {
      const now = Date.parse('2026-06-01T12:00:00Z');

      expect(
        getRetryDelayMs({ headers: new Headers({ 'retry-after-ms': '250' }), attempt: 0 }),
      ).to.eql(250);
      expect(getRetryDelayMs({ headers: new Headers({ 'retry-after': '2' }), attempt: 0 })).to.eql(
        2_000,
      );
      expect(
        getRetryDelayMs({
          headers: new Headers({ 'retry-after': 'Mon, 01 Jun 2026 12:00:05 GMT' }),
          attempt: 0,
          now,
        }),
      ).to.eql(5_000);
      expect(
        getRetryDelayMs({ headers: new Headers({ 'retry-after': '3600' }), attempt: 0 }),
      ).to.eql(30_000);
      expect(getRetryDelayMs({ attempt: 0 })).to.eql(1_000);
      expect(getRetryDelayMs({ attempt: 2 })).to.eql(4_000);
      expect(getRetryDelayMs({ attempt: 10 })).to.eql(30_000);
    });
  });

  describe('parseJsonObject', () => {
    test('accepts plain or wrapped JSON objects only', () => {
      expect(parseJsonObject({ text: '{"a":1}' })).to.eql({ a: 1 });
      expect(parseJsonObject({ text: 'Here: {"a":1} done' })).to.eql({ a: 1 });
      expect(parseJsonObject({ text: '[1,2]' })).to.eql(null);
      expect(parseJsonObject({ text: 'nothing' })).to.eql(null);
      expect(parseJsonObject({ text: 42 })).to.eql(null);
    });
  });

  describe('toAiProviderRequestError', () => {
    test('maps TanStack AI errors of version 0.x and 1.x to kinds and status codes without their texts', () => {
      const cases: {
        args: Parameters<typeof toAiProviderRequestError>[0];
        expected: { kind: string; status: number | null };
      }[] = [
        // 0.x: status only at the start of the RUN_ERROR message
        {
          args: { error: new Error('x'), runErrorMessage: `429 ${SECRET}` },
          expected: { kind: 'http', status: 429 },
        },
        {
          args: { error: new Error('x'), runErrorMessage: 'Connection error.' },
          expected: { kind: 'connection', status: null },
        },
        {
          args: {
            error: new Error(`Failed to parse structured output as JSON. Content: ${SECRET}`),
          },
          expected: { kind: 'unreadable', status: null },
        },
        // 1.x: code on the event or on the thrown error
        {
          args: { error: new Error(SECRET), runErrorCode: 'max_tokens' },
          expected: { kind: 'max_tokens', status: null },
        },
        {
          args: { error: Object.assign(new Error(SECRET), { code: '503' }) },
          expected: { kind: 'http', status: 503 },
        },
        {
          args: {
            error: Object.assign(new Error(SECRET), {
              code: 'structured-output-parse-failed',
              rawText: SECRET,
            }),
          },
          expected: { kind: 'unreadable', status: null },
        },
        { args: { error: new Error(SECRET) }, expected: { kind: 'unknown', status: null } },
      ];

      for (const { args, expected } of cases) {
        const error = toAiProviderRequestError(args);

        expect(error, JSON.stringify(args.runErrorMessage ?? args.runErrorCode ?? '')).to.include(
          expected,
        );
        expect(JSON.stringify(error) + String(error)).not.to.contain('987654');
      }
    });
  });
});
