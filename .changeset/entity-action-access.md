---
'@vertz/server': patch
'@vertz/db': patch
---

Custom entity actions now load their row with the same tenant filter as `get`, so a record-level action on a row outside the caller's tenant returns 404.

`rules.entitlement()` is now evaluated in custom entity actions, service actions and agent invoke routes, including on servers that define no entities; previously it always denied there. On servers without entities, auth now also receives the auto-wired role and closure stores (access set in the JWT, `/api/auth/access-set`, automatic tenant endpoints), matching servers with entities. Tenant listing and tenant-level resolution no longer fail when the tenant table isn't registered as an entity.

Client `where` filters on list endpoints now narrow the result set instead of replacing a `rules.where()` condition on the same column. The same applies when the indirect tenant filter and an access rule constrain the same column, and to `rules.all()` with several `rules.where()` on one column. Hidden and non-filterable columns are now also rejected inside `AND`, `OR` and `NOT` filters and through JSONB path keys (`col->key` is checked as `col`), and malformed filters return 400.

When an entity's composite primary key includes a column that is also filtered by the access scope (for example `tenantId`), the id from the URL no longer replaces the filter value: both conditions must match. Custom action paths on composite-key entities must name every key column or none of them, and `:id` is only treated as the record id when it is a whole path segment.
