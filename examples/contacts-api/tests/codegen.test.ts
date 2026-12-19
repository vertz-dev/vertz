import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const EXAMPLE_DIR = resolve(import.meta.dirname, '..');
const GENERATED_DIR = resolve(EXAMPLE_DIR, 'src/generated');
const OPENAPI_PATH = resolve(EXAMPLE_DIR, '.vertz/generated/openapi.json');
const VERTZ_BIN = resolve(EXAMPLE_DIR, 'node_modules/.bin/vertz');

const readText = (path: string) => readFileSync(path, 'utf8');
const readJson = (path: string) => JSON.parse(readText(path));

describe('codegen', () => {
  beforeAll(() => {
    // Clean previous output to ensure a fresh run
    if (existsSync(GENERATED_DIR)) {
      rmSync(GENERATED_DIR, { recursive: true });
    }

    // Throws with the CLI's stderr when codegen exits non-zero.
    execFileSync(VERTZ_BIN, ['codegen'], { cwd: EXAMPLE_DIR, stdio: 'pipe' });
  }, 30_000);

  afterAll(() => {
    // Clean up generated files after tests
    if (existsSync(GENERATED_DIR)) {
      rmSync(GENERATED_DIR, { recursive: true });
    }
  });

  // ---------------------------------------------------------------------------
  // SDK file structure
  // ---------------------------------------------------------------------------

  describe('SDK output', () => {
    it('generates the client factory', () => {
      expect(existsSync(resolve(GENERATED_DIR, 'client.ts'))).toBe(true);
    });

    it('generates package.json with exports', () => {
      expect(existsSync(resolve(GENERATED_DIR, 'package.json'))).toBe(true);
    });

    it('generates README.md', () => {
      expect(existsSync(resolve(GENERATED_DIR, 'README.md'))).toBe(true);
    });

    it('generates entity SDK for contacts', () => {
      expect(existsSync(resolve(GENERATED_DIR, 'entities/contacts.ts'))).toBe(true);
    });

    it('generates entity schema for contacts', () => {
      expect(existsSync(resolve(GENERATED_DIR, 'schemas/contacts.ts'))).toBe(true);
    });

    it('generates entity types for contacts', () => {
      expect(existsSync(resolve(GENERATED_DIR, 'types/contacts.ts'))).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // SDK content
  // ---------------------------------------------------------------------------

  describe('SDK content', () => {
    it('client.ts exports createClient with contacts entity wired up', () => {
      const content = readText(resolve(GENERATED_DIR, 'client.ts'));
      expect(content).toContain('export function createClient');
      expect(content).toMatch(/import \{ FetchClient\b.*\} from '@vertz\/fetch'/);
      expect(content).toContain("import { createContactsSdk } from './entities/contacts'");
      expect(content).toContain('export interface ClientOptions');
      expect(content).toContain('contacts: createContactsSdk(client, options.optimistic)');
      expect(content).toContain('export type Client = ReturnType<typeof createClient>');
    });

    it('package.json maps the #generated imports to the SDK', () => {
      const pkg = readJson(resolve(GENERATED_DIR, 'package.json'));
      expect(pkg.imports['#generated']).toBe('./src/generated/client.ts');
      expect(pkg.imports['#generated/types']).toBe('./src/generated/types/index.ts');
    });

    it('README.md documents createClient usage and contacts resource', () => {
      const content = readText(resolve(GENERATED_DIR, 'README.md'));
      expect(content).toContain('createClient');
      expect(content).toContain('contacts');
    });

    it('entities/contacts.ts exports CRUD methods', () => {
      const content = readText(resolve(GENERATED_DIR, 'entities/contacts.ts'));
      expect(content).toContain('list');
      expect(content).toContain('get');
      expect(content).toContain('create');
      expect(content).toContain('update');
      expect(content).toContain('delete');
    });

    it('schemas/contacts.ts exports create and update input schemas', () => {
      const content = readText(resolve(GENERATED_DIR, 'schemas/contacts.ts'));
      expect(content).toContain('createContactsInputSchema');
      expect(content).toContain('updateContactsInputSchema');
    });

    it('types/contacts.ts exports response and input types', () => {
      const content = readText(resolve(GENERATED_DIR, 'types/contacts.ts'));
      expect(content).toContain('ContactsResponse');
      expect(content).toContain('CreateContactsInput');
      expect(content).toContain('UpdateContactsInput');
    });

    it('response types include all contact fields', () => {
      const content = readText(resolve(GENERATED_DIR, 'types/contacts.ts'));
      // At least one response type should have all model fields
      expect(content).toContain('id: string');
      expect(content).toContain('name: string');
      expect(content).toContain('createdAt: string');
      expect(content).toContain('updatedAt: string');
    });
  });

  // ---------------------------------------------------------------------------
  // OpenAPI spec
  // ---------------------------------------------------------------------------

  describe('OpenAPI spec', () => {
    it('generates an openapi.json file', () => {
      expect(existsSync(OPENAPI_PATH)).toBe(true);
    });

    it('produces a valid OpenAPI 3.1.0 document', () => {
      const spec = readJson(OPENAPI_PATH);
      expect(spec.openapi).toBe('3.1.0');
      expect(spec.info).toBeDefined();
      expect(spec.paths).toBeDefined();
    });

    it('defines /contacts and /contacts/{id} paths', () => {
      const spec = readJson(OPENAPI_PATH);
      expect(spec.paths['/contacts']).toBeDefined();
      expect(spec.paths['/contacts/{id}']).toBeDefined();
    });

    it('defines all CRUD operations with correct HTTP methods', () => {
      const spec = readJson(OPENAPI_PATH);

      // Collection endpoints
      expect(spec.paths['/contacts'].get).toBeDefined();
      expect(spec.paths['/contacts'].post).toBeDefined();

      // Item endpoints
      expect(spec.paths['/contacts/{id}'].get).toBeDefined();
      expect(spec.paths['/contacts/{id}'].patch).toBeDefined();
      expect(spec.paths['/contacts/{id}'].delete).toBeDefined();
    });

    it('assigns correct operationIds', () => {
      const spec = readJson(OPENAPI_PATH);
      expect(spec.paths['/contacts'].get.operationId).toBe('listContacts');
      expect(spec.paths['/contacts'].post.operationId).toBe('createContacts');
      expect(spec.paths['/contacts/{id}'].get.operationId).toBe('getContacts');
      expect(spec.paths['/contacts/{id}'].patch.operationId).toBe('updateContacts');
      expect(spec.paths['/contacts/{id}'].delete.operationId).toBe('deleteContacts');
    });

    it('uses correct response status codes', () => {
      const spec = readJson(OPENAPI_PATH);
      expect(spec.paths['/contacts'].get.responses['200']).toBeDefined();
      expect(spec.paths['/contacts'].post.responses['201']).toBeDefined();
      expect(spec.paths['/contacts/{id}'].get.responses['200']).toBeDefined();
      expect(spec.paths['/contacts/{id}'].patch.responses['200']).toBeDefined();
    });

    it('POST /contacts request body includes the name field as required', () => {
      const spec = readJson(OPENAPI_PATH);
      const body = spec.paths['/contacts'].post.requestBody;
      expect(body).toBeDefined();
      expect(body.required).toBe(true);

      const schema = body.content['application/json'].schema;
      expect(schema.properties.name).toBeDefined();
      expect(schema.properties.name.type).toBe('string');
      expect(schema.required).toContain('name');
    });

    it('response schema includes all contact model fields', () => {
      const spec = readJson(OPENAPI_PATH);
      const list = spec.paths['/contacts'].get.responses['200'].content['application/json'].schema;
      const schema = list.properties.items.items;
      expect(schema.properties.id).toBeDefined();
      expect(schema.properties.name).toBeDefined();
      expect(schema.properties.email).toBeDefined();
      expect(schema.properties.phone).toBeDefined();
      expect(schema.properties.notes).toBeDefined();
      expect(schema.properties.createdAt).toBeDefined();
      expect(schema.properties.updatedAt).toBeDefined();
    });

    it('tags operations with contacts', () => {
      const spec = readJson(OPENAPI_PATH);
      expect(spec.paths['/contacts'].get.tags).toContain('contacts');
      expect(spec.tags).toContainEqual({ name: 'contacts' });
    });
  });
});
