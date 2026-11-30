import { sql } from 'drizzle-orm';
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  bigint,
  boolean,
  jsonb,
  timestamp,
  index,
  primaryKey,
  check,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

// Example (written for you): one row per family. Every other table hangs off this.
export const families = pgTable('families', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userRole = pgEnum('user_role', ['parent', 'child']);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    role: userRole('role').notNull(),
    displayName: text('display_name').notNull(),
    email: text('email').unique(),
    passwordHash: text('password_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('users_family_id_idx').on(table.familyId)],
);

// A login session. `id` is the SHA-256 hash of the random token kept in the browser cookie,
// so a leaked database dump does not contain usable session tokens.
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Who is using the device right now: a child profile the parent switched to.
    // NULL means the owner (`userId`) themself. If the child is deleted, it falls back to NULL.
    activeUserId: uuid('active_user_id').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)],
);

// A school subject. Math today; English or Grammar later are just more rows.
export const subjects = pgTable('subjects', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  nameHe: text('name_he').notNull(),
});

// A node in a subject's curriculum tree (for example Fractions > Comparing fractions).
export const topics = pgTable(
  'topics',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'cascade' }),
    grade: integer('grade').notNull(),
    // Self-reference: the parent topic in the tree. Null for top-level topics.
    parentId: uuid('parent_id').references((): AnyPgColumn => topics.id, { onDelete: 'set null' }),
    // Stable English key used by seed data and material mapping, never shown to kids.
    slug: text('slug').notNull().unique(),
    nameHe: text('name_he').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [index('topics_subject_id_idx').on(table.subjectId), index('topics_parent_id_idx').on(table.parentId)],
);

// "To learn topicId, first learn prerequisiteId." A many-to-many link from topics to topics.
export const topicPrerequisites = pgTable(
  'topic_prerequisites',
  {
    topicId: uuid('topic_id')
      .notNull()
      .references(() => topics.id, { onDelete: 'cascade' }),
    prerequisiteId: uuid('prerequisite_id')
      .notNull()
      .references(() => topics.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.topicId, table.prerequisiteId] }),
    check('no_self_prerequisite', sql`${table.topicId} <> ${table.prerequisiteId}`),
    // The composite key only speeds up lookups starting with topicId; this covers the reverse.
    index('topic_prereq_prerequisite_idx').on(table.prerequisiteId),
  ],
);

// A kind of exercise for a topic ("3-digit addition with a carry"). The spec is validated by the
// question engine before it is used. The seed replaces these wholesale, so they are safe to reload.
export const exerciseSpecs = pgTable(
  'exercise_specs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    topicId: uuid('topic_id')
      .notNull()
      .references(() => topics.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    spec: jsonb('spec').notNull(),
  },
  (table) => [index('exercise_specs_topic_id_idx').on(table.topicId)],
);

// One run of practice questions. The questions themselves are not stored: they are re-created
// from `spec` + `seed` (the generator is deterministic). The spec is a COPY, so editing a spec
// later cannot change what an old session asked.
export const practiceSessions = pgTable(
  'practice_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // The person practising. Their family decides who else may look at the results.
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Restrict: a topic with practice history cannot be deleted by a careless seed.
    topicId: uuid('topic_id')
      .notNull()
      .references(() => topics.id, { onDelete: 'restrict' }),
    spec: jsonb('spec').notNull(),
    seed: text('seed').notNull(),
    questionCount: integer('question_count').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('practice_sessions_user_id_idx').on(table.userId), index('practice_sessions_topic_id_idx').on(table.topicId)],
);

// One answer to one question. The composite primary key means a question can be answered only once.
export const practiceAnswers = pgTable(
  'practice_answers',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => practiceSessions.id, { onDelete: 'cascade' }),
    questionIndex: integer('question_index').notNull(),
    // bigint (read as a JS number): a 6-digit times 6-digit answer is too big for a 32-bit integer.
    givenAnswer: bigint('given_answer', { mode: 'number' }).notNull(),
    correct: boolean('correct').notNull(),
    answeredAt: timestamp('answered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.questionIndex] }),
    check('question_index_not_negative', sql`${table.questionIndex} >= 0`),
  ],
);
