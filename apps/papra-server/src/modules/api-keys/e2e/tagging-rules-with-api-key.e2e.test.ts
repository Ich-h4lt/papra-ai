import { describe, expect, test } from 'vitest';
import { createInMemoryDatabase } from '../../app/database/database.test-utils';
import { createServer } from '../../app/server';
import { createTestServerDependencies } from '../../app/server.test-utils';
import { overrideConfig } from '../../config/config.test-utils';
import { ORGANIZATION_ROLES } from '../../organizations/organizations.constants';

const USER_ID = 'usr_111111111111111111111111';
const ORG_ID = 'org_222222222222222222222222';
const TAG_ID = 'tag_333333333333333333333333';

async function setup() {
  const { db } = await createInMemoryDatabase({
    users: [{ id: USER_ID, email: 'user@example.com' }],
    organizations: [{ id: ORG_ID, name: 'Org 1' }],
    organizationMembers: [
      { organizationId: ORG_ID, userId: USER_ID, role: ORGANIZATION_ROLES.OWNER },
    ],
    tags: [
      {
        id: TAG_ID,
        organizationId: ORG_ID,
        name: 'Invoice',
        normalizedName: 'invoice',
        color: '#ff0000',
      },
    ],
  });

  const { app } = createServer(
    createTestServerDependencies({ db, config: overrideConfig({ env: 'test' }) }),
  );

  const createApiKey = async (permissions: string[]) => {
    const response = await app.request(
      '/api/api-keys',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Test API Key', permissions }),
      },
      { loggedInUserId: USER_ID },
    );

    expect(response.status).toBe(200);
    const { token } = (await response.json()) as { token: string };

    return { token };
  };

  const request = async ({
    token,
    method,
    path = '',
    body,
  }: {
    token: string;
    method: string;
    path?: string;
    body?: unknown;
  }) =>
    app.request(`/api/organizations/${ORG_ID}/tagging-rules${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const ruleBody = { name: 'Invoices', conditions: [], tagIds: [TAG_ID] };

  return { app, createApiKey, request, ruleBody };
}

describe('tagging-rules api-key e2e', () => {
  test('an api key with the tags permissions can list, create, read, update and delete tagging rules', async () => {
    const { createApiKey, request, ruleBody } = await setup();
    const { token } = await createApiKey([
      'tags:read',
      'tags:create',
      'tags:update',
      'tags:delete',
    ]);

    const createResponse = await request({ token, method: 'POST', body: ruleBody });
    expect(createResponse.status).toBe(204);
    await request({ token, method: 'POST', body: { ...ruleBody, name: 'Receipts' } });

    const listResponse = await request({ token, method: 'GET' });
    expect(listResponse.status).toBe(200);
    const { taggingRules } = (await listResponse.json()) as {
      taggingRules: { id: string; name: string }[];
    };
    expect(taggingRules.map(({ name }) => name).toSorted()).to.eql(['Invoices', 'Receipts']);
    const invoicesRuleId = taggingRules.find(({ name }) => name === 'Invoices')!.id;
    const receiptsRuleId = taggingRules.find(({ name }) => name === 'Receipts')!.id;

    const getResponse = await request({ token, method: 'GET', path: `/${invoicesRuleId}` });
    expect(getResponse.status).toBe(200);

    const deleteResponse = await request({ token, method: 'DELETE', path: `/${invoicesRuleId}` });
    expect(deleteResponse.status).toBe(204);

    const listAfterDeleteResponse = await request({ token, method: 'GET' });
    const { taggingRules: remainingRules } = (await listAfterDeleteResponse.json()) as {
      taggingRules: { id: string }[];
    };
    expect(remainingRules.map(({ id }) => id)).to.eql([receiptsRuleId]);

    // Last request: updating runs in a transaction, which the in-memory test database does not survive
    const updateResponse = await request({
      token,
      method: 'PUT',
      path: `/${receiptsRuleId}`,
      body: { ...ruleBody, name: 'Bills' },
    });
    expect(updateResponse.status).toBe(204);
  });

  test('an api key without the matching permission is rejected for each route', async () => {
    const { createApiKey, request, ruleBody } = await setup();
    const { token: managerToken } = await createApiKey([
      'tags:read',
      'tags:create',
      'tags:update',
      'tags:delete',
    ]);
    await request({ token: managerToken, method: 'POST', body: ruleBody });
    const { taggingRules } = (await (
      await request({ token: managerToken, method: 'GET' })
    ).json()) as { taggingRules: { id: string }[] };
    const [{ id: taggingRuleId }] = taggingRules as [{ id: string }];

    // Only documents:create, unrelated to tagging rules
    const { token } = await createApiKey(['documents:create']);

    const responses = [
      await request({ token, method: 'GET' }),
      await request({ token, method: 'POST', body: ruleBody }),
      await request({ token, method: 'GET', path: `/${taggingRuleId}` }),
      await request({ token, method: 'PUT', path: `/${taggingRuleId}`, body: ruleBody }),
      await request({ token, method: 'DELETE', path: `/${taggingRuleId}` }),
      await request({ token, method: 'POST', path: `/${taggingRuleId}/apply` }),
    ];

    expect(responses.map(({ status }) => status)).to.eql([401, 401, 401, 401, 401, 401]);
    expect(await responses[0]!.json()).to.eql({
      error: { code: 'auth.unauthorized', message: 'Unauthorized' },
    });
  });

  test('a read-only api key can read tagging rules but not change them', async () => {
    const { createApiKey, request, ruleBody } = await setup();
    const { token } = await createApiKey(['tags:read']);

    expect((await request({ token, method: 'GET' })).status).toBe(200);
    expect((await request({ token, method: 'POST', body: ruleBody })).status).toBe(401);
  });

  test('applying a tagging rule requires both tags:read and documents:update', async () => {
    const { createApiKey, request, ruleBody } = await setup();
    const { token: managerToken } = await createApiKey(['tags:read', 'tags:create']);
    await request({ token: managerToken, method: 'POST', body: ruleBody });
    const { taggingRules } = (await (
      await request({ token: managerToken, method: 'GET' })
    ).json()) as { taggingRules: { id: string }[] };
    const [{ id: taggingRuleId }] = taggingRules as [{ id: string }];

    const { token: readOnlyToken } = await createApiKey(['tags:read']);
    const rejected = await request({
      token: readOnlyToken,
      method: 'POST',
      path: `/${taggingRuleId}/apply`,
    });
    expect(rejected.status).toBe(401);

    const { token: applyToken } = await createApiKey(['tags:read', 'documents:update']);
    const accepted = await request({
      token: applyToken,
      method: 'POST',
      path: `/${taggingRuleId}/apply`,
    });
    expect(accepted.status).toBe(202);
  });

  test('session authentication is unchanged', async () => {
    const { app, ruleBody } = await setup();

    const createResponse = await app.request(
      `/api/organizations/${ORG_ID}/tagging-rules`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ruleBody),
      },
      { loggedInUserId: USER_ID },
    );
    expect(createResponse.status).toBe(204);

    const listResponse = await app.request(
      `/api/organizations/${ORG_ID}/tagging-rules`,
      { method: 'GET' },
      { loggedInUserId: USER_ID },
    );
    expect(listResponse.status).toBe(200);
  });
});
