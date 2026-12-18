import type { Diagnostic } from '../errors';

// ── Source location mixin ──────────────────────────────────────────

export interface SourceLocation {
  sourceFile: string;
  sourceLine: number;
  sourceColumn: number;
}

// ── Top-level IR ───────────────────────────────────────────────────

export interface AppIR {
  app: AppDefinition;
  env?: EnvIR;
  modules: ModuleIR[];
  middleware: MiddlewareIR[];
  schemas: SchemaIR[];
  entities: EntityIR[];
  services: ServiceIR[];
  databases: DatabaseIR[];
  access?: AccessIR;
  auth?: AuthIR;
  dependencyGraph: DependencyGraphIR;
  diagnostics: Diagnostic[];
}

// ── Auth ────────────────────────────────────────────────────────

export interface AuthIR {
  /** Which auth features are configured in createServer({ auth }). */
  features: AuthFeature[];
}

export type AuthFeature =
  | 'emailPassword'
  | 'tenant'
  | 'providers'
  | 'mfa'
  | 'emailVerification'
  | 'passwordReset';

// ── Access ────────────────────────────────────────────────────────

export interface AccessIR extends SourceLocation {
  entities: AccessEntityIR[];
  entitlements: string[];
  whereClauses: AccessWhereClauseIR[];
}

export interface AccessEntityIR {
  name: string;
  roles: string[];
}

export interface AccessWhereClauseIR {
  entitlement: string;
  conditions: AccessWhereCondition[];
}

export type AccessWhereCondition =
  | { kind: 'marker'; column: string; marker: 'user.id' | 'user.tenantId' }
  | { kind: 'literal'; column: string; value: string | number | boolean };

// ── App ────────────────────────────────────────────────────────────

export interface AppDefinition extends SourceLocation {
  /** Prefix every route is served under (createServer `apiPrefix`, default `/api`). */
  apiPrefix: string;
  version?: string;
  globalMiddleware: MiddlewareRef[];
  moduleRegistrations: ModuleRegistration[];
}

export interface ModuleRegistration {
  moduleName: string;
  options?: Record<string, unknown>;
}

// ── Env ────────────────────────────────────────────────────────────

export interface EnvIR extends SourceLocation {
  loadFiles: string[];
  schema?: SchemaRef;
  variables: EnvVariableIR[];
}

export interface EnvVariableIR {
  name: string;
  type: string;
  hasDefault: boolean;
  required: boolean;
}

// ── Module ─────────────────────────────────────────────────────────

export interface ModuleIR extends SourceLocation {
  name: string;
  imports: ImportRef[];
  options?: SchemaRef;
  services: ServiceIR[];
  routers: RouterIR[];
  exports: string[];
}

export interface ImportRef {
  localName: string;
  sourceModule?: string;
  sourceExport?: string;
  isEnvImport: boolean;
}

// ── Service ────────────────────────────────────────────────────────

export interface ServiceIR extends SourceLocation {
  name: string;
  /** Module name — set for module-scoped services, omitted for standalone services */
  moduleName?: string;
  inject: InjectRef[];
  actions: ServiceActionIR[];
  access: Record<string, EntityAccessRuleKind>;
}

export interface ServiceActionIR {
  name: string;
  method: HttpMethod;
  path?: string;
  body?: SchemaRef;
  response?: SchemaRef;
}

export interface InjectRef {
  localName: string;
  resolvedToken: string;
}

/** @deprecated Use ServiceActionIR instead — kept for backward compat during migration */
export interface ServiceMethodIR {
  name: string;
  parameters: ServiceMethodParam[];
  returnType: string;
}

/** @deprecated Use ServiceActionIR instead */
export interface ServiceMethodParam {
  name: string;
  type: string;
}

// ── Router ─────────────────────────────────────────────────────────

