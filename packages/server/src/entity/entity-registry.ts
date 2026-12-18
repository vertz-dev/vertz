import type { EntityOperations } from './entity-operations';
import type { ScopeCaller } from './crud-pipeline';
import type { EntityDefinition } from './types';

/** Builds entity operations bound to one caller's tenant scope. */
export type ScopedOpsFactory = (caller: ScopeCaller) => EntityOperations;

export class EntityRegistry {
  private readonly entries = new Map<string, EntityOperations>();
  private readonly scopedFactories = new Map<string, ScopedOpsFactory>();

  register(name: string, ops: EntityOperations): void {
    if (this.entries.has(name)) {
      throw new Error(`Entity "${name}" is already registered. Each entity name must be unique.`);
    }
    this.entries.set(name, ops);
  }

  get(name: string): EntityOperations {
    const entry = this.entries.get(name);
    if (!entry) {
      const available = [...this.entries.keys()].join(', ');
      throw new Error(`Entity "${name}" is not registered. Available entities: ${available}`);
    }
    return entry;
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /**
   * Registers how to build tenant-scoped operations for an entity. Used by request
   * contexts (`ctx.entity`, `ctx.entities`); `get()` and `createProxy()` stay unscoped
   * for framework internals that run without a request tenant.
   */
  registerScoped(name: string, factory: ScopedOpsFactory): void {
    this.scopedFactories.set(name, factory);
  }

  /**
   * Operations for `name` bound to the caller's tenant scope. Fails closed: throws when
   * no scoped factory was registered, rather than handing out unscoped operations.
   */
  getScoped(name: string, caller: ScopeCaller): EntityOperations {
    const factory = this.scopedFactories.get(name);
    if (!factory) {
      throw new Error(
        `Entity "${name}" has no tenant-scoped operations. Register its routes ` +
          `(generateEntityRoutes) or call registerScoped() before using it from a request.`,
      );
    }
    return factory(caller);
  }

  /** Create a Proxy for dot-access: proxy.users.get(id) */
  createProxy(): Record<string, EntityOperations> {
    return new Proxy({} as Record<string, EntityOperations>, {
      get: (_target, prop) => {
        // Ignore symbol access (e.g., Symbol.toPrimitive, Symbol.toStringTag)
        if (typeof prop === 'symbol') return undefined;
        return this.get(prop);
      },
    });
  }

  /**
   * Create a Proxy limited to injected entities, whose operations apply the caller's
   * tenant scope. Accessing a non-injected entity throws at runtime.
   */
  createRequestProxy(
    inject: Record<string, EntityDefinition>,
    caller: ScopeCaller,
  ): Record<string, EntityOperations> {
    const localToEntity = new Map<string, string>();
    for (const [localName, def] of Object.entries(inject)) {
      localToEntity.set(localName, def.name);
    }
    const resolved = new Map<string, EntityOperations>();

    return new Proxy({} as Record<string, EntityOperations>, {
      get: (_target, prop) => {
        if (typeof prop === 'symbol') return undefined;

        const entityName = localToEntity.get(prop);
        if (!entityName) {
          throw new Error(
            `Entity "${prop}" is not declared in inject. ` +
              `Injected entities: ${[...localToEntity.keys()].join(', ') || '(none)'}. ` +
              `Add it to the inject config to access it.`,
          );
        }
        let ops = resolved.get(entityName);
        if (!ops) {
          ops = this.getScoped(entityName, caller);
          resolved.set(entityName, ops);
        }
        return ops;
      },
    });
  }
}
