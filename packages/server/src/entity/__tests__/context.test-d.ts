import { describe, it } from '@vertz/test';
import { d, type DbExpr } from '@vertz/db';
import { createEntityContext } from '../context';
import type { EntityOperations } from '../entity-operations';
import type { EntityContext } from '../types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const usersTable = d.table('users', {
  id: d.uuid().primary(),
  email: d.text().unique(),
  name: d.text(),
  passwordHash: d.text().is('hidden'),
  role: d.enum('user_role', ['admin', 'editor', 'viewer']).default('viewer'),
  createdAt: d.timestamp().default('now').readOnly(),
  updatedAt: d.timestamp().autoUpdate(),
});

const usersModel = d.model(usersTable);

type UsersModel = typeof usersModel;

// ---------------------------------------------------------------------------
// EntityContext type flow — entity operations are typed from model
// ---------------------------------------------------------------------------

describe('EntityContext type flow', () => {
  it('ctx.entity.create() accepts $create_input typed data', () => {
    type CreateParam = Parameters<EntityContext<UsersModel>['entity']['create']>[0];

    // email and name should be present (required input fields)
    const _check1: CreateParam['email'] = {} as CreateParam['email'];
    void _check1;
    const _check2: CreateParam['name'] = {} as CreateParam['name'];
    void _check2;
  });

  it('ctx.entity.create() data excludes readOnly columns', () => {
    type CreateParam = Parameters<EntityContext<UsersModel>['entity']['create']>[0];

    // @ts-expect-error — createdAt is readOnly, excluded from $create_input
    type _Test = CreateParam['createdAt'];
  });

  it('ctx.entity.create() data excludes primary key', () => {
    type CreateParam = Parameters<EntityContext<UsersModel>['entity']['create']>[0];

    // @ts-expect-error — id is PK, excluded from $create_input
    type _Test = CreateParam['id'];
  });

  it('ctx.entity.get() may return null (missing row or another tenant)', () => {
    type GetReturn = Awaited<ReturnType<EntityContext<UsersModel>['entity']['get']>>;
    const _nullable: GetReturn = null;
    void _nullable;
  });

  it('ctx.entity.get() returns $response typed data', () => {
    type GetReturn = NonNullable<Awaited<ReturnType<EntityContext<UsersModel>['entity']['get']>>>;

    // email and name should be present in response
    const _check1: GetReturn['email'] = {} as GetReturn['email'];
    void _check1;
    const _check2: GetReturn['name'] = {} as GetReturn['name'];
    void _check2;
  });

  it('ctx.entity.get() response excludes hidden columns', () => {
    type GetReturn = NonNullable<Awaited<ReturnType<EntityContext<UsersModel>['entity']['get']>>>;

    // @ts-expect-error — passwordHash is hidden, excluded from $response
    type _Test = GetReturn['passwordHash'];
  });

  it('ctx.entity.update() accepts $update_input typed data', () => {
    type UpdateParam = Parameters<EntityContext<UsersModel>['entity']['update']>[1];

    // All fields should be optional (partial update), and accept DbExpr for atomic ops
    const _check: { email?: string | DbExpr } = {} as UpdateParam;
    void _check;
  });

  it('ctx.entity.update() data excludes readOnly columns', () => {
    type UpdateParam = Parameters<EntityContext<UsersModel>['entity']['update']>[1];

    // @ts-expect-error — createdAt is readOnly, excluded from $update_input
    type _Test = UpdateParam['createdAt'];
  });

  it('ctx.entities is empty when no inject is provided', () => {
    type EntitiesType = EntityContext<UsersModel>['entities'];

    // @ts-expect-error — no entities available without inject
    type _Test = EntitiesType['anyEntity'];
  });

  it('ctx with default ModelDef compiles (for access rules)', () => {
    // EntityContext without generic arg should compile
    type Ctx = EntityContext;
    const _check1: string | null = {} as Ctx['userId'];
    const _check2: Ctx['userId'] = {} as string | null;
    void _check1;
    void _check2;
  });

  it('createEntityContext() return type preserves TModel generic', () => {
    // Verify the factory function threads TModel through to the return type
    const ctx = createEntityContext({ userId: 'user-1' }, {} as EntityOperations<UsersModel>, {});

    // ctx.entity should be typed with UsersModel
    type CreateParam = Parameters<typeof ctx.entity.create>[0];

    // email should be present
    const _check: CreateParam['email'] = {} as CreateParam['email'];
    void _check;

    // @ts-expect-error — createdAt is readOnly, excluded from $create_input
    type _Test = CreateParam['createdAt'];
  });
});
