import { createDb } from '@vertz/db';
import { createServer } from '@vertz/server';
import { contacts } from './entities';
import { contactsModel } from './schema';

const db = createDb({
  models: { contacts: contactsModel },
  dialect: 'sqlite',
  path: '.vertz/data/app.db',
  migrations: { autoApply: true },
});

// `vertz dev` and `vertz start` import this module and serve the default export.
export default createServer({
  entities: [contacts],
  db,
});
