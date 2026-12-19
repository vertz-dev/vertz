import { entity, rules } from '@vertz/server';
import { contactsModel } from './schema';

export const contacts = entity('contacts', {
  model: contactsModel,
  access: {
    list: rules.public,
    get: rules.public,
    create: rules.public,
    update: rules.public,
    delete: rules.public,
  },
});
