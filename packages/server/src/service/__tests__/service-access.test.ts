/**
 * Service actions guarded by rules.entitlement() must evaluate the entitlement
 * through the access definition, like entity CRUD routes do.
 */

import { describe, expect, it } from '@vertz/test';
import { s } from '@vertz/schema';
import { InMemoryClosureStore } from '../../auth/closure-store';
import { defineAccess } from '../../auth/define-access';
import { InMemoryRoleAssignmentStore } from '../../auth/role-assignment-store';
import { rules } from '../../auth/rules';
import { EntityRegistry } from '../../entity/entity-registry';
import { generateServiceRoutes } from '../route-generator';
import { service } from '../service';

const TENANT_A = '00000000-0000-4000-8000-00000000000a';

const accessDef = defineAccess({
  entities: { workspace: { roles: ['owner', 'member'] } },
  entitlements: { 'workspace:report': { roles: ['owner'] } },
});

const reports = service('reports', {
  access: { run: rules.entitlement('workspace:report') },
  actions: {
    run: {
      body: s.object({}),
      response: s.object({ ok: s.boolean() }),
      handler: async () => ({ ok: true }),
    },
  },
});

async function callAs(role: string | null) {
  const roleStore = new InMemoryRoleAssignmentStore();
  if (role) await roleStore.assign('user-1', 'workspace', TENANT_A, role);
  const routes = generateServiceRoutes(reports, new EntityRegistry(), {
    accessConfig: { definition: accessDef, roleStore, closureStore: new InMemoryClosureStore() },
    tenantResourceType: 'workspace',
  });
  const route = routes.find((r) => r.path === '/api/reports/run');
  expect(route).toBeDefined();
  const response = (await route!.handler({
    userId: 'user-1',
    tenantId: TENANT_A,
    roles: [],
    params: {},
    body: {},
    query: {},
    headers: {},
  })) as Response;
  return response.status;
}

describe('Feature: service actions evaluate entitlements', () => {
  describe('Given a service action guarded by rules.entitlement()', () => {
    describe('When the caller has a role that grants the entitlement', () => {
      it('Then returns 200', async () => {
        expect(await callAs('owner')).toBe(200);
      });
    });

    describe('When the caller lacks the entitlement', () => {
      it('Then returns 403', async () => {
        expect(await callAs('member')).toBe(403);
      });
    });
  });
});
