import { describe, it, expect, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { db, pool } from '../src/db/client.js';
import { families, users } from '../src/db/schema.js';

const TEST_DOMAIN = '@ratelimit-test.example';
const PASSWORD = 'correct-horse-battery';

// Each test gets its own app, so each starts with fresh counters.
describe('rate limits', () => {
  const apps: ReturnType<typeof buildApp>[] = [];
  const freshApp = () => {
    const app = buildApp({ db, rateLimits: true });
    apps.push(app);
    return app;
  };

  afterAll(async () => {
    const rows = await db
      .select({ familyId: users.familyId })
      .from(users)
      .where(like(users.email, `%${TEST_DOMAIN}`));
    for (const row of rows) await db.delete(families).where(eq(families.id, row.familyId));
    for (const app of apps) await app.close();
    await pool.end();
  });

  it('locks out login after 5 wrong attempts, even for the right password afterwards', async () => {
    const app = freshApp();
    const email = `${randomUUID()}${TEST_DOMAIN}`;
    await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { familyName: 'F', displayName: 'P', email, password: PASSWORD },
    });
    const attempt = (password: string) => app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } });

    // register did not use the login budget, so 5 wrong attempts are allowed
    for (let i = 0; i < 5; i++) expect((await attempt('wrong-password-123')).statusCode).toBe(401);
    const blocked = await attempt(PASSWORD);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  it('limits registration to 10 per hour per IP', async () => {
    const app = freshApp();
    const bad = () => app.inject({ method: 'POST', url: '/auth/register', payload: {} });
    for (let i = 0; i < 10; i++) expect((await bad()).statusCode).toBe(400);
    expect((await bad()).statusCode).toBe(429);
  });

  it('stops a child from guessing the parent password, and the limit follows the session', async () => {
    const app = freshApp();
    const email = `${randomUUID()}${TEST_DOMAIN}`;
    await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { familyName: 'F', displayName: 'P', email, password: PASSWORD },
    });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: PASSWORD } });
    const cookie = `session=${login.cookies[0]?.value}`;
    const child = await app.inject({
      method: 'POST',
      url: '/family/children',
      headers: { cookie },
      payload: { displayName: 'Kid' },
    });
    await app.inject({
      method: 'POST',
      url: '/auth/switch-profile',
      headers: { cookie },
      payload: { userId: child.json().child.id },
    });

    const guess = (password: string) =>
      app.inject({ method: 'POST', url: '/auth/switch-to-parent', headers: { cookie }, payload: { password } });
    for (let i = 0; i < 5; i++) expect((await guess('wrong-password-123')).statusCode).toBe(401);
    expect((await guess(PASSWORD)).statusCode).toBe(429);
  });

  it('does not limit other routes', async () => {
    const app = freshApp();
    for (let i = 0; i < 20; i++) expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
  });
});
