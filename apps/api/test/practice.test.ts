import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { db, pool } from '../src/db/client.js';
import { families, users } from '../src/db/schema.js';
import { seedCurriculum, seedExerciseSpecs } from '../src/db/seed.js';
import { grade4Math } from '../src/curriculum/grade4-math.js';
import { grade4MathSpecs } from '../src/content/synthetic/grade4-math-specs.js';
import type { Prompt } from '../src/questions/spec.js';

const TEST_DOMAIN = '@practice-test.example';
const PASSWORD = 'correct-horse-battery';
const TOPIC = 'multiplication-tables';

// The test works out the right answer itself, from the prompt alone.
function solve({ operator, operands: [a, b] }: Prompt): number {
  return { '+': a + b, '-': a - b, '×': a * b, '÷': a / b }[operator];
}

describe('practice sessions', () => {
  const app = buildApp({ db, rateLimits: false });

  const post = (cookie: string, url: string, payload: object) => app.inject({ method: 'POST', url, headers: { cookie }, payload });
  const get = (cookie: string, url: string) => app.inject({ method: 'GET', url, headers: { cookie } });

  async function login(email: string) {
    const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: PASSWORD } });
    return `session=${res.cookies[0]?.value}`;
  }

  // A family with a parent and two children. Each person gets their own logged-in cookie.
  async function newFamily(name: string) {
    const email = `${randomUUID()}${TEST_DOMAIN}`;
    await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { familyName: name, displayName: `${name} parent`, email, password: PASSWORD },
    });
    const parent = await login(email);
    const childIds: string[] = [];
    for (const n of ['one', 'two']) {
      const res = await post(parent, '/family/children', { displayName: `${name} child ${n}` });
      childIds.push(res.json().child.id);
    }
    // Switching profile changes the session, so each child uses a separate login of the same parent.
    const child1 = await login(email);
    await post(child1, '/auth/switch-profile', { userId: childIds[0] });
    const child2 = await login(email);
    await post(child2, '/auth/switch-profile', { userId: childIds[1] });
    return { parent, child1, child2 };
  }

  let a: Awaited<ReturnType<typeof newFamily>>;
  let b: Awaited<ReturnType<typeof newFamily>>;
  let sessionId: string;

  const startSession = async (cookie: string, count = 5) =>
    (await post(cookie, '/practice', { topicSlug: TOPIC, count })).json().id as string;
  const questions = async (cookie: string, id: string) =>
    (await get(cookie, `/practice/${id}`)).json().questions as { index: number; prompt: Prompt; answered: boolean }[];

  beforeAll(async () => {
    await seedCurriculum(db, grade4Math);
    await seedExerciseSpecs(db, grade4MathSpecs);
    a = await newFamily('Alpha');
    b = await newFamily('Beta');
    sessionId = await startSession(a.child1);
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

  describe('starting and reading', () => {
    it('serves the prompts and never the answers', async () => {
      const res = await get(a.child1, `/practice/${sessionId}`);
      expect(res.statusCode).toBe(200);
      expect(res.json().questions).toHaveLength(5);
      // No key called "answer" or "correctAnswer" anywhere (the harmless flag "answered" is fine).
      expect(JSON.stringify(res.json())).not.toMatch(/"(answer|correctAnswer)"/);
    });

    it('serves the same questions every time', async () => {
      expect(await questions(a.child1, sessionId)).toEqual(await questions(a.child1, sessionId));
    });

    it('makes different questions for different sessions', async () => {
      const other = await startSession(a.child1);
      expect(await questions(a.child1, other)).not.toEqual(await questions(a.child1, sessionId));
    });

    it('keeps its own copy of the spec, so reseeding specs does not change old sessions', async () => {
      const before = await questions(a.child1, sessionId);
      await seedExerciseSpecs(db, [
        { topic: TOPIC, specs: [{ label: 'Changed', spec: { kind: 'addition', digitsA: 2, digitsB: 2, carry: 'any' } }] },
      ]);
      try {
        expect(await questions(a.child1, sessionId)).toEqual(before);
      } finally {
        await seedExerciseSpecs(db, grade4MathSpecs);
      }
    });

    it.each([
      ['an unknown topic', { topicSlug: 'no-such-topic' }, 404],
      ['a topic with no exercises', { topicSlug: 'numbers' }, 404],
      ['a count of 0', { topicSlug: TOPIC, count: 0 }, 400],
      ['a count above the maximum', { topicSlug: TOPIC, count: 31 }, 400],
      ['a missing topic', {}, 400],
    ])('rejects %s', async (_name, body, status) => {
      expect((await post(a.child1, '/practice', body)).statusCode).toBe(status);
    });

    it('requires login everywhere', async () => {
      const id = sessionId;
      expect((await app.inject({ method: 'POST', url: '/practice', payload: { topicSlug: TOPIC } })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: `/practice/${id}` })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: `/practice/${id}/results` })).statusCode).toBe(401);
      const ans = await app.inject({
        method: 'POST',
        url: `/practice/${id}/answers`,
        payload: { questionIndex: 0, answer: 1 },
      });
      expect(ans.statusCode).toBe(401);
    });

    it('rejects an id that is not a UUID', async () => {
      expect((await get(a.child1, '/practice/not-a-uuid')).statusCode).toBe(400);
    });
  });

  describe('answering', () => {
    it('marks a right answer correct and a wrong one incorrect, and reveals the right answer', async () => {
      const id = await startSession(a.child1);
      const qs = await questions(a.child1, id);
      const right = solve(qs[0]!.prompt);

      const ok = await post(a.child1, `/practice/${id}/answers`, { questionIndex: 0, answer: right });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toEqual({ correct: true, correctAnswer: right });

      const bad = await post(a.child1, `/practice/${id}/answers`, { questionIndex: 1, answer: solve(qs[1]!.prompt) + 1 });
      expect(bad.json()).toEqual({ correct: false, correctAnswer: solve(qs[1]!.prompt) });
    });

    it('allows only one answer per question, so guessing is not a strategy', async () => {
      const id = await startSession(a.child1);
      const first = await post(a.child1, `/practice/${id}/answers`, { questionIndex: 0, answer: 1 });
      const second = await post(a.child1, `/practice/${id}/answers`, { questionIndex: 0, answer: 2 });
      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(409);
    });

    it('lets only one of two simultaneous answers through', async () => {
      const id = await startSession(a.child1);
      const attempt = () => post(a.child1, `/practice/${id}/answers`, { questionIndex: 0, answer: 7 });
      const codes = (await Promise.all([attempt(), attempt(), attempt()])).map((r) => r.statusCode).sort();
      expect(codes).toEqual([200, 409, 409]);
    });

    it.each([
      ['a question that does not exist', { questionIndex: 5, answer: 1 }, 404],
      ['a negative index', { questionIndex: -1, answer: 1 }, 400],
      ['a decimal answer', { questionIndex: 0, answer: 1.5 }, 400],
      ['a text answer', { questionIndex: 0, answer: 'seven' }, 400],
      ['a missing answer', { questionIndex: 0 }, 400],
    ])('rejects %s', async (_name, body, status) => {
      const id = await startSession(a.child1);
      expect((await post(a.child1, `/practice/${id}/answers`, body)).statusCode).toBe(status);
    });
  });

  describe('results', () => {
    it('counts answers and reveals only the questions that were answered', async () => {
      const id = await startSession(a.child1, 4);
      const qs = await questions(a.child1, id);
      await post(a.child1, `/practice/${id}/answers`, { questionIndex: 0, answer: solve(qs[0]!.prompt) });
      await post(a.child1, `/practice/${id}/answers`, { questionIndex: 2, answer: solve(qs[2]!.prompt) + 1 });

      const res = await get(a.child1, `/practice/${id}/results`);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body).toMatchObject({ answered: 2, correct: 1, total: 4 });
      expect(body.questions[0].result).toMatchObject({ correct: true });
      expect(body.questions[2].result).toMatchObject({ correct: false, correctAnswer: solve(qs[2]!.prompt) });
      expect(body.questions[1].result).toBeNull();
      expect(body.questions[3].result).toBeNull();
    });

    it('shows answered questions as answered when reading the session again', async () => {
      const id = await startSession(a.child1);
      await post(a.child1, `/practice/${id}/answers`, { questionIndex: 1, answer: 3 });
      const qs = await questions(a.child1, id);
      expect(qs.map((q) => q.answered)).toEqual([false, true, false, false, false]);
    });
  });

  describe('who may see what', () => {
    it("lets a parent see their child's results but not answer for them", async () => {
      const id = await startSession(a.child1);
      expect((await get(a.parent, `/practice/${id}`)).statusCode).toBe(200);
      expect((await get(a.parent, `/practice/${id}/results`)).statusCode).toBe(200);
      const answer = await post(a.parent, `/practice/${id}/answers`, { questionIndex: 0, answer: 1 });
      expect(answer.statusCode).toBe(403);
    });

    it("hides a child's session from their sibling", async () => {
      const id = await startSession(a.child1);
      expect((await get(a.child2, `/practice/${id}`)).statusCode).toBe(404);
      expect((await get(a.child2, `/practice/${id}/results`)).statusCode).toBe(404);
      expect((await post(a.child2, `/practice/${id}/answers`, { questionIndex: 0, answer: 1 })).statusCode).toBe(404);
    });

    it('hides every session from another family, parent or child, with the same 404 as a missing id', async () => {
      const missing = (await get(b.parent, `/practice/${randomUUID()}`)).json();
      for (const cookie of [b.parent, b.child1]) {
        for (const url of [`/practice/${sessionId}`, `/practice/${sessionId}/results`]) {
          const res = await get(cookie, url);
          expect(res.statusCode).toBe(404);
          expect(res.json()).toEqual({ error: 'No such practice session' });
        }
        const answer = await post(cookie, `/practice/${sessionId}/answers`, { questionIndex: 0, answer: 1 });
        expect(answer.statusCode).toBe(404);
      }
      expect(missing).toEqual({ error: 'No such practice session' });
    });

    it('leaves the owner untouched after another family tried to answer', async () => {
      const id = await startSession(a.child1);
      await post(b.child1, `/practice/${id}/answers`, { questionIndex: 0, answer: 1 });
      const results = (await get(a.child1, `/practice/${id}/results`)).json();
      expect(results.answered).toBe(0);
    });
  });
});
