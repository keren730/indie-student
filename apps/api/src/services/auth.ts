import { createHash, randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { eq, and, gt, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { families, sessions, users } from '../db/schema.js';

const SESSION_DAYS = 30;

export interface AuthUser {
  id: string;
  familyId: string;
  role: 'parent' | 'child';
  displayName: string;
}

export class EmailTakenError extends Error {}

// A real hash of a throwaway password. Login verifies against it when the email is unknown,
// so "no such user" and "wrong password" take the same time and look the same to an attacker.
const dummyHash = await argon2.hash('not-a-real-password');

// The cookie holds the random token. The database only stores its hash.
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Creates a family and its first parent in one transaction: both rows exist or neither does.
export async function registerFamily(
  database: Database,
  input: { familyName: string; displayName: string; email: string; password: string },
): Promise<AuthUser> {
  const email = normalizeEmail(input.email);
  const passwordHash = await argon2.hash(input.password);

  return database.transaction(async (tx) => {
    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (existing) throw new EmailTakenError();

    const [family] = await tx.insert(families).values({ name: input.familyName }).returning();
    const [user] = await tx
      .insert(users)
      .values({ familyId: family!.id, role: 'parent', displayName: input.displayName, email, passwordHash })
      .returning();
    return { id: user!.id, familyId: user!.familyId, role: user!.role, displayName: user!.displayName };
  });
}

// Returns a new session token, or null if the email or password is wrong.
export async function login(database: Database, emailInput: string, password: string): Promise<string | null> {
  const email = normalizeEmail(emailInput);
  const [user] = await database.select().from(users).where(eq(users.email, email));

  const ok = await argon2.verify(user?.passwordHash ?? dummyHash, password);
  if (!user || !ok) return null;

  return createSession(database, user.id);
}

// Creates a session for a user and returns the token that goes in the cookie.
export async function createSession(database: Database, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await database.insert(sessions).values({
    id: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000),
  });
  return token;
}

export interface AuthSession {
  /** Who is using the app right now: the owner, or a child profile they switched to. */
  user: AuthUser;
  /** The parent who actually logged in. Needed to switch back. */
  ownerId: string;
}

// Finds the session behind a cookie token, or null if the token is unknown or expired.
export async function getSession(database: Database, token: string): Promise<AuthSession | null> {
  const [row] = await database
    .select({
      id: users.id,
      familyId: users.familyId,
      role: users.role,
      displayName: users.displayName,
      ownerId: sessions.userId,
    })
    .from(sessions)
    // The active profile if one was chosen, otherwise the owner.
    .innerJoin(users, eq(users.id, sql`coalesce(${sessions.activeUserId}, ${sessions.userId})`))
    .where(and(eq(sessions.id, hashToken(token)), gt(sessions.expiresAt, new Date())));
  if (!row) return null;
  const { ownerId, ...user } = row;
  return { user, ownerId };
}

// Switches the session to a child profile of the same family. Returns false if there is no such child.
export async function switchToChild(database: Database, token: string, familyId: string, childId: string): Promise<boolean> {
  const [child] = await database
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, childId), eq(users.familyId, familyId), eq(users.role, 'child')));
  if (!child) return false;
  await database
    .update(sessions)
    .set({ activeUserId: child.id })
    .where(eq(sessions.id, hashToken(token)));
  return true;
}

// Switches the session back to the parent who logged in, but only with their password:
// a child on a shared device must not be able to get parent powers by tapping a button.
export async function switchToOwner(database: Database, token: string, ownerId: string, password: string): Promise<boolean> {
  const [owner] = await database.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, ownerId));
  if (!owner?.passwordHash || !(await argon2.verify(owner.passwordHash, password))) return false;
  await database
    .update(sessions)
    .set({ activeUserId: null })
    .where(eq(sessions.id, hashToken(token)));
  return true;
}

export async function logout(database: Database, token: string): Promise<void> {
  await database.delete(sessions).where(eq(sessions.id, hashToken(token)));
}
