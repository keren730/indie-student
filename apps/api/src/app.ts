import Fastify from 'fastify';
import type { Database } from './db/client.js';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { authRoutes } from './routes/auth.js';
import { familyRoutes } from './routes/family.js';
import { practiceRoutes } from './routes/practice.js';
import { topicRoutes } from './routes/topics.js';

export interface AppDependencies {
  db: Database;
  /** Per-route request limits on login, register and switch-to-parent. On by default; tests turn it off. */
  rateLimits?: boolean;
}

// Builds the Fastify instance without starting it, so tests can use it directly.
// The database is passed in, not imported, so a test can hand in a different one.
export function buildApp({ db, rateLimits = true }: AppDependencies) {
  const app = Fastify({ logger: false });

  app.get('/health', async () => {
    return { status: 'ok' };
  });

  app.register(cookie);
  // global: false means nothing is limited unless a route asks for it with `config.rateLimit`.
  // The counters live in this process's memory, so with several server instances each counts separately.
  if (rateLimits) app.register(rateLimit, { global: false });
  app.register(authRoutes, { db });
  app.register(familyRoutes, { db });
  app.register(practiceRoutes, { db });
  app.register(topicRoutes, { db });

  return app;
}
