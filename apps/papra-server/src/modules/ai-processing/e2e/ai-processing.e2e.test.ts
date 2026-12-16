import { afterEach, describe, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { createInMemoryDatabase } from '../../app/database/database.test-utils';
import { createServer } from '../../app/server';
import { createTestServerDependencies } from '../../app/server.test-utils';
import { overrideConfig } from '../../config/config.test-utils';
import { documentsTable } from '../../documents/documents.table';
import { ORGANIZATION_ROLES } from '../../organizations/organizations.constants';
import { createTestLogger } from '../../shared/logger/logger.test-utils';
import { documentsTagsTable, tagsTable } from '../../tags/tags.table';
import { createAiProcessingRunner } from '../ai-processing.runner';
import { documentAiProcessingTable } from '../ai-processing.tables';
import { buildAiProcessingTestConfig, startFakeAiProvider } from '../ai-processing.test-utils';

const OWNER_ID = 'usr_111111111111111111111111';
const MEMBER_ID = 'usr_222222222222222222222222';
const ADMIN_ID = 'usr_333333333333333333333333';
const OUTSIDER_ID = 'usr_444444444444444444444444';
const ORG_ID = 'org_111111111111111111111111';
const OTHER_ORG_ID = 'org_222222222222222222222222';
const DOC_1 = 'doc_111111111111111111111111';
const DOC_2 = 'doc_222222222222222222222222';
const DOC_OTHER_ORG = 'doc_999999999999999999999999';
const TAG_TYPE_INVOICE = 'tag_111111111111111111111111';
const TAG_TYPE_LETTER = 'tag_222222222222222222222222';
const TAG_JANE = 'tag_333333333333333333333333';
const TAG_REVIEWED = 'tag_444444444444444444444444';
const TAG_ACME = 'tag_555555555555555555555555';

function makeDocument({
  id,
  organizationId = ORG_ID,
  notes = null,
}: {
  id: string;
  organizationId?: string;
  notes?: string | null;
}) {
  return {
    id,
    name: `${id}.pdf`,
    organizationId,
    mimeType: 'application/pdf',
    originalName: `${id}.pdf`,
    createdBy: OWNER_ID,
    originalStorageKey: `documents/${id}`,
    originalSha256Hash: `hash${id}`,
    content: 'Invoice from ACME for Jane',
    notes,
  };
}

function makeTag({ id, name, color = '#AAAAAA' }: { id: string; name: string; color?: string }) {
  return { id, name, normalizedName: name.toLowerCase(), color, organizationId: ORG_ID };
}

let provider: Awaited<ReturnType<typeof startFakeAiProvider>> | undefined;

afterEach(async () => {
  await provider?.close();
  provider = undefined;
});

async function setup({ isEnabled = true }: { isEnabled?: boolean } = {}) {
  provider = await startFakeAiProvider({
    models: ['fake-model', 'fake-model-large', 'text-embedding-small'],
    reply: () => ({
      kind: 'json',
      content: {
        date: '2026-03-01',
        dateIsMonthOnly: false,
        sender: 'ACME',
        type: 'Invoice',
        subject: 'Power',
        summary: 'Power bill.',
        who: 'Jane',
        tags: ['Company: ACME'],
        newTags: [],
      },
    }),
  });

  const { db } = await createInMemoryDatabase({
    users: [
      { id: OWNER_ID, email: 'owner@example.com' },
      { id: MEMBER_ID, email: 'member@example.com' },
      { id: ADMIN_ID, email: 'admin@example.com' },
      { id: OUTSIDER_ID, email: 'outsider@example.com' },
    ],
    organizations: [
      { id: ORG_ID, name: 'Org' },
      { id: OTHER_ORG_ID, name: 'Other org' },
    ],
    organizationMembers: [
      { organizationId: ORG_ID, userId: OWNER_ID, role: ORGANIZATION_ROLES.OWNER },
      { organizationId: ORG_ID, userId: MEMBER_ID, role: ORGANIZATION_ROLES.MEMBER },
      { organizationId: ORG_ID, userId: ADMIN_ID, role: ORGANIZATION_ROLES.ADMIN },
      { organizationId: OTHER_ORG_ID, userId: OUTSIDER_ID, role: ORGANIZATION_ROLES.OWNER },
    ],
    documents: [
      makeDocument({ id: DOC_1, notes: 'Paid.' }),
      makeDocument({ id: DOC_2 }),
      makeDocument({ id: DOC_OTHER_ORG, organizationId: OTHER_ORG_ID }),
    ],
    tags: [
      makeTag({ id: TAG_TYPE_INVOICE, name: 'Type: Invoice', color: '#9FE3D6' }),
      makeTag({ id: TAG_TYPE_LETTER, name: 'Type: Letter', color: '#9FE3D6' }),
      makeTag({ id: TAG_JANE, name: 'Person: Jane' }),
      makeTag({ id: TAG_REVIEWED, name: 'Status: reviewed' }),
      makeTag({ id: TAG_ACME, name: 'Company: ACME', color: '#A0C4FF' }),
    ],
  });

  const baseConfig = overrideConfig({
    env: 'test',
    ...buildAiProcessingTestConfig({ baseUrl: provider.baseUrl }),
  });
  const config = isEnabled
    ? baseConfig
    : { ...baseConfig, aiProcessing: { ...baseConfig.aiProcessing, isEnabled: false } };
  const { app } = createServer(createTestServerDependencies({ db, config }));
  const runner = createAiProcessingRunner({ db, config, logger: createTestLogger().logger });

  const request = async ({
    path,
    method = 'GET',
    body,
    userId = OWNER_ID,
    token,
  }: {
    path: string;
    method?: string;
    body?: unknown;
    userId?: string;
    token?: string;
  }) =>
    app.request(
      path,
      {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      token ? undefined : { loggedInUserId: userId },
    );

  const createApiKey = async (permissions: string[]) => {
    const response = await request({
      path: '/api/api-keys',
      method: 'POST',
      body: { name: 'Key', permissions },
    });

    expect(response.status).toBe(200);

    return ((await response.json()) as { token: string }).token;
  };

  const saveHouseSettings = async () => {
    const response = await request({
      path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
      method: 'PUT',
      body: {
        prompt: 'House rules.',
        nameTemplate: '{date}-{sender}-{type}-{subject}-{who}',
        typeTagPrefix: 'Type: ',
        whoTagPrefixes: ['Person: '],
        ignoredTagPrefixes: ['Status: '],
        summaryToNotes: true,
        requiredFields: ['date', 'type', 'who'],
      },
    });

    expect(response.status).toBe(200);
  };

  return { db, app, request, createApiKey, runner, saveHouseSettings };
}

describe('ai-processing e2e', () => {
  describe('availability', () => {
    test('all routes answer 404 when AI processing is disabled', async () => {
      const { request } = await setup({ isEnabled: false });

      for (const path of [
        `/api/organizations/${ORG_ID}/ai-processing/settings`,
        `/api/organizations/${ORG_ID}/ai-processing/models`,
        `/api/organizations/${ORG_ID}/ai-processing/documents`,
        `/api/organizations/${ORG_ID}/documents/${DOC_1}/ai-processing`,
      ]) {
        const response = await request({ path });

        expect(response.status, path).toBe(404);
        expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
          'ai_processing.disabled',
        );
      }
    });

    test('requests without login are refused', async () => {
      const { app } = await setup();
      const response = await app.request(`/api/organizations/${ORG_ID}/ai-processing/settings`);

      expect(response.status).toBe(401);
    });
  });

  describe('settings', () => {
    test('up to 20 sender tag prefixes can be saved', async () => {
      const { request } = await setup();
      const prefixes = (count: number) =>
        Array.from({ length: count }, (_, index) => `Sender ${index + 1}: `);

      const withTwenty = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
        method: 'PUT',
        body: { senderTagPrefixes: prefixes(20) },
      });
      const { settings } = (await withTwenty.json()) as {
        settings: { senderTagPrefixes: string[] };
      };

      expect(withTwenty.status).toBe(200);
      expect(settings.senderTagPrefixes).toHaveLength(20);

      const withTwentyOne = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
        method: 'PUT',
        body: { senderTagPrefixes: prefixes(21) },
      });

      expect(withTwentyOne.status).toBe(400);
    });

    test('members read the settings, owners and admins change them, members cannot', async () => {
      const { request } = await setup();

      const initial = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
        userId: MEMBER_ID,
      });
      const initialBody = (await initial.json()) as {
        settings: { isDefaultPrompt: boolean; prompt: string };
        defaultPrompt: string;
      };

      expect(initial.status).toBe(200);
      expect(initialBody.settings.isDefaultPrompt).toBe(true);
      expect(initialBody.settings.prompt).toBe(initialBody.defaultPrompt);

      const byMember = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
        method: 'PUT',
        body: { prompt: 'Mine.' },
        userId: MEMBER_ID,
      });

      expect(byMember.status).toBe(403);

      const byAdmin = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
        method: 'PUT',
        body: {
          prompt: '  Our rules.  ',
          typeTagPrefix: 'Type: ',
          requiredFields: ['date', 'date', 'type'],
        },
        userId: ADMIN_ID,
      });
      const { settings } = (await byAdmin.json()) as { settings: Record<string, unknown> };

      expect(byAdmin.status).toBe(200);
      expect(settings.prompt).toBe('Our rules.');
      expect(settings.isDefaultPrompt).toBe(false);
      expect(settings.typeTagPrefix).toBe('Type: ');
      expect(settings.requiredFields).toEqual(['date', 'type']);

      const reset = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
        method: 'PUT',
        body: { prompt: null },
      });

      expect(
        ((await reset.json()) as { settings: { isDefaultPrompt: boolean; typeTagPrefix: string } })
          .settings,
      ).toMatchObject({
        isDefaultPrompt: true,
        typeTagPrefix: 'Type: ',
      });
    });

    test('users of another organization can neither read nor change the settings', async () => {
      const { request } = await setup();

      const read = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
        userId: OUTSIDER_ID,
      });
      const write = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
        method: 'PUT',
        body: { prompt: 'x' },
        userId: OUTSIDER_ID,
      });

      expect(read.status).toBe(403);
      expect(write.status).toBe(403);
    });

    test('invalid settings are refused', async () => {
      const { request } = await setup();

      for (const body of [
        { prompt: 'x'.repeat(20_001) },
        { requiredFields: ['color'] },
        { whoTagPrefixes: [''] },
        { unknownField: true },
      ]) {
        const response = await request({
          path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
          method: 'PUT',
          body,
        });

        expect(response.status, JSON.stringify(body).slice(0, 50)).toBe(400);
      }
    });
  });

  describe('models', () => {
    test('the models come live from the provider, without embedding models, the default first', async () => {
      const { request } = await setup();
      const response = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/models`,
        userId: MEMBER_ID,
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        models: [
          { id: 'openai://fake-model', isDefault: true },
          { id: 'openai://fake-model-large', isDefault: false },
        ],
        defaultModelId: 'openai://fake-model',
        reasoningEffortLevels: ['low', 'high'],
        defaultReasoningEffort: 'low',
      });
    });
  });

  describe('suggestions', () => {
    test('a suggestion is queued, created in the background and shown in the list and on the document', async () => {
      const { request, runner, saveHouseSettings } = await setup();

      await saveHouseSettings();

      const queued = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/suggestions`,
        method: 'POST',
        body: {
          documentIds: [DOC_1],
          modelId: 'openai://fake-model-large',
          reasoningEffort: 'high',
        },
        userId: MEMBER_ID,
      });

      expect(queued.status).toBe(200);
      expect(await queued.json()).toEqual({
        queuedDocumentIds: [DOC_1],
        modelId: 'openai://fake-model-large',
        reasoningEffort: 'high',
      });

      await runner.tick();
      await runner.waitForIdle();

      const onDocument = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_1}/ai-processing`,
      });
      const { aiProcessing } = (await onDocument.json()) as { aiProcessing: Record<string, any> };

      expect(aiProcessing.status).toBe('ready');
      expect(aiProcessing.modelId).toBe('openai://fake-model-large');
      expect(aiProcessing.suggestion).toMatchObject({
        date: '2026-03-01',
        typeTagId: TAG_TYPE_INVOICE,
        whoTagId: TAG_JANE,
        tagIds: [TAG_ACME, TAG_JANE, TAG_TYPE_INVOICE].filter((id) => id !== TAG_TYPE_INVOICE),
        name: '20260301-ACME-Invoice-Power-Jane.pdf',
      });

      const list = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/documents?pageSize=10`,
      });
      const listBody = (await list.json()) as {
        documents: {
          id: string;
          content?: string;
          aiProcessing: { status: string } | null;
          tags: unknown[];
        }[];
        documentsCount: number;
      };

      expect(listBody.documentsCount).toBe(2);
      expect(
        listBody.documents
          .map(({ id, aiProcessing }) => [id, aiProcessing?.status ?? null])
          .sort(([a], [b]) => String(a).localeCompare(String(b))),
      ).toEqual([
        [DOC_1, 'ready'],
        [DOC_2, null],
      ]);
      expect(listBody.documents[0]).not.toHaveProperty('content');
      expect(listBody.documents[0]).toHaveProperty('tags');

      const request0 = provider?.getChatRequests()[0]?.body as Record<string, any>;

      expect(request0.model).toBe('fake-model-large');
      expect(request0.reasoning_effort).toBe('high');
      expect(request0.messages[0].content).toContain('House rules.');
      expect(request0.messages[0].content).not.toContain('Status: reviewed');
    });

    test('models outside the provider list, unknown reasoning efforts and foreign documents are refused', async () => {
      const { request, db } = await setup();

      const unknownModel = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/suggestions`,
        method: 'POST',
        body: { documentIds: [DOC_1], modelId: 'openai://not-offered' },
      });
      const unknownEffort = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/suggestions`,
        method: 'POST',
        body: { documentIds: [DOC_1], reasoningEffort: 'extreme' },
      });
      const foreignDocument = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/suggestions`,
        method: 'POST',
        body: { documentIds: [DOC_OTHER_ORG] },
      });
      const otherOrganization = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/suggestions`,
        method: 'POST',
        body: { documentIds: [DOC_1] },
        userId: OUTSIDER_ID,
      });

      expect(unknownModel.status).toBe(400);
      expect(unknownEffort.status).toBe(400);
      expect(foreignDocument.status).toBe(404);
      expect(otherOrganization.status).toBe(403);
      expect(await db.select().from(documentAiProcessingTable)).toEqual([]);
    });

    test('queued suggestions can be cancelled, a dismissed suggestion keeps the document open', async () => {
      const { request, runner } = await setup();

      await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/suggestions`,
        method: 'POST',
        body: { documentIds: [DOC_1, DOC_2] },
      });

      const cancel = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/suggestions/cancel`,
        method: 'POST',
        body: { documentIds: [DOC_2] },
      });

      expect(await cancel.json()).toEqual({ cancelledDocumentIds: [DOC_2] });

      await runner.tick();
      await runner.waitForIdle();

      expect(provider?.getChatRequests()).toHaveLength(1);

      const dismiss = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_1}/ai-processing/dismiss`,
        method: 'POST',
      });

      expect(dismiss.status).toBe(204);

      const dismissAgain = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_1}/ai-processing/dismiss`,
        method: 'POST',
      });

      expect(dismissAgain.status).toBe(404);

      const open = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/documents?filter=open`,
      });

      expect(((await open.json()) as { documentsCount: number }).documentsCount).toBe(2);
    });
  });

  describe('apply', () => {
    test('the reviewed values are written to the document, the type is replaced and the document counts as reviewed', async () => {
      const { request, db, saveHouseSettings } = await setup();

      await saveHouseSettings();
      await db.insert(documentsTagsTable).values([{ documentId: DOC_1, tagId: TAG_TYPE_LETTER }]);

      const response = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_1}/ai-processing/apply`,
        method: 'POST',
        userId: MEMBER_ID,
        body: {
          name: '20260301-ACME-Invoice-Power-Jane.pdf',
          documentDate: '2026-03-01',
          addTagIds: [TAG_TYPE_INVOICE, TAG_JANE],
          removeTagIds: [],
          newTags: [{ name: 'Company: Globex', description: 'Globex Inc.', color: '#a0c4ff' }],
          summary: 'Power bill for March.',
        },
      });

      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        document: { name: string; notes: string; documentDate: string; tags: { name: string }[] };
        notes: unknown;
      };

      expect(body.document.name).toBe('20260301-ACME-Invoice-Power-Jane.pdf');
      expect(body.document.documentDate).toBe('2026-03-01T00:00:00.000Z');
      expect(body.document.notes).toBe('Paid.\n\n---\nPower bill for March.');
      expect(body.document.tags.map(({ name }) => name).sort()).toEqual([
        'Company: Globex',
        'Person: Jane',
        'Type: Invoice',
      ]);
      expect(body.notes).toEqual({ isTruncated: false, isSkipped: false });

      const [createdTag] = await db
        .select()
        .from(tagsTable)
        .where(eq(tagsTable.name, 'Company: Globex'));

      expect(createdTag?.color).toBe('#A0C4FF');

      const [row] = await db
        .select()
        .from(documentAiProcessingTable)
        .where(eq(documentAiProcessingTable.documentId, DOC_1));

      expect(row?.status).toBe('applied');
      expect(row?.reviewedBy).toBe(MEMBER_ID);

      const reviewed = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/documents?filter=reviewed`,
      });

      expect(
        ((await reviewed.json()) as { documents: { id: string }[] }).documents.map(({ id }) => id),
      ).toEqual([DOC_1]);
    });

    test('missing required fields and two types at once are refused without changing anything', async () => {
      const { request, db, saveHouseSettings } = await setup();

      await saveHouseSettings();

      const missing = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_2}/ai-processing/apply`,
        method: 'POST',
        body: { name: 'new.pdf', addTagIds: [TAG_TYPE_INVOICE] },
      });

      expect(missing.status).toBe(400);
      expect(
        ((await missing.json()) as { error: { code: string; message: string } }).error,
      ).toEqual({
        code: 'ai_processing.missing_required_fields',
        message: 'Some required fields are missing: date, who',
      });

      const twoTypes = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_2}/ai-processing/apply`,
        method: 'POST',
        body: {
          documentDate: '2026-01-01',
          addTagIds: [TAG_TYPE_INVOICE, TAG_TYPE_LETTER, TAG_JANE],
        },
      });

      expect(twoTypes.status).toBe(400);

      const [document] = await db.select().from(documentsTable).where(eq(documentsTable.id, DOC_2));

      expect(document?.name).toBe(`${DOC_2}.pdf`);
      expect(document?.documentDate).toBe(null);
      expect(
        await db.select().from(documentsTagsTable).where(eq(documentsTagsTable.documentId, DOC_2)),
      ).toEqual([]);
    });

    test('with sender tag prefixes, a required sender needs a sender tag', async () => {
      const { request } = await setup();

      const saved = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
        method: 'PUT',
        body: { senderTagPrefixes: ['Company: '], requiredFields: ['sender'] },
      });

      expect(saved.status).toBe(200);
      expect(
        ((await saved.json()) as { settings: { senderTagPrefixes: string[] } }).settings
          .senderTagPrefixes,
      ).toEqual(['Company: ']);

      const withoutSender = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_2}/ai-processing/apply`,
        method: 'POST',
        body: { addTagIds: [TAG_JANE] },
      });

      expect(withoutSender.status).toBe(400);
      expect(((await withoutSender.json()) as { error: { message: string } }).error.message).toBe(
        'Some required fields are missing: sender',
      );

      const withSender = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_2}/ai-processing/apply`,
        method: 'POST',
        body: { addTagIds: [TAG_ACME] },
      });

      expect(withSender.status).toBe(200);
    });

    test('documents and tags of other organizations cannot be used', async () => {
      const { request } = await setup();

      const foreignDocument = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_OTHER_ORG}/ai-processing/apply`,
        method: 'POST',
        body: { name: 'x.pdf' },
      });
      const outsider = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_1}/ai-processing/apply`,
        method: 'POST',
        body: { name: 'x.pdf' },
        userId: OUTSIDER_ID,
      });

      expect(foreignDocument.status).toBe(404);
      expect(outsider.status).toBe(403);
    });

    test('a tag of another organization is refused before any new tag is created', async () => {
      const { request, db } = await setup();

      await db.insert(tagsTable).values({
        id: 'tag_999999999999999999999999',
        name: 'Foreign',
        normalizedName: 'foreign',
        color: '#000000',
        organizationId: OTHER_ORG_ID,
      });

      const response = await request({
        path: `/api/organizations/${ORG_ID}/documents/${DOC_1}/ai-processing/apply`,
        method: 'POST',
        body: {
          addTagIds: ['tag_999999999999999999999999'],
          newTags: [{ name: 'Should not exist', color: '#CCCCCC' }],
        },
      });

      expect(response.status).toBe(404);
      expect(
        await db.select().from(tagsTable).where(eq(tagsTable.name, 'Should not exist')),
      ).toEqual([]);
      expect(
        await db.select().from(documentsTagsTable).where(eq(documentsTagsTable.documentId, DOC_1)),
      ).toEqual([]);
    });
  });

  describe('reviewed tag import', () => {
    test('documents with the former "reviewed" tag count as reviewed, only owners and admins may import', async () => {
      const { request, db } = await setup();

      await db.insert(documentsTagsTable).values([{ documentId: DOC_2, tagId: TAG_REVIEWED }]);

      const byMember = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/import-reviewed-tag`,
        method: 'POST',
        body: { tagId: TAG_REVIEWED },
        userId: MEMBER_ID,
      });

      expect(byMember.status).toBe(403);

      const byOwner = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/import-reviewed-tag`,
        method: 'POST',
        body: { tagId: TAG_REVIEWED },
      });

      expect(await byOwner.json()).toEqual({ reviewedCount: 1 });

      const open = await request({ path: `/api/organizations/${ORG_ID}/ai-processing/documents` });

      expect(
        ((await open.json()) as { documents: { id: string }[] }).documents.map(({ id }) => id),
      ).toEqual([DOC_1]);

      const withoutNotes = await request({
        path: `/api/organizations/${ORG_ID}/ai-processing/documents?filter=reviewed-without-notes`,
      });

      expect(
        ((await withoutNotes.json()) as { documents: { id: string }[] }).documents.map(
          ({ id }) => id,
        ),
      ).toEqual([DOC_2]);
    });
  });

  describe('api keys', () => {
    test('reading needs documents:read, requesting and applying need documents:update, new tags need tags:create', async () => {
      const { request, createApiKey } = await setup();
      const readOnly = await createApiKey(['documents:read']);
      const updater = await createApiKey(['documents:read', 'documents:update']);
      const tagCreator = await createApiKey(['documents:update', 'tags:create']);

      expect(
        (
          await request({
            path: `/api/organizations/${ORG_ID}/ai-processing/documents`,
            token: readOnly,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await request({
            path: `/api/organizations/${ORG_ID}/ai-processing/settings`,
            token: readOnly,
          })
        ).status,
      ).toBe(401);

      expect(
        (
          await request({
            path: `/api/organizations/${ORG_ID}/ai-processing/suggestions`,
            method: 'POST',
            body: { documentIds: [DOC_1] },
            token: readOnly,
          })
        ).status,
      ).toBe(401);
      expect(
        (
          await request({
            path: `/api/organizations/${ORG_ID}/ai-processing/suggestions`,
            method: 'POST',
            body: { documentIds: [DOC_1] },
            token: updater,
          })
        ).status,
      ).toBe(200);

      const newTagBody = { newTags: [{ name: 'Car', color: '#CCCCCC' }] };

      expect(
        (
          await request({
            path: `/api/organizations/${ORG_ID}/documents/${DOC_1}/ai-processing/apply`,
            method: 'POST',
            body: newTagBody,
            token: updater,
          })
        ).status,
      ).toBe(401);
      expect(
        (
          await request({
            path: `/api/organizations/${ORG_ID}/documents/${DOC_1}/ai-processing/apply`,
            method: 'POST',
            body: newTagBody,
            token: tagCreator,
          })
        ).status,
      ).toBe(200);
    });
  });
});
