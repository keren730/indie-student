import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { db, pool } from '../src/db/client.js';
import { families, users } from '../src/db/schema.js';

const TEST_DOMAIN = '@profiles-test.example';
const PASSWORD = 'correct-horse-battery';

describe('child profile switching', () => {
  const app = buildApp({ db, rateLimits: false });

  async function newFamily(name: string) {
    const email = `${randomUUID()}${TEST_DOMAIN}`;
    await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { familyName: name, displayName: `${name} parent`, email, password: PASSWORD },
    });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: PASSWORD } });
    const cookie = `session=${login.cookies[0]?.value}`;
    const child = await app.inject({
      method: 'POST',
      url: '/family/children',
      headers: { cookie },
      payload: { displayName: `${name} child` },
    });
    return { cookie, parentId: login.json().user.id as string, childId: child.json().child.id as string };
  }

  const post = (cookie: string, url: string, payload: object) => app.inject({ method: 'POST', url, headers: { cookie }, payload });
  const me = async (cookie: string) => (await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie } })).json().user;

  let a: Awaited<ReturnType<typeof newFamily>>;
  let b: Awaited<ReturnType<typeof newFamily>>;

  beforeAll(async () => {
    a = await newFamily('Alpha');
    b = await newFamily('Beta');
  });

  afterAll(async () => {
    const rows = await db
      .select({ familyId: users.familyId })
      .from(users)
      .where(like(users.email, `%${TEST_DOMAIN}`));
    for (const row of rows) await db.delete(families).where(eq(families.id, row.familyId));
    await app.close();
    await pool.end();
  });

  it('starts as the parent', async () => {
    expect((await me(a.cookie)).role).toBe('parent');
  });

  it('lets the parent switch to a child, who then acts with child permissions', async () => {
    const res = await post(a.cookie, '/auth/switch-profile', { userId: a.childId });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ id: a.childId, role: 'child' });
    expect((await me(a.cookie)).id).toBe(a.childId);

    const add = await post(a.cookie, '/family/children', { displayName: 'Not allowed' });
    expect(add.statusCode).toBe(403);
  });

  it('refuses to go back to the parent without the right password', async () => {
    const wrong = await post(a.cookie, '/auth/switch-to-parent', { password: 'wrong-password-123' });
    expect(wrong.statusCode).toBe(401);
    expect((await me(a.cookie)).role).toBe('child');
  });

  it('refuses to switch to the parent through the child route', async () => {
    const res = await post(a.cookie, '/auth/switch-profile', { userId: a.parentId });
    expect(res.statusCode).toBe(404);
    expect((await me(a.cookie)).role).toBe('child');
  });

  it('goes back to the parent with the right password', async () => {
    const res = await post(a.cookie, '/auth/switch-to-parent', { password: PASSWORD });
    expect(res.statusCode).toBe(200);
    expect((await me(a.cookie)).id).toBe(a.parentId);
  });

  it("cannot switch to another family's child", async () => {
    const res = await post(a.cookie, '/auth/switch-profile', { userId: b.childId });
    expect(res.statusCode).toBe(404);
    expect((await me(a.cookie)).id).toBe(a.parentId);
  });

  it('shows the active child only their own family, still', async () => {
    await post(a.cookie, '/auth/switch-profile', { userId: a.childId });
    const res = await app.inject({ method: 'GET', url: '/family/members', headers: { cookie: a.cookie } });
    expect(JSON.stringify(res.json())).not.toContain('Beta');
  });

  it('requires login and a valid id', async () => {
    expect((await app.inject({ method: 'POST', url: '/auth/switch-profile', payload: { userId: a.childId } })).statusCode).toBe(401);
    expect((await post(b.cookie, '/auth/switch-profile', { userId: 'not-a-uuid' })).statusCode).toBe(400);
  });
});
