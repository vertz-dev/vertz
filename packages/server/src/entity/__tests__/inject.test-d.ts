import { describe, it } from '@vertz/test';
import { d } from '@vertz/db';
import { entity } from '../entity';
import type { EntityContext } from '../types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const usersTable = d.table('users', {
  id: d.uuid().primary(),
  email: d.text().unique(),
  name: d.text(),
  passwordHash: d.text().is('hidden'),
  createdAt: d.timestamp().default('now').readOnly(),
});

const usersModel = d.model(usersTable);

const productsTable = d.table('products', {
  id: d.uuid().primary(),
  title: d.text(),
  price: d.integer(),
});

const productsModel = d.model(productsTable);

const ordersTable = d.table('orders', {
  id: d.uuid().primary(),
  userId: d.uuid(),
  status: d.text(),
});

const ordersModel = d.model(ordersTable);

// Entity definitions for injection
const usersEntity = entity('users', { model: usersModel });
const productsEntity = entity('products', { model: productsModel });

// Minimal schema for action tests
const emptySchema = {
  parse: (v: unknown) => ({ ok: true as const, data: v as Record<string, never> }),
};
const okSchema = { parse: (v: unknown) => ({ ok: true as const, data: v as { ok: boolean } }) };

// ---------------------------------------------------------------------------
// EntityContext with inject — type flow
// ---------------------------------------------------------------------------

describe('EntityContext inject type flow', () => {
  it('injected entity gives typed EntityOperations', () => {
    type Ctx = EntityContext<typeof ordersModel, { users: typeof usersEntity }>;
    type UsersOps = Ctx['entities']['users'];

    // get() returns the users $response type
    type GetReturn = NonNullable<Awaited<ReturnType<UsersOps['get']>>>;
    const _check1: GetReturn['email'] = {} as GetReturn['email'];
    void _check1;
    const _check2: GetReturn['name'] = {} as GetReturn['name'];
    void _check2;
  });

  it('injected entity create() accepts typed input', () => {
    type Ctx = EntityContext<typeof ordersModel, { users: typeof usersEntity }>;
    type CreateParam = Parameters<Ctx['entities']['users']['create']>[0];

    // Should have email (required input field)
    const _check1: CreateParam['email'] = {} as CreateParam['email'];
    void _check1;
    const _check2: CreateParam['name'] = {} as CreateParam['name'];
    void _check2;
  });

  it('injected entity response excludes hidden fields', () => {
    type Ctx = EntityContext<typeof ordersModel, { users: typeof usersEntity }>;
    type GetReturn = NonNullable<Awaited<ReturnType<Ctx['entities']['users']['get']>>>;

    // @ts-expect-error — passwordHash is hidden, excluded from $response
    type _Test = GetReturn['passwordHash'];
  });

  it('non-injected entity is compile error', () => {
    type Ctx = EntityContext<typeof ordersModel, { users: typeof usersEntity }>;

    // @ts-expect-error — products not in inject map
    type _Test = Ctx['entities']['products'];
  });

  it('typo in entity name is compile error', () => {
    type Ctx = EntityContext<typeof ordersModel, { users: typeof usersEntity }>;

    // @ts-expect-error — 'user' is not 'users'
    type _Test = Ctx['entities']['user'];
  });

  it('no inject = empty entities (no access)', () => {
    type Ctx = EntityContext<typeof ordersModel>;

    // @ts-expect-error — no entities available when no inject
    type _Test = Ctx['entities']['anything'];
  });

  it('self-access via ctx.entity is always typed regardless of inject', () => {
    type Ctx = EntityContext<typeof ordersModel, { users: typeof usersEntity }>;
    type GetReturn = NonNullable<Awaited<ReturnType<Ctx['entity']['get']>>>;

    // Orders entity self-access
    const _check1: GetReturn['userId'] = {} as GetReturn['userId'];
    void _check1;
    const _check2: GetReturn['status'] = {} as GetReturn['status'];
    void _check2;
  });

  it('multiple injected entities are all typed', () => {
    type Ctx = EntityContext<
      typeof ordersModel,
      { users: typeof usersEntity; products: typeof productsEntity }
    >;

    type UsersGetReturn = NonNullable<Awaited<ReturnType<Ctx['entities']['users']['get']>>>;
    const _check1: UsersGetReturn['email'] = {} as UsersGetReturn['email'];
    void _check1;

    type ProductsGetReturn = NonNullable<Awaited<ReturnType<Ctx['entities']['products']['get']>>>;
    const _check2: ProductsGetReturn['title'] = {} as ProductsGetReturn['title'];
    void _check2;
    const _check3: ProductsGetReturn['price'] = {} as ProductsGetReturn['price'];
    void _check3;
  });
});

// ---------------------------------------------------------------------------
// entity() config with inject — type flow
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// TInject flows through action handlers — ctx.entities is typed
// ---------------------------------------------------------------------------

