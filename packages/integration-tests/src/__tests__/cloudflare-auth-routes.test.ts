/**
 * Integration test: createHandler() serves auth routes of a createServer() app.
 *
 * createServer({ auth }) exposes `requestHandler`, which routes `/api/auth/*` to the
 * auth handler and everything else to the entity handler. `app.handler` alone answers
 * 404 for auth routes, so both createHandler forms must use `requestHandler`.
 *
 * Uses public package imports only.
 */
import { describe, expect, it } from '@vertz/test';
import { generateKeyPairSync } from 'node:crypto';
import { createHandler } from '@vertz/cloudflare';
import { createDb, d } from '@vertz/db';
import { authModels, createServer, entity, rules } from '@vertz/server';

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const notesModel = d.model(d.table('notes', { id: d.uuid().primary(), title: d.text() }));

function createAppWithAuth() {
  const db = createDb({
    models: { ...authModels, notes: notesModel },
    dialect: 'sqlite',
    path: ':memory:',
  });
  return createServer({
    entities: [entity('notes', { model: notesModel, access: { list: rules.public } })],
    db,
    auth: {
      session: { strategy: 'jwt', ttl: '60s' },
      privateKey: privateKey as string,
      publicKey: publicKey as string,
      emailPassword: { enabled: true },
    },
  });
}

const ctx = {} as ExecutionContext;

describe('Feature: Cloudflare createHandler serves auth routes', () => {
  describe('Given a createServer() app with auth', () => {
    describe('When createHandler(app) receives GET /api/auth/session without a cookie', () => {
      it('then answers 200 with a null session', async () => {
        const worker = createHandler(createAppWithAuth());

        const response = await worker.fetch(
          new Request('http://localhost/api/auth/session'),
          {},
          ctx,
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ session: null });
      });
    });

    describe('When createHandler({ app }) receives GET /api/auth/session without a cookie', () => {
      it('then answers 200 with a null session', async () => {
        const worker = createHandler({ app: () => createAppWithAuth() });

        const response = await worker.fetch(
          new Request('http://localhost/api/auth/session'),
          {},
          ctx,
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ session: null });
      });
    });
  });
});

describe('Feature: Cloudflare createHandler initializes the app (auth tables)', () => {
  describe('Given a createServer() app with auth on a fresh database', () => {
    describe('When the first request is a sign-up POST', () => {
      it('then creates the auth tables first and answers 201', async () => {
        const worker = createHandler({ app: () => createAppWithAuth() });

        const response = await worker.fetch(
          new Request('http://localhost/api/auth/signup', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: 'http://localhost',
              'X-VTZ-Request': '1',
            },
            body: JSON.stringify({ email: 'worker@example.com', password: 'password123' }),
          }),
          {},
          ctx,
        );

        expect(response.status).toBe(201);
        expect(response.headers.getSetCookie()).toHaveLength(2);
      });
    });
  });
});