export interface RouterIR extends SourceLocation {
  name: string;
  moduleName: string;
  prefix: string;
  inject: InjectRef[];
  routes: RouteIR[];
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD' | 'OPTIONS';

export interface RouteIR extends SourceLocation {
  method: HttpMethod;
  path: string;
  fullPath: string;
  operationId: string;
  params?: SchemaRef;
  query?: SchemaRef;
  body?: SchemaRef;
  headers?: SchemaRef;
  response?: SchemaRef;
  middleware: MiddlewareRef[];
  description?: string;
  tags: string[];
}

// ── Middleware ──────────────────────────────────────────────────────

export interface MiddlewareIR extends SourceLocation {
  name: string;
  inject: InjectRef[];
  headers?: SchemaRef;
  params?: SchemaRef;
  query?: SchemaRef;
  body?: SchemaRef;
  requires?: SchemaRef;
  provides?: SchemaRef;
}

export interface MiddlewareRef {
  name: string;
  sourceFile: string;
}

// ── Schema ─────────────────────────────────────────────────────────

export interface SchemaIR extends SourceLocation {
  name: string;
  id?: string;
  moduleName: string;
  namingConvention: SchemaNameParts;
  jsonSchema?: Record<string, unknown>;
  isNamed: boolean;
}

export interface SchemaNameParts {
  operation?: string;
  entity?: string;
  part?: string;
}

export type SchemaRef = NamedSchemaRef | InlineSchemaRef;

export interface NamedSchemaRef {
  kind: 'named';
  schemaName: string;
  sourceFile: string;
  jsonSchema?: Record<string, unknown>;
}

export interface InlineSchemaRef {
  kind: 'inline';
  sourceFile: string;
  jsonSchema?: Record<string, unknown>;
  resolvedFields?: ResolvedField[];
}

/** Structured field info extracted from resolved TypeScript types. */
export interface ResolvedField {
  name: string;
  tsType: 'string' | 'number' | 'boolean' | 'date' | 'unknown';
  optional: boolean;
}

// ── Database ──────────────────────────────────────────────────────

export interface DatabaseIR extends SourceLocation {
  modelKeys: string[];
  modelValues: string[];
}

// ── Entity ─────────────────────────────────────────────────────────

export interface EntityIR extends SourceLocation {
  name: string;
  modelRef: EntityModelRef;
  access: EntityAccessIR;
  hooks: EntityHooksIR;
  actions: EntityActionIR[];
  relations: EntityRelationIR[];
  expose?: EntityExposeIR;
  tenantScoped?: boolean;
  table?: string;
}

export interface EntityExposeIR {
  select: EntityExposeFieldIR[];
  allowWhere?: string[];
  allowOrderBy?: string[];
  include?: EntityExposeRelationIR[];
}

export interface EntityExposeFieldIR {
  name: string;
  conditional: boolean;
}

export interface EntityExposeRelationIR {
  name: string;
  entity?: string;
  type?: 'one' | 'many';
  select?: EntityExposeFieldIR[];
}

export interface EntityModelRef {
  variableName: string;
  importSource?: string;
  tableName?: string;
  schemaRefs: EntityModelSchemaRefs;
  primaryKey?: string;
  hiddenFields?: string[];
}

export interface EntityModelSchemaRefs {
  response?: SchemaRef;
  createInput?: SchemaRef;
  updateInput?: SchemaRef;
  resolved: boolean;
}

export interface EntityAccessIR {
  list: EntityAccessRuleKind;
  get: EntityAccessRuleKind;
  create: EntityAccessRuleKind;
  update: EntityAccessRuleKind;
  delete: EntityAccessRuleKind;
  custom: Record<string, EntityAccessRuleKind>;
}

export type EntityAccessRuleKind = 'none' | 'false' | 'function';

export interface EntityHooksIR {
  before: ('create' | 'update')[];
  after: ('create' | 'update' | 'delete')[];
}

export interface EntityActionIR extends SourceLocation {
  name: string;
  method: HttpMethod;
  path?: string;
  params?: SchemaRef;
  query?: SchemaRef;
  headers?: SchemaRef;
  body?: SchemaRef;
  response?: SchemaRef;
}

export interface EntityRelationIR {
  name: string;
  type?: 'one' | 'many';
  entity?: string;
  selection: 'all' | string[];
  allowWhere?: string[];
  allowOrderBy?: string[];
  maxLimit?: number;
}

// ── Shared context types ──────────────────────────────────────────

export interface ModuleDefContext {
  moduleDefVariables: Map<string, string>;
}

// ── Dependency Graph ───────────────────────────────────────────────

export interface DependencyGraphIR {
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  initializationOrder: string[];
  circularDependencies: string[][];
}

export type DependencyNodeKind = 'module' | 'service' | 'router' | 'middleware';

export interface DependencyNode {
  id: string;
  kind: DependencyNodeKind;
  name: string;
  moduleName?: string;
}

export type DependencyEdgeKind = 'imports' | 'inject' | 'uses-middleware' | 'exports';

export interface DependencyEdge {
  from: string;
  to: string;
  kind: DependencyEdgeKind;
}
