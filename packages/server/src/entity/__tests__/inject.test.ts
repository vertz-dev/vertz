import { describe, expect, it } from '@vertz/test';
import { EntityRegistry } from '../entity-registry';
import type { EntityDefinition } from '../types';

// ---------------------------------------------------------------------------
// Minimal stubs
// ---------------------------------------------------------------------------

function stubOps() {
  return {
    get: async () => ({}),
    list: async () => [],
    create: async () => ({}),
    update: async () => ({}),
    delete: async () => {},
  };
}

function stubEntityDef(name: string, injectNames: string[] = []): EntityDefinition {
  const inject: Record<string, EntityDefinition> = {};
  for (const n of injectNames) {
    inject[n] = stubEntityDef(n);
  }
  return {
    name,
    model: {} as EntityDefinition['model'],
    inject,
    access: {},
    before: {},
    after: {},
    actions: {},
    relations: {},
  };
}

// ---------------------------------------------------------------------------
const CALLER = { userId: 'user-1', tenantId: 'tenant-1', tenantLevel: null };

/** Registers ops as both the unscoped and the scoped operations of an entity. */
function registerBoth(registry: EntityRegistry, name: string, ops: ReturnType<typeof stubOps>) {
  registry.register(name, ops);
  registry.registerScoped(name, () => ops);
}

// Tests: createRequestProxy
// ---------------------------------------------------------------------------

describe('Feature: Entity injection scoped proxy', () => {
  describe('Given an entity with inject: { users: usersEntity }', () => {
    describe('When accessing proxy.users', () => {
      it('Then returns the users EntityOperations from the registry', () => {
        const registry = new EntityRegistry();
        const usersOps = stubOps();
        registerBoth(registry, 'users', usersOps);
        registerBoth(registry, 'orders', stubOps());

        const injectMap = { users: stubEntityDef('users') };
        const proxy = registry.createRequestProxy(injectMap, CALLER);

        expect(proxy.users).toBe(usersOps);
      });
    });
  });

  describe('Given an entity with inject: { users: usersEntity }', () => {
    describe('When accessing proxy.products (not injected)', () => {
      it('Then throws because products is not injected', () => {
        const registry = new EntityRegistry();
        registerBoth(registry, 'users', stubOps());
        registerBoth(registry, 'products', stubOps());

        const injectMap = { users: stubEntityDef('users') };
        const proxy = registry.createRequestProxy(injectMap, CALLER);

        expect(() => (proxy as Record<string, unknown>).products).toThrow(/not declared in inject/);
      });
    });
  });

  describe('Given an entity with no inject declaration', () => {
    describe('When accessing proxy.anything', () => {
      it('Then throws because no entities are injected', () => {
        const registry = new EntityRegistry();
        registerBoth(registry, 'users', stubOps());

        const proxy = registry.createRequestProxy({}, CALLER);

        expect(() => (proxy as Record<string, unknown>).users).toThrow(/not declared in inject/);
      });
    });
  });

  describe('Given two entities that inject each other (circular)', () => {
    describe('When both are registered and accessed via scoped proxies', () => {
      it('Then both can access each other via their scoped proxy', async () => {
        const registry = new EntityRegistry();
        const usersOps = stubOps();
        usersOps.get = async (id: string) => ({ id, name: 'Alice' });
        const ordersOps = stubOps();
        ordersOps.get = async (id: string) => ({ id, status: 'pending' });

        registerBoth(registry, 'users', usersOps);
        registerBoth(registry, 'orders', ordersOps);

        // Circular: users injects orders, orders injects users
        const usersInject = { orders: stubEntityDef('orders') };
        const ordersInject = { users: stubEntityDef('users') };

        const usersProxy = registry.createRequestProxy(usersInject, CALLER);
        const ordersProxy = registry.createRequestProxy(ordersInject, CALLER);

        // Users can access orders
        const order = await usersProxy.orders.get('order-1');
        expect(order).toEqual({ id: 'order-1', status: 'pending' });

        // Orders can access users
        const user = await ordersProxy.users.get('user-1');
        expect(user).toEqual({ id: 'user-1', name: 'Alice' });
      });
    });
  });

  describe('Given a scoped proxy with inject: { users: usersEntity }', () => {
    describe('When accessing symbol properties (e.g., Symbol.toPrimitive)', () => {
      it('Then returns undefined (no error)', () => {
        const registry = new EntityRegistry();
        registerBoth(registry, 'users', stubOps());

        const proxy = registry.createRequestProxy({ users: stubEntityDef('users') }, CALLER);

        // Symbol access should not throw
        expect((proxy as Record<symbol, unknown>)[Symbol.toPrimitive]).toBeUndefined();
      });
    });
  });

  describe('Given an injected entity registered without scoped operations', () => {
    describe('When a request proxy accesses it', () => {
      it('Then throws instead of falling back to unscoped operations', () => {
        const registry = new EntityRegistry();
        registry.register('users', stubOps());
        const proxy = registry.createRequestProxy({ users: stubEntityDef('users') }, CALLER);

        expect(() => proxy.users).toThrow('has no tenant-scoped operations');
      });
    });
  });
});
