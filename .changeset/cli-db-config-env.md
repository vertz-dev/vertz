---
'@vertz/cli': patch
---

The `vertz dev` schema sync and every `vertz db` command evaluate `vertz.config.ts` with the project's `.env`, `.env.development`, `.env.local` and `.env.development.local` applied (the shell still wins), the same values `vertz dev` gives the server. `url: process.env.DATABASE_URL` therefore points at the app's database instead of an unset variable. A `url` that is set but empty, or a Postgres config without a `url`, is now an error instead of a connection to the default database.
