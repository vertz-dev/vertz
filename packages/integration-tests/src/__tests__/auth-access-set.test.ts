/**
 * Integration test — Access Set Bootstrap [#1072]
 *
 * Validates end-to-end:
 * - Server computes access set and embeds in JWT acl claim
 * - GET /api/auth/access-set returns full access set
 * - Encoded access sets round-trip through JSON and decodeAccessSet()
 *
 * Uses public package imports only (@vertz/server).
 */
import { describe, expect, it } from '@vertz/test';
import { generateKeyPairSync } from 'node:crypto';
import {
  computeAccessSet,
  computeEntityAccess,
  createAccessContext,
  createAuth,
  decodeAccessSet,
  defineAccess,
  encodeAccessSet,
  InMemoryClosureStore,
  InMemoryRoleAssignmentStore,
  InMemorySubscriptionStore,
} from '@vertz/server';

const { publicKey: TEST_PUBLIC_KEY, privateKey: TEST_PRIVATE_KEY } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

// ============================================================================
// Setup — entity-centric config
// ============================================================================

const accessDef = defineAccess({
  entities: {
    organization: {
      roles: ['owner', 'admin', 'member'],
    },
    team: {
      roles: ['lead', 'editor', 'viewer'],
      inherits: {
        'organization:owner': 'lead',
        'organization:admin': 'editor',
        'organization:member': 'viewer',
      },
    },
    project: {
      roles: ['manager', 'contributor', 'viewer'],
      inherits: {
        'team:lead': 'manager',
        'team:editor': 'contributor',
        'team:viewer': 'viewer',
      },
    },
  },
  entitlements: {
    'organization:create-project': { roles: ['admin', 'owner'] },
    'project:view': { roles: ['viewer', 'contributor', 'manager'] },
    'project:edit': { roles: ['contributor', 'manager'] },
    'project:delete': { roles: ['manager'] },
    'organization:use': { roles: [] },
  },
  plans: {
    pro: { group: 'main', features: [] },
  },
});

function createTestAuth() {
  const roleStore = new InMemoryRoleAssignmentStore();
  const closureStore = new InMemoryClosureStore();

  const auth = createAuth({
    session: { strategy: 'jwt', ttl: '60s' },
    emailPassword: { enabled: true },
    privateKey: TEST_PRIVATE_KEY as string,
    publicKey: TEST_PUBLIC_KEY as string,
    access: {
      definition: accessDef,
      roleStore,
      closureStore,
    },
  });

  return { auth, roleStore, closureStore };
}

// ============================================================================
// Server-side tests
// ============================================================================

describe('Access Set — Server Integration', () => {
  it('signUp with access config -> access-set endpoint returns computed entitlements', async () => {
    const { auth, closureStore } = createTestAuth();
    await closureStore.addResource('organization', 'org-1');

    const result = await auth.api.signUp({
      email: 'test@example.com',
      password: 'Password123!',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const tokens = result.data.tokens;
    expect(tokens).toBeDefined();

    // Verify via public access-set endpoint (avoids internal verifyJWT import)
    const request = new Request('http://localhost/api/auth/access-set', {
      headers: { Cookie: `vertz.sid=${tokens?.jwt}` },
    });
    const response = await auth.handler(request);
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.accessSet).toBeDefined();
    // 'organization:use' has empty roles array — auto-granted
    expect(body.accessSet.entitlements['organization:use'].allowed).toBe(true);
    // ETag header is present (proves JWT had acl hash)
    expect(response.headers.get('ETag')).toBeTruthy();
  });

  it('GET /api/auth/access-set returns full access set for authenticated user', async () => {
    const { auth, roleStore, closureStore } = createTestAuth();
    await closureStore.addResource('organization', 'org-1');

    const signUpResult = await auth.api.signUp({
      email: 'test2@example.com',
      password: 'Password123!',
    });
    expect(signUpResult.ok).toBe(true);
    if (!signUpResult.ok) return;

    await roleStore.assign(signUpResult.data.user.id, 'organization', 'org-1', 'admin');

    const request = new Request('http://localhost/api/auth/access-set', {
      headers: { Cookie: `vertz.sid=${signUpResult.data.tokens?.jwt}` },
    });
    const response = await auth.handler(request);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.accessSet).toBeDefined();
    expect(body.accessSet.entitlements['organization:create-project'].allowed).toBe(true);
    expect(body.accessSet.entitlements['organization:use'].allowed).toBe(true);
  });

  it('computeEntityAccess returns per-entity access metadata', async () => {
    const { roleStore, closureStore } = createTestAuth();
    await closureStore.addResource('organization', 'org-1');
    await closureStore.addResource('team', 'team-1', {
      parentType: 'organization',
      parentId: 'org-1',
    });
    await closureStore.addResource('project', 'proj-1', {
      parentType: 'team',
      parentId: 'team-1',
    });
    await roleStore.assign('user-1', 'organization', 'org-1', 'admin');

    const ctx = createAccessContext({
      userId: 'user-1',
      accessDef,
      closureStore,
      roleStore,
    });

    const entityAccess = await computeEntityAccess(
      ['project:view', 'project:edit', 'project:delete'],
      { type: 'project', id: 'proj-1' },
      ctx,
    );

    // admin -> editor -> contributor, so view and edit allowed, delete denied
    expect(entityAccess['project:view'].allowed).toBe(true);
    expect(entityAccess['project:edit'].allowed).toBe(true);
    expect(entityAccess['project:delete'].allowed).toBe(false);
  });

  it('type drift check: server-encoded AccessSet can be deserialized by client types', async () => {
    const { roleStore, closureStore } = createTestAuth();
    await closureStore.addResource('organization', 'org-1');
    await roleStore.assign('user-1', 'organization', 'org-1', 'admin');

    const subscriptionStore = new InMemorySubscriptionStore();
    await subscriptionStore.assign('tenant', 'org-1', 'pro');

    const accessSet = await computeAccessSet({
      userId: 'user-1',
      accessDef,
      roleStore,
      closureStore,
      subscriptionStore,
      tenantId: 'org-1',
    });

    // Encode on server
    const encoded = encodeAccessSet(accessSet);
    const json = JSON.stringify(encoded);

    // Simulate client deserializing
    const parsed = JSON.parse(json);
    const decoded = decodeAccessSet(parsed, accessDef);

    // Verify structure matches
    expect(decoded.plan).toBe('pro');
    expect(decoded.entitlements['organization:create-project'].allowed).toBe(
      accessSet.entitlements['organization:create-project'].allowed,
    );
    expect(decoded.entitlements['organization:use'].allowed).toBe(true);
  });
});
