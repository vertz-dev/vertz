---
'@vertz/cli': patch
---

The `vertz dev` schema sync and the `vertz db` commands evaluate `vertz.config.ts` with the project's `.env` files applied (the shell still wins). `vertz dev`, `vertz db migrate`, `push`, `reset` and `pull` read `.env`, `.env.development`, `.env.local` and `.env.development.local`, the same values `vertz dev` gives the server. `vertz db deploy`, `status` and `baseline` read only `.env` and `.env.local`, so they never pick up the development database from `.env.development*`. `url: process.env.DATABASE_URL` therefore points at the app's database instead of an unset variable. A `url` that is set but empty, or a Postgres config without a `url`, is now an error instead of a connection to the default database.
