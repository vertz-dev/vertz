/**
 * Agent invoke routes guarded by rules.entitlement() must evaluate the entitlement
 * through the access definition, like entity and service routes do.
 */

import { describe, expect, it, mock } from '@vertz/test';
import { InMemoryClosureStore } from '../../auth/closure-store';
import { defineAccess } from '../../auth/define-access';
import { InMemoryRoleAssignmentStore } from '../../auth/role-assignment-store';
import { rules } from '../../auth/rules';
import { generateAgentRoutes } from '../route-generator';
import type { AgentLike, AgentRunnerFn } from '../types';

const TENANT_A = '00000000-0000-4000-8000-00000000000a';

const accessDef = defineAccess({
  entities: { workspace: { roles: ['owner', 'member'] } },
  entitlements: { 'workspace:ask': { roles: ['owner'] } },
});

const agent: AgentLike = {
  kind: 'agent',
  name: 'helper',
  access: { invoke: rules.entitlement('workspace:ask') },
};

const runner: AgentRunnerFn = mock(async () => ({ status: 'complete', response: 'ok' }));

async function invokeAs(role: string | null) {
  const roleStore = new InMemoryRoleAssignmentStore();
  if (role) await roleStore.assign('user-1', 'workspace', TENANT_A, role);
  const routes = generateAgentRoutes([agent], runner, {
    accessConfig: { definition: accessDef, roleStore, closureStore: new InMemoryClosureStore() },
    tenantResourceType: 'workspace',
  });
  expect(routes).toHaveLength(1);
  const response = (await routes[0].handler({
    userId: 'user-1',
    tenantId: TENANT_A,
    roles: [],
    body: { message: 'hi' },
  })) as Response;
  return response.status;
}

describe('Feature: agent invoke evaluates entitlements', () => {
  describe('Given an agent whose invoke access is rules.entitlement()', () => {
    describe('When the caller has a role that grants the entitlement', () => {
      it('Then returns 200', async () => {
        expect(await invokeAs('owner')).toBe(200);
      });
    });

    describe('When the caller lacks the entitlement', () => {
      it('Then returns 403', async () => {
        expect(await invokeAs('member')).toBe(403);
      });
    });
  });
});
