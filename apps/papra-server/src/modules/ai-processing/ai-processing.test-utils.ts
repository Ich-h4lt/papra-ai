import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';

export type FakeAiProviderRequest = {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown> | null;
};

export type FakeAiProviderReply =
  | {
      kind: 'json';
      content: unknown;
      usage?: { prompt_tokens: number; completion_tokens: number };
    }
  | { kind: 'raw-content'; content: string; finishReason?: string }
  | { kind: 'error'; status: number; body?: unknown; headers?: Record<string, string> }
  | { kind: 'hang' };

// A local OpenAI-compatible provider for tests: answers /models and /chat/completions with
// canned replies, so the real adapter path (TanStack AI and the OpenAI SDK) is exercised
// without calling a real provider.
export async function startFakeAiProvider({
  models = ['fake-model', 'fake-model-large', 'fake-embedding'],
  reply = () => ({ kind: 'json', content: {} }),
}: {
  models?: string[];
  reply?: (request: FakeAiProviderRequest) => FakeAiProviderReply;
} = {}) {
  const requests: FakeAiProviderRequest[] = [];
  const openResponses = new Set<ServerResponse>();

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];

    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }

    const rawBody = Buffer.concat(chunks).toString('utf8');
    const request: FakeAiProviderRequest = {
      method: req.method ?? 'GET',
      path: req.url ?? '/',
      headers: req.headers,
      body: rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null,
    };

    requests.push(request);

    if (request.path.startsWith('/v1/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({ object: 'list', data: models.map((id) => ({ id, object: 'model' })) }),
      );

      return;
    }

    if (request.path !== '/v1/chat/completions') {
      res.writeHead(404).end();

      return;
    }

    const answer = reply(request);

    if (answer.kind === 'hang') {
      openResponses.add(res);
      res.on('close', () => openResponses.delete(res));

      return;
    }

    if (answer.kind === 'error') {
      res.writeHead(answer.status, { 'content-type': 'application/json', ...answer.headers });
      res.end(JSON.stringify(answer.body ?? { error: { message: 'fake error', type: 'fake' } }));

      return;
    }

    const content = answer.kind === 'json' ? JSON.stringify(answer.content) : answer.content;
    const usage =
      answer.kind === 'json' && answer.usage
        ? answer.usage
        : { prompt_tokens: 100, completion_tokens: 20 };
    const fullUsage = { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens };
    const base = {
      id: 'chatcmpl-fake',
      created: 1_700_000_000,
      model: typeof request.body?.model === 'string' ? request.body.model : '',
    };

    if (request.body?.stream === true) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const events = [
        {
          ...base,
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
        },
        {
          ...base,
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        },
        { ...base, object: 'chat.completion.chunk', choices: [], usage: fullUsage },
      ];

      for (const event of events) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }

      res.end('data: [DONE]\n\n');

      return;
    }

    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        ...base,
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content },
            finish_reason: answer.kind === 'raw-content' ? (answer.finishReason ?? 'stop') : 'stop',
          },
        ],
        usage: fullUsage,
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    getChatRequests: () => requests.filter(({ path }) => path === '/v1/chat/completions'),
    async close() {
      openResponses.forEach((res) => res.destroy());
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export function buildAiProcessingTestConfig({ baseUrl }: { baseUrl: string }) {
  return {
    ai: {
      isEnabled: true,
      adapters: { openai: { baseUrl, apiKey: 'test-key' } },
    },
    aiProcessing: {
      isEnabled: true,
      defaultModelId: 'openai://fake-model',
      reasoningEffortLevels: ['low', 'high'],
      defaultReasoningEffort: 'low',
      pollIntervalMs: 20,
      timeoutSeconds: 5,
      maxRetries: 0,
    },
  };
}
