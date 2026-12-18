import type { ListOptions, ModelDef } from '@vertz/db';
import type { EntityId, ListResult } from './crud-pipeline';

/**
 * EntityOperations — typed CRUD facade for a single entity.
 *
 * When used as `ctx.entity`, TModel fills in actual column types.
 * When used as `ctx.entities.*`, TModel defaults to `ModelDef` (loose typing).
 */
export interface EntityOperations<TModel extends ModelDef = ModelDef> {
  /** Returns null when the row doesn't exist or belongs to another tenant. */
  get(id: EntityId): Promise<TModel['table']['$response'] | null>;
  list(options?: ListOptions<TModel>): Promise<ListResult<TModel['table']['$response']>>;
  create(data: TModel['table']['$create_input']): Promise<TModel['table']['$response']>;
  update(
    id: EntityId,
    data: TModel['table']['$update_input'],
  ): Promise<TModel['table']['$response']>;
  delete(id: EntityId): Promise<void>;
}
