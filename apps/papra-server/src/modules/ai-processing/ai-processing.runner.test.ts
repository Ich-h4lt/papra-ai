import { afterEach, describe, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { createInMemoryDatabase } from '../app/database/database.test-utils';
import { overrideConfig } from '../config/config.test-utils';
import { createTestLogger } from '../shared/logger/logger.test-utils';
import { ORGANIZATION_ROLES } from '../organizations/organizations.constants';
import { createAiProcessingRepository } from './ai-processing.repository';
import { createAiProcessingRunner } from './ai-processing.runner';
import { documentAiProcessingTable } from './ai-processing.tables';
import { buildAiProcessingTestConfig, startFakeAiProvider } from './ai-processing.test-utils';

const USER_ID = 'usr_111111111111111111111111';
const ORGANIZATION_ID = 'org_111111111111111111111111';
const DOC_1 = 'doc_111111111111111111111111';
const DOC_2 = 'doc_222222222222222222222222';
const DOC_3 = 'doc_333333333333333333333333';
const SECRET_CONTENT = 'Invoice 2026-03-01 from ACME, customer number 987654, amount 42 EUR';

function makeDocument({
  id,
  content = SECRET_CONTENT,
  isDeleted = false,
}: {
  id: string;
  content?: string;
  isDeleted?: boolean;
}) {
  return {
    id,
    name: `${id}.pdf`,
    organizationId: ORGANIZATION_ID,
    mimeType: 'application/pdf',
    originalName: `${id}.pdf`,
    createdBy: USER_ID,
    originalStorageKey: `documents/${id}`,
    originalSha256Hash: `hash${id}`,
    content,
    isDeleted,
  };
}

async function setup({
  documents = [makeDocument({ id: DOC_1 })],
}: { documents?: ReturnType<typeof makeDocument>[] } = {}) {
  return createInMemoryDatabase({
    users: [{ id: USER_ID, email: 'user@example.com' }],
    organizations: [{ id: ORGANIZATION_ID, name: 'Org' }],
    organizationMembers: [
      { organizationId: ORGANIZATION_ID, userId: USER_ID, role: ORGANIZATION_ROLES.OWNER },
    ],
    documents,
    tags: [
      {
        id: 'tag_aaaaaaaaaaaaaaaaaaaaaaaa',
        name: 'Company: ACME',
        normalizedName: 'company: acme',
        color: '#A0C4FF',
        organizationId: ORGANIZATION_ID,
      },
      {
        id: 'tag_bbbbbbbbbbbbbbbbbbbbbbbb',
        name: 'Tax',
        normalizedName: 'tax',
        color: '#123456',
        organizationId: ORGANIZATION_ID,
      },
    ],
  });
}

const validAnswer = {
  date: '2026-03-01',
  dateIsMonthOnly: false,
  sender: 'ACME',
  type: 'Invoice',
  subject: 'Electricity',
  summary: 'Invoice for electricity.',
  who: null,
  tags: ['Company: ACME'],
  newTags: [{ name: 'Electricity', description: 'Power bills' }],
};

let provider: Awaited<ReturnType<typeof startFakeAiProvider>> | undefined;

afterEach(async () => {
  await provider?.close();
  provider = undefined;
});

async function enqueue({
  db,
  documentIds,
  reasoningEffort = 'low',
}: {
  db: Awaited<ReturnType<typeof setup>>['db'];
  documentIds: string[];
  reasoningEffort?: string | null;
}) {
  await createAiProcessingRepository({ db }).enqueueDocuments({
    documentIds,
    organizationId: ORGANIZATION_ID,
    modelId: 'openai://fake-model',
    reasoningEffort,
    userId: USER_ID,
  });
}

async function getRow({
  db,
  documentId,
}: {
  db: Awaited<ReturnType<typeof setup>>['db'];
  documentId: string;
}) {
  const [row] = await db
    .select()
    .from(documentAiProcessingTable)
    .where(eq(documentAiProcessingTable.documentId, documentId));

  return row;
}

describe('ai-processing runner', () => {
  test('a queued document gets a suggestion from the provider through the real adapter, with the configured request options', async () => {
    provider = await startFakeAiProvider({
      reply: () => ({
        kind: 'json',
        content: validAnswer,
        usage: { prompt_tokens: 321, completion_tokens: 54 },
      }),
    });
    const { db } = await setup();
    const { logger, getLogs } = createTestLogger();
    const runner = createAiProcessingRunner({
      db,
      config: overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl })),
      logger,
    });

    await enqueue({ db, documentIds: [DOC_1] });
    await runner.tick();
    await runner.waitForIdle();

    const row = await getRow({ db, documentId: DOC_1 });

    expect(row?.status).to.eql('ready');
    expect(row?.error).to.eql(null);
    expect(row?.inputTokens).to.eql(321);
    expect(row?.outputTokens).to.eql(54);
    expect(row?.suggestion).to.eql({
      date: '2026-03-01',
      dateIsMonthOnly: false,
      sender: 'ACME',
      senderTagId: null,
      type: 'Invoice',
      typeTagId: null,
      subject: 'Electricity',
      summary: 'Invoice for electricity.',
      whoTagId: null,
      tagIds: ['tag_aaaaaaaaaaaaaaaaaaaaaaaa'],
      newTags: [{ name: 'Electricity', description: 'Power bills', color: '#CCCCCC' }],
      name: null,
    });

    const [request] = provider.getChatRequests();
    const body = request?.body as Record<string, any>;

    expect(request?.headers.authorization).to.eql('Bearer test-key');
    expect(body.model).to.eql('fake-model');
    expect(body.temperature).to.eql(0);
    expect(body.max_tokens).to.eql(8000);
    expect(body.reasoning_effort).to.eql('low');
    expect(body.response_format?.type).to.eql('json_schema');
    expect(body.response_format?.json_schema?.strict).to.eql(true);
    expect(body).not.to.have.property('stream');
    expect(body.messages[0].role).to.eql('system');
    expect(body.messages[0].content).to.contain('- Company: ACME');
    expect(body.messages.at(-1).content).to.contain(SECRET_CONTENT);

    // The log tells what happened without any document content
    const logs = JSON.stringify(getLogs());

    expect(logs).to.contain('AI processing suggestion created');
    expect(logs).not.to.contain('987654');
    expect(logs).not.to.contain('Electricity');
  });

  test('without a reasoning effort, none is sent', async () => {
    provider = await startFakeAiProvider({ reply: () => ({ kind: 'json', content: validAnswer }) });
    const { db } = await setup();
    const runner = createAiProcessingRunner({
      db,
      config: overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl })),
      logger: createTestLogger().logger,
    });

    await enqueue({ db, documentIds: [DOC_1], reasoningEffort: null });
    await runner.tick();
    await runner.waitForIdle();

    expect(provider.getChatRequests()[0]?.body).not.to.have.property('reasoning_effort');
  });

  test('an answer that is not JSON fails the job with a message that does not quote the answer', async () => {
    provider = await startFakeAiProvider({
      reply: () => ({ kind: 'raw-content', content: 'Sorry, customer 987654 is unclear' }),
    });
    const { db } = await setup();
    const { logger, getLogs } = createTestLogger();
    const runner = createAiProcessingRunner({
      db,
      config: overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl })),
      logger,
    });

    await enqueue({ db, documentIds: [DOC_1] });
    await runner.tick();
    await runner.waitForIdle();

    const row = await getRow({ db, documentId: DOC_1 });

    expect(row?.status).to.eql('failed');
    expect(row?.error).to.eql('The answer of the AI provider could not be read');
    expect(JSON.stringify(getLogs())).not.to.contain('987654');
  });

  test('a provider error fails the job with the status code only', async () => {
    provider = await startFakeAiProvider({
      reply: () => ({
        kind: 'error',
        status: 400,
        body: { error: { message: 'bad request about customer 987654' } },
      }),
    });
    const { db } = await setup();
    const { logger, getLogs } = createTestLogger();
    const runner = createAiProcessingRunner({
      db,
      config: overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl })),
      logger,
    });

    await enqueue({ db, documentIds: [DOC_1] });
    await runner.tick();
    await runner.waitForIdle();

    const row = await getRow({ db, documentId: DOC_1 });

    expect(row?.status).to.eql('failed');
    expect(row?.error).to.eql('The AI provider returned an error (HTTP 400)');
    expect(JSON.stringify(getLogs())).not.to.contain('987654');
  });

  test('stored errors explain cut off answers and refused API keys', async () => {
    const replies = [
      { kind: 'raw-content', content: '{"sender": "AC', finishReason: 'length' },
      { kind: 'error', status: 401 },
    ] as const;
    let index = 0;

    provider = await startFakeAiProvider({ reply: () => replies[index++] ?? { kind: 'hang' } });
    const { db } = await setup({
      documents: [makeDocument({ id: DOC_1 }), makeDocument({ id: DOC_2 })],
    });
    const config = overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl }));
    const runner = createAiProcessingRunner({
      db,
      config: { ...config, aiProcessing: { ...config.aiProcessing, concurrency: 1 } },
      logger: createTestLogger().logger,
    });

    await enqueue({ db, documentIds: [DOC_1] });
    await runner.tick();
    await runner.waitForIdle();
    await enqueue({ db, documentIds: [DOC_2] });
    await runner.tick();
    await runner.waitForIdle();

    expect((await getRow({ db, documentId: DOC_1 }))?.error).to.eql(
      'The answer was cut off at the output token limit: raise AI_PROCESSING_MAX_OUTPUT_TOKENS or choose less reasoning effort',
    );
    expect((await getRow({ db, documentId: DOC_2 }))?.error).to.eql(
      'The AI provider refused the API key (HTTP 401)',
    );
  });

  test('an unreachable provider fails the job with a connection message', async () => {
    provider = await startFakeAiProvider();
    const { baseUrl } = provider;
    await provider.close();
    provider = undefined;

    const { db } = await setup();
    const config = overrideConfig(buildAiProcessingTestConfig({ baseUrl }));
    const runner = createAiProcessingRunner({ db, config, logger: createTestLogger().logger });

    await enqueue({ db, documentIds: [DOC_1] });
    await runner.tick();
    await runner.waitForIdle();

    const row = await getRow({ db, documentId: DOC_1 });

    expect(row?.status).to.eql('failed');
    expect(row?.error).to.eql('The AI provider could not be reached');
  }, 30_000);

  test('a provider that does not answer in time fails the job with a timeout message', async () => {
    provider = await startFakeAiProvider({ reply: () => ({ kind: 'hang' }) });
    const { db } = await setup();
    const config = overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl }));
    const runner = createAiProcessingRunner({
      db,
      config: { ...config, aiProcessing: { ...config.aiProcessing, timeoutSeconds: 1 } },
      logger: createTestLogger().logger,
    });

    await enqueue({ db, documentIds: [DOC_1] });
    await runner.tick();
    await runner.waitForIdle();

    const row = await getRow({ db, documentId: DOC_1 });

    expect(row?.status).to.eql('failed');
    expect(row?.error).to.eql('The AI provider did not answer within 1 seconds');
  });

  test('a running request is aborted when its job is cancelled and its result is not stored', async () => {
    provider = await startFakeAiProvider({ reply: () => ({ kind: 'hang' }) });
    const { db } = await setup();
    const runner = createAiProcessingRunner({
      db,
      config: overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl })),
      logger: createTestLogger().logger,
    });

    await enqueue({ db, documentIds: [DOC_1] });
    await runner.tick();

    expect(runner.getRunningJobsCount()).to.eql(1);

    await createAiProcessingRepository({ db }).cancelDocuments({
      organizationId: ORGANIZATION_ID,
      documentIds: [DOC_1],
    });
    await runner.tick();
    await runner.waitForIdle();

    const row = await getRow({ db, documentId: DOC_1 });

    expect(row?.status).to.eql('cancelled');
    expect(runner.getRunningJobsCount()).to.eql(0);
  });

  test('no more requests than the configured concurrency run at the same time', async () => {
    provider = await startFakeAiProvider({ reply: () => ({ kind: 'hang' }) });
    const { db } = await setup({
      documents: [
        makeDocument({ id: DOC_1 }),
        makeDocument({ id: DOC_2 }),
        makeDocument({ id: DOC_3 }),
      ],
    });
    const config = overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl }));
    const runner = createAiProcessingRunner({
      db,
      config: { ...config, aiProcessing: { ...config.aiProcessing, concurrency: 2 } },
      logger: createTestLogger().logger,
    });

    await enqueue({ db, documentIds: [DOC_1, DOC_2, DOC_3] });
    await runner.tick();
    await runner.tick();

    expect(runner.getRunningJobsCount()).to.eql(2);

    const statuses = (await db.select().from(documentAiProcessingTable))
      .map(({ status }) => status)
      .sort();

    expect(statuses).to.eql(['queued', 'running', 'running']);

    await runner.stop();
  });

  test('on start, jobs left running by a previous process are queued again', async () => {
    provider = await startFakeAiProvider({ reply: () => ({ kind: 'json', content: validAnswer }) });
    const { db } = await setup();
    const repository = createAiProcessingRepository({ db });

    await enqueue({ db, documentIds: [DOC_1] });
    await repository.claimQueuedJobs({ limit: 1 });

    expect((await getRow({ db, documentId: DOC_1 }))?.status).to.eql('running');

    const runner = createAiProcessingRunner({
      db,
      config: overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl })),
      logger: createTestLogger().logger,
    });

    await runner.start();
    await runner.tick();
    await runner.waitForIdle();
    await runner.stop();

    expect((await getRow({ db, documentId: DOC_1 }))?.status).to.eql('ready');
  });

  test('when AI processing is disabled, the runner does not start', async () => {
    const { db } = await setup();
    const runner = createAiProcessingRunner({
      db,
      config: overrideConfig(),
      logger: createTestLogger().logger,
    });

    expect(await runner.start()).to.eql({ isStarted: false });
  });

  test('a document deleted in the meantime fails its job without calling the provider', async () => {
    provider = await startFakeAiProvider({ reply: () => ({ kind: 'json', content: validAnswer }) });
    const { db } = await setup({ documents: [makeDocument({ id: DOC_1, isDeleted: true })] });
    const runner = createAiProcessingRunner({
      db,
      config: overrideConfig(buildAiProcessingTestConfig({ baseUrl: provider.baseUrl })),
      logger: createTestLogger().logger,
    });

    await enqueue({ db, documentIds: [DOC_1] });
    await runner.tick();
    await runner.waitForIdle();

    expect((await getRow({ db, documentId: DOC_1 }))?.error).to.eql(
      'The document no longer exists',
    );
    expect(provider.getChatRequests()).to.eql([]);
  });
});