describe('inject flows through action handler ctx', () => {
  it('action handler ctx.entities has typed injected entity', () => {
    entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity },
      actions: {
        cancel: {
          body: emptySchema,
          response: okSchema,
          handler: async (_input, ctx, _order) => {
            // ctx.entities.users should be typed — get() returns users $response
            const user = await ctx.entities.users.get('id');
            if (!user) return { ok: false };
            const _check1: (typeof user)['email'] = user.email;
            void _check1;
            const _check2: (typeof user)['name'] = user.name;
            void _check2;
            return { ok: true };
          },
        },
      },
      access: { cancel: (ctx) => ctx.authenticated() },
    });
  });

  it('action handler ctx.entities rejects non-injected entity', () => {
    entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity },
      actions: {
        cancel: {
          body: emptySchema,
          response: okSchema,
          handler: async (_input, ctx, _order) => {
            // @ts-expect-error — products not in inject map
            ctx.entities.products;
            return { ok: true };
          },
        },
      },
      access: { cancel: (ctx) => ctx.authenticated() },
    });
  });
});

// ---------------------------------------------------------------------------
// TInject flows through before/after hooks — ctx.entities is typed
// ---------------------------------------------------------------------------

describe('inject flows through hook ctx', () => {
  it('before.create hook ctx.entities has typed injected entity', () => {
    entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity },
      before: {
        create: (data, ctx) => {
          // ctx.entities.users should be typed
          ctx.entities.users.get('id');
          return data;
        },
      },
    });
  });

  it('before hook ctx.entities rejects non-injected entity', () => {
    entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity },
      before: {
        create: (data, ctx) => {
          // @ts-expect-error — products not in inject map
          ctx.entities.products;
          return data;
        },
      },
    });
  });

  it('after.create hook ctx.entities has typed injected entity', () => {
    entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity },
      after: {
        create: (_result, ctx) => {
          // ctx.entities.users should be typed
          ctx.entities.users.get('id');
        },
      },
    });
  });
});

// ---------------------------------------------------------------------------
// Action handler row param is typed from $response
// ---------------------------------------------------------------------------

describe('action handler row param typing', () => {
  it('row param is typed as $response (not any)', () => {
    entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity },
      actions: {
        cancel: {
          body: emptySchema,
          response: okSchema,
          handler: async (_input, _ctx, order) => {
            // If row is `any`, this @ts-expect-error is unused and the test FAILS
            // @ts-expect-error — nonExistentField does not exist on orders $response
            void order.nonExistentField;
            return { ok: true };
          },
        },
      },
      access: { cancel: (ctx) => ctx.authenticated() },
    });
  });

  it('row param has entity fields', () => {
    entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity },
      actions: {
        cancel: {
          body: emptySchema,
          response: okSchema,
          handler: async (_input, _ctx, order) => {
            // row is TResponse | null for collection-level support
            // Narrow to non-null for record-level action type checks
            if (order) {
              const _check1: (typeof order)['userId'] = order.userId;
              void _check1;
              const _check2: (typeof order)['status'] = order.status;
              void _check2;
            }
            return { ok: true };
          },
        },
      },
      access: { cancel: (ctx) => ctx.authenticated() },
    });
  });

  // TODO: row param hidden field exclusion test is disabled — TActions constraint
  // uses `EntityActionDef<any, any, TModel['table']['$response'], ...>` but the
  // `any` in TInput position propagates to the handler, making the row type `any`.
  // Fixing this requires refactoring how TActions is inferred per-action.
  // Once fixed, re-enable this test:
  //
  // it('row param excludes hidden fields', () => {
  //   entity('users', {
  //     model: usersModel,
  //     actions: {
  //       deactivate: {
  //         body: emptySchema,
  //         response: okSchema,
  //         handler: async (_input, _ctx, user) => {
  //           // @ts-expect-error — passwordHash is hidden, excluded from $response
  //           void user.passwordHash;
  //           return { ok: true };
  //         },
  //       },
  //     },
  //     access: { deactivate: (ctx) => ctx.authenticated() },
  //   });
  // });
});

// ---------------------------------------------------------------------------
// Action handler input param typing
// ---------------------------------------------------------------------------

// TODO: action handler `input` is currently `any` because TActions constraint uses
// `EntityActionDef<any, ...>` and the `any` in TInput position propagates to the
// handler. Fixing this requires refactoring how TActions is inferred (e.g., a mapped
// type on EntityConfig.actions that provides contextual handler typing per-action).
// Tracked separately from the row/ctx fixes.

// ---------------------------------------------------------------------------
// entity() config with inject — type flow
// ---------------------------------------------------------------------------

describe('entity() inject config types', () => {
  it('entity() accepts inject in config', () => {
    entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity, products: productsEntity },
    });
  });

  it('EntityDefinition stores inject for graph introspection', () => {
    const orders = entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity },
    });

    // inject should be accessible on the definition for dependency graph building
    const _check1: Record<string, unknown> = orders.inject;
    void _check1;
  });

  it('inject map on definition contains the injected entity definitions', () => {
    const orders = entity('orders', {
      model: ordersModel,
      inject: { users: usersEntity, products: productsEntity },
    });

    // Both injected entities accessible on the frozen definition
    const _check1: (typeof orders.inject)['users'] = orders.inject.users;
    void _check1;
    const _check2: (typeof orders.inject)['products'] = orders.inject.products;
    void _check2;
  });
});
