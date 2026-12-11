// Direct client for OpenAI-compatible chat completions, used by AI processing instead of
// TanStack AI: it keeps the HTTP status, detects answers cut off at the token limit, retries
// rate limits and server errors, and its errors never carry provider texts or model output.

export type AiProviderErrorKind = 'http' | 'connection' | 'max_tokens' | 'unreadable' | 'unknown';

export class AiProviderRequestError extends Error {
  kind: AiProviderErrorKind;
  status: number | null;

  constructor({ kind, status = null }: { kind: AiProviderErrorKind; status?: number | null }) {
    super(status ? `AI provider error (HTTP ${status})` : `AI provider request failed (${kind})`);
    this.name = 'AiProviderRequestError';
    this.kind = kind;
    this.status = status;
  }
}

const MAX_RETRY_DELAY_MS = 30_000;
const BASE_RETRY_DELAY_MS = 1_000;

export function isRetryableStatus({ status }: { status: number }) {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

// retry-after-ms, then retry-after in seconds or as a date; otherwise exponential backoff
export function getRetryDelayMs({
  headers,
  attempt,
  now = Date.now(),
}: {
  headers?: Headers;
  attempt: number;
  now?: number;
}) {
  const backoff = Math.min(BASE_RETRY_DELAY_MS * 2 ** attempt, MAX_RETRY_DELAY_MS);
  const retryAfterMs = Number(headers?.get('retry-after-ms') ?? Number.NaN);

  if (Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    return Math.min(retryAfterMs, MAX_RETRY_DELAY_MS);
  }

  const retryAfter = headers?.get('retry-after');

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
    }

    const date = Date.parse(retryAfter);

    if (!Number.isNaN(date)) {
      return Math.min(Math.max(0, date - now), MAX_RETRY_DELAY_MS);
    }
  }

  return backoff;
}

async function waitFor({ ms, signal }: { ms: number; signal: AbortSignal }) {
  signal.throwIfAborted();

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

// Models sometimes wrap JSON in a markdown code block
export function parseJsonObject({ text }: { text: unknown }): Record<string, unknown> | null {
  if (typeof text !== 'string') {
    return null;
  }

  const unwrapped = text
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

  for (const candidate of [
    unwrapped,
    unwrapped.slice(unwrapped.indexOf('{'), unwrapped.lastIndexOf('}') + 1),
  ]) {
    try {
      const value: unknown = JSON.parse(candidate);

      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    } catch {
      // next candidate
    }
  }

  return null;
}

type ChatCompletionResponse = {
  choices?: { finish_reason?: string | null; message?: { content?: unknown } }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
};

function toTokenCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export async function requestOpenAiCompatibleJson({
  baseUrl,
  apiKey,
  body,
  signal,
  maxRetries,
  fetch = globalThis.fetch,
}: {
  baseUrl: string;
  apiKey: string;
  body: Record<string, unknown>;
  signal: AbortSignal;
  maxRetries: number;
  fetch?: typeof globalThis.fetch;
}): Promise<{
  response: Record<string, unknown>;
  inputTokens: number | null;
  outputTokens: number | null;
  attempts: number;
}> {
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

  for (let attempt = 0; ; attempt += 1) {
    let response: Response;

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'authorization': `Bearer ${apiKey}`,
          'content-type': 'application/json',
          'accept': 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }

      if (attempt < maxRetries) {
        await waitFor({ ms: getRetryDelayMs({ attempt }), signal });
        continue;
      }

      throw new AiProviderRequestError({ kind: 'connection' });
    }

    if (!response.ok) {
      // The body may quote the request, it is never read
      await response.body?.cancel().catch(() => {});

      if (attempt < maxRetries && isRetryableStatus({ status: response.status })) {
        await waitFor({ ms: getRetryDelayMs({ headers: response.headers, attempt }), signal });
        continue;
      }

      throw new AiProviderRequestError({ kind: 'http', status: response.status });
    }

    let data: ChatCompletionResponse;

    try {
      data = (await response.json()) as ChatCompletionResponse;
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }

      throw new AiProviderRequestError({ kind: 'unreadable' });
    }

    const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;

    if (choice?.finish_reason === 'length') {
      throw new AiProviderRequestError({ kind: 'max_tokens' });
    }

    const parsed = parseJsonObject({ text: choice?.message?.content });

    if (!parsed) {
      throw new AiProviderRequestError({ kind: 'unreadable' });
    }

    return {
      response: parsed,
      inputTokens: toTokenCount(data.usage?.prompt_tokens),
      outputTokens: toTokenCount(data.usage?.completion_tokens),
      attempts: attempt + 1,
    };
  }
}

// TanStack AI (used for Anthropic) reports provider errors through a RUN_ERROR event (0.x) or a
// `code` on the thrown error (1.x); both may come with provider texts or model output, so only
// the kind of error and the HTTP status are kept.
export function toAiProviderRequestError({
  error,
  runErrorMessage,
  runErrorCode,
}: {
  error: unknown;
  runErrorMessage?: string | null;
  runErrorCode?: string | null;
}) {
  const errorCode = (error as { code?: unknown })?.code;
  const code =
    runErrorCode ??
    (typeof errorCode === 'string' || typeof errorCode === 'number' ? String(errorCode) : null);

  if (code === 'max_tokens') {
    return new AiProviderRequestError({ kind: 'max_tokens' });
  }

  if (code && /^\d{3}$/.test(code)) {
    return new AiProviderRequestError({ kind: 'http', status: Number(code) });
  }

  if (code && /parse|validation|missing-result/.test(code)) {
    return new AiProviderRequestError({ kind: 'unreadable' });
  }

  const message = runErrorMessage ?? '';
  const status = /^(\d{3})\b/.exec(message)?.[1];

  if (status) {
    return new AiProviderRequestError({ kind: 'http', status: Number(status) });
  }

  if (/connection|fetch failed|ECONN|ENOTFOUND|socket/i.test(message)) {
    return new AiProviderRequestError({ kind: 'connection' });
  }

  const errorMessage = error instanceof Error ? error.message : '';

  if (error instanceof SyntaxError || /json|parse|structured output/i.test(errorMessage)) {
    return new AiProviderRequestError({ kind: 'unreadable' });
  }

  return new AiProviderRequestError({ kind: 'unknown' });
}
