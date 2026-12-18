import type { PostMeta } from './blog';
import { SITE_URL } from './site';

/** Static part of `/llms.txt`: an LLM-friendly entry point to Vertz. */
export const LLMS_TXT = `# Vertz

> Backend framework for APIs that agents and UIs can both use. Define tables with \`d.table()\` and declarative access rules with \`rules.*\`; Vertz serves typed REST endpoints, an OpenAPI spec and a generated TypeScript SDK. MCP tools are coming.

## Docs

- [Quickstart](https://docs.vertz.dev/quickstart)
- [Installation](https://docs.vertz.dev/installation)
- [LLM Quick Reference](https://docs.vertz.dev/guides/llm-quick-reference)
- [Full Docs (LLM-optimized)](https://docs.vertz.dev/llms-full.txt)

## Key Concepts

- **Schema**: \`d.table()\` and \`d.model()\` define your data (\`@vertz/db\`). PostgreSQL, SQLite and Cloudflare D1.
- **Entities**: \`entity()\` exposes typed CRUD endpoints under \`/api/\` (\`@vertz/server\`), e.g. \`GET /api/tasks\`, \`POST /api/tasks\`.
- **Access rules**: every operation declares a rule: \`rules.public\`, \`rules.authenticated()\`, \`rules.entitlement('task:update')\`, \`rules.where({ createdBy: rules.user.id })\`, composed with \`rules.all()\` / \`rules.any()\`. Rules are data, not callbacks.
- **Tenant isolation**: entities with a \`tenantId\` column are scoped to the caller's tenant by default. Opt out explicitly with \`tenantScoped: false\`.
- **OpenAPI and SDK**: the server generates an OpenAPI spec from your entities, and a typed TypeScript SDK is generated from that spec, so any frontend or agent can call the API with types.
- **MCP (coming)**: each operation exposed as an MCP tool, checked by the same access rules as REST.
- **Errors as values**: \`Result\` types from \`@vertz/errors\` instead of thrown exceptions.

## Packages

| Layer         | Package          | Purpose                                     |
|---------------|------------------|---------------------------------------------|
| Schema        | @vertz/schema    | Validation schemas                          |
| Database      | @vertz/db        | Typed tables, models, migrations            |
| Server        | @vertz/server    | Entities, access rules, REST, OpenAPI       |
| Errors        | @vertz/errors    | Result types                                |
| Client        | @vertz/fetch     | Runtime for the generated SDK               |
| SDK generator | @vertz/openapi   | OpenAPI spec to typed TypeScript SDK        |

## Source Code

- [GitHub](https://github.com/vertz-dev/vertz)
- [Documentation](https://docs.vertz.dev)
`;

/** `/llms.txt`: the static overview plus a `## Blog` section listing every published post. */
export function renderLlmsTxt(posts: PostMeta[]): string {
  const published = posts.filter((p) => !p.draft);
  if (published.length === 0) return LLMS_TXT;
  const section = [
    '',
    '## Blog',
    '',
    'Long-form posts about building Vertz:',
    '',
    ...published.map((p) => `- [${p.title}](${SITE_URL}/blog/${p.slug}) — ${p.description}`),
    '',
  ].join('\n');
  return `${LLMS_TXT.trimEnd()}\n${section}`;
}
