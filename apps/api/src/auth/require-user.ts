import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/client.js';
import { getSession, type AuthUser } from '../services/auth.js';

export const SESSION_COOKIE = 'session';

// Tells TypeScript that a request can carry the logged-in user.
declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
    /** The parent who logged in, even while a child profile is active. */
    sessionOwnerId?: string;
  }
}

// A guard that runs before a route handler (Fastify calls it a preHandler).
// With no valid session it answers 401 and the handler never runs.
// With one, it puts the user on `request.user`. This is the ONLY place a user identity comes from:
// handlers must take familyId from here, never from the URL, query or body.
export function requireUser(db: Database) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies[SESSION_COOKIE];
    const session = token ? await getSession(db, token) : null;
    if (!session) return reply.code(401).send({ error: 'Not logged in' });
    request.user = session.user;
    request.sessionOwnerId = session.ownerId;
  };
}

// For routes behind requireUser: returns the user, or fails loudly if the guard was forgotten.
export function currentUser(request: FastifyRequest): AuthUser {
  if (!request.user) throw new Error('currentUser() called on a route without requireUser');
  return request.user;
}

export function currentToken(request: FastifyRequest): string {
  const token = request.cookies[SESSION_COOKIE];
  if (!token) throw new Error('currentToken() called on a route without requireUser');
  return token;
}

export function currentOwnerId(request: FastifyRequest): string {
  if (!request.sessionOwnerId) throw new Error('currentOwnerId() called on a route without requireUser');
  return request.sessionOwnerId;
}
