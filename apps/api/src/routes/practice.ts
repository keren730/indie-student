import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Database } from '../db/client.js';
import { currentUser, requireUser } from '../auth/require-user.js';
import {
  AlreadyAnsweredError,
  ForbiddenError,
  MAX_QUESTIONS,
  NotFoundError,
  getResults,
  getSessionView,
  startSession,
  submitAnswer,
} from '../services/practice.js';

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
} as const;

// Turns the service's errors into HTTP answers. Anything else is a real bug and becomes a 500.
function sendError(error: unknown, reply: FastifyReply) {
  if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
  if (error instanceof ForbiddenError) return reply.code(403).send({ error: error.message });
  if (error instanceof AlreadyAnsweredError) return reply.code(409).send({ error: error.message });
  throw error;
}

export async function practiceRoutes(app: FastifyInstance, options: { db: Database }) {
  const { db } = options;
  const guard = requireUser(db);

  app.post<{ Body: { topicSlug: string; count?: number } }>(
    '/practice',
    {
      preHandler: guard,
      schema: {
        body: {
          type: 'object',
          required: ['topicSlug'],
          properties: {
            topicSlug: { type: 'string', minLength: 1, maxLength: 100 },
            count: { type: 'integer', minimum: 1, maximum: MAX_QUESTIONS },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const session = await startSession(db, currentUser(request), request.body.topicSlug, request.body.count ?? 10);
        return reply.code(201).send(session);
      } catch (error) {
        return sendError(error, reply);
      }
    },
  );

  app.get<{ Params: { id: string } }>('/practice/:id', { preHandler: guard, schema: { params: idParams } }, async (request, reply) => {
    try {
      return await getSessionView(db, currentUser(request), request.params.id);
    } catch (error) {
      return sendError(error, reply);
    }
  });

  app.post<{ Params: { id: string }; Body: { questionIndex: number; answer: number } }>(
    '/practice/:id/answers',
    {
      preHandler: guard,
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['questionIndex', 'answer'],
          properties: {
            questionIndex: { type: 'integer', minimum: 0, maximum: MAX_QUESTIONS - 1 },
            // Whole numbers only, within what JavaScript can represent exactly.
            answer: { type: 'integer', minimum: -Number.MAX_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const { questionIndex, answer } = request.body;
        return await submitAnswer(db, currentUser(request), request.params.id, questionIndex, answer);
      } catch (error) {
        return sendError(error, reply);
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/practice/:id/results',
    { preHandler: guard, schema: { params: idParams } },
    async (request, reply) => {
      try {
        return await getResults(db, currentUser(request), request.params.id);
      } catch (error) {
        return sendError(error, reply);
      }
    },
  );
}
