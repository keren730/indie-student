import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { exerciseSpecs, practiceAnswers, practiceSessions, topics, users } from '../db/schema.js';
import { generateQuestions } from '../questions/generate.js';
import { createRng } from '../questions/rng.js';
import type { Prompt, Question } from '../questions/spec.js';
import type { AuthUser } from './auth.js';

// Both mean "nothing you are allowed to see": a missing session and someone else's look the same.
export class NotFoundError extends Error {}
// You can see this session (a parent viewing a child) but may not act on it.
export class ForbiddenError extends Error {}
export class AlreadyAnsweredError extends Error {}

export const MAX_QUESTIONS = 30;

export async function startSession(database: Database, user: AuthUser, topicSlug: string, count: number): Promise<{ id: string }> {
  const [topic] = await database.select({ id: topics.id }).from(topics).where(eq(topics.slug, topicSlug));
  if (!topic) throw new NotFoundError('No such topic');

  const specs = await database
    .select({ spec: exerciseSpecs.spec })
    .from(exerciseSpecs)
    .where(eq(exerciseSpecs.topicId, topic.id))
    .orderBy(asc(exerciseSpecs.label));
  if (specs.length === 0) throw new NotFoundError('This topic has no exercises yet');

  // The seed decides everything: which spec, and which numbers. Keeping it is enough to
  // re-create the same questions later.
  const seed = randomUUID();
  const chosen = specs[createRng(seed).int(0, specs.length - 1)]!.spec;
  generateQuestions(chosen, seed, count); // fail now, not halfway through a child's session

  const [session] = await database
    .insert(practiceSessions)
    .values({ userId: user.id, topicId: topic.id, spec: chosen, seed, questionCount: count })
    .returning({ id: practiceSessions.id });
  return { id: session!.id };
}

interface LoadedSession {
  id: string;
  userId: string;
  spec: unknown;
  seed: string;
  questionCount: number;
}

// Who may open a session: the person practising, or a parent in the same family.
// Anyone else gets "not found", so the answer does not reveal whether the id exists.
async function loadSession(database: Database, actor: AuthUser, sessionId: string): Promise<LoadedSession> {
  const [row] = await database
    .select({
      id: practiceSessions.id,
      userId: practiceSessions.userId,
      spec: practiceSessions.spec,
      seed: practiceSessions.seed,
      questionCount: practiceSessions.questionCount,
      ownerFamilyId: users.familyId,
    })
    .from(practiceSessions)
    .innerJoin(users, eq(users.id, practiceSessions.userId))
    .where(eq(practiceSessions.id, sessionId));

  const isOwner = row?.userId === actor.id;
  const isParentOfOwner = row?.ownerFamilyId === actor.familyId && actor.role === 'parent';
  if (!row || !(isOwner || isParentOfOwner)) throw new NotFoundError('No such practice session');
  return row;
}

function questionsOf(session: LoadedSession): Question[] {
  return generateQuestions(session.spec, session.seed, session.questionCount);
}

export interface SessionView {
  id: string;
  questions: { index: number; prompt: Prompt; answered: boolean }[];
}

// What the client needs to show the questions. Never includes the answers.
export async function getSessionView(database: Database, actor: AuthUser, sessionId: string): Promise<SessionView> {
  const session = await loadSession(database, actor, sessionId);
  const answered = await database
    .select({ index: practiceAnswers.questionIndex })
    .from(practiceAnswers)
    .where(eq(practiceAnswers.sessionId, session.id));
  const answeredIndexes = new Set(answered.map((a) => a.index));
  return {
    id: session.id,
    questions: questionsOf(session).map((q, index) => ({
      index,
      prompt: q.prompt,
      answered: answeredIndexes.has(index),
    })),
  };
}

// One answer per question. The database primary key (session, question) enforces it, so two
// requests racing each other cannot both succeed.
export async function submitAnswer(
  database: Database,
  actor: AuthUser,
  sessionId: string,
  questionIndex: number,
  givenAnswer: number,
): Promise<{ correct: boolean; correctAnswer: number }> {
  const session = await loadSession(database, actor, sessionId);
  if (session.userId !== actor.id) throw new ForbiddenError('Only the person practising can answer');

  const question = questionsOf(session)[questionIndex];
  if (!question) throw new NotFoundError('No such question');

  const correct = givenAnswer === question.answer;
  const inserted = await database
    .insert(practiceAnswers)
    .values({ sessionId: session.id, questionIndex, givenAnswer, correct })
    .onConflictDoNothing()
    .returning({ index: practiceAnswers.questionIndex });
  if (inserted.length === 0) throw new AlreadyAnsweredError('This question was already answered');

  // Safe to reveal now: the answer is locked in and cannot be changed.
  return { correct, correctAnswer: question.answer };
}

export interface ResultsView {
  id: string;
  answered: number;
  correct: number;
  total: number;
  questions: {
    index: number;
    prompt: Prompt;
    // Only after a question is answered. Unanswered ones reveal nothing.
    result: { givenAnswer: number; correct: boolean; correctAnswer: number } | null;
  }[];
}

export async function getResults(database: Database, actor: AuthUser, sessionId: string): Promise<ResultsView> {
  const session = await loadSession(database, actor, sessionId);
  const answers = await database
    .select()
    .from(practiceAnswers)
    .where(and(eq(practiceAnswers.sessionId, session.id)));
  const byIndex = new Map(answers.map((a) => [a.questionIndex, a]));

  const questions = questionsOf(session).map((q, index) => {
    const answer = byIndex.get(index);
    return {
      index,
      prompt: q.prompt,
      result: answer ? { givenAnswer: answer.givenAnswer, correct: answer.correct, correctAnswer: q.answer } : null,
    };
  });
  return {
    id: session.id,
    answered: answers.length,
    correct: answers.filter((a) => a.correct).length,
    total: questions.length,
    questions,
  };
}
