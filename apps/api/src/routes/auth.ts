import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SESSION_COOKIE, currentOwnerId, currentToken, currentUser, requireUser } from '../auth/require-user.js';
import type { Database } from '../db/client.js';
import { EmailTakenError, getSession, login, logout, registerFamily, switchToChild, switchToOwner } from '../services/auth.js';

const cookieOptions = {
  httpOnly: true, // browser JavaScript cannot read it, which limits the damage of an XSS bug
  sameSite: 'lax' as const, // not sent on cross-site POSTs, which blocks most CSRF
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: 30 * 24 * 60 * 60,
};

// Limits for the routes that cost CPU or let someone guess a password.
const limits = {
  // Per IP address.
  login: { max: 5, timeWindow: '1 minute' },
  register: { max: 10, timeWindow: '1 hour' },
  // Per session, not per IP: on a shared family tablet the child at the keyboard is the one locked out.
  switchToParent: {
    max: 5,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) => request.cookies[SESSION_COOKIE] ?? request.ip,
  },
};

const credentials = {
  email: { type: 'string', format: 'email', maxLength: 254 },
  // Cap the length: hashing a huge password would be a cheap way to burn server CPU.
  password: { type: 'string', minLength: 8, maxLength: 200 },
} as const;

export async function authRoutes(app: FastifyInstance, options: { db: Database }) {
  const { db } = options;

  app.post<{ Body: { familyName: string; displayName: string; email: string; password: string } }>(
    '/auth/register',
    {
      config: { rateLimit: limits.register },
      schema: {
        body: {
          type: 'object',
          required: ['familyName', 'displayName', 'email', 'password'],
          properties: {
            familyName: { type: 'string', minLength: 1, maxLength: 100 },
            displayName: { type: 'string', minLength: 1, maxLength: 100 },
            ...credentials,
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const user = await registerFamily(db, request.body);
        return reply.code(201).send({ user });
      } catch (error) {
        if (error instanceof EmailTakenError) return reply.code(409).send({ error: 'Email already registered' });
        throw error;
      }
    },
  );

  app.post<{ Body: { email: string; password: string } }>(
    '/auth/login',
    {
      config: { rateLimit: limits.login },
      schema: { body: { type: 'object', required: ['email', 'password'], properties: credentials } },
    },
    async (request, reply) => {
      const token = await login(db, request.body.email, request.body.password);
      if (!token) return reply.code(401).send({ error: 'Invalid email or password' });
      const session = await getSession(db, token);
      return reply.setCookie(SESSION_COOKIE, token, cookieOptions).send({ user: session?.user });
    },
  );

  app.post('/auth/logout', async (request, reply) => {
    const token = readToken(request);
    if (token) await logout(db, token);
    return reply.clearCookie(SESSION_COOKIE, { path: '/' }).code(204).send();
  });

  // Pick a child profile on this device. No password: the parent is already logged in.
  app.post<{ Body: { userId: string } }>(
    '/auth/switch-profile',
    {
      preHandler: requireUser(db),
      schema: {
        body: {
          type: 'object',
          required: ['userId'],
          properties: { userId: { type: 'string', format: 'uuid' } },
        },
      },
    },
    async (request, reply) => {
      const user = currentUser(request);
      // Only children of the same family can be switched to. A parent profile needs the password route below.
      const ok = await switchToChild(db, currentToken(request), user.familyId, request.body.userId);
      if (!ok) return reply.code(404).send({ error: 'No such child in your family' });
      const session = await getSession(db, currentToken(request));
      return { user: session?.user };
    },
  );

  // Back to the parent who logged in. Requires that parent's password.
  app.post<{ Body: { password: string } }>(
    '/auth/switch-to-parent',
    {
      config: { rateLimit: limits.switchToParent },
      preHandler: requireUser(db),
      schema: {
        body: { type: 'object', required: ['password'], properties: { password: credentials.password } },
      },
    },
    async (request, reply) => {
      const ok = await switchToOwner(db, currentToken(request), currentOwnerId(request), request.body.password);
      if (!ok) return reply.code(401).send({ error: 'Wrong password' });
      const session = await getSession(db, currentToken(request));
      return { user: session?.user };
    },
  );

  app.get('/auth/me', { preHandler: requireUser(db) }, async (request) => {
    return { user: currentUser(request) };
  });
}

function readToken(request: FastifyRequest): string | undefined {
  return request.cookies[SESSION_COOKIE];
}
