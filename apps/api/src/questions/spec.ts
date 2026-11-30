import { z } from 'zod';

// A spec describes a KIND of exercise ("3-digit addition with a carry"), never a specific one.
// The generator turns a spec plus a seed into concrete questions. Specs are plain JSON,
// so they can come from a file, the database, or a content tool, and are validated on the way in.

const digits = z.number().int().min(1).max(6);

const range = z
  .object({
    min: z.number().int().min(1).max(1_000_000),
    max: z.number().int().min(1).max(1_000_000),
  })
  .refine((r) => r.min <= r.max, { message: 'min must not be greater than max' });

// Whether the exercise must / must not involve carrying (addition) or borrowing (subtraction).
const regrouping = z.enum(['any', 'required', 'none']);

export const additionSpec = z.object({
  kind: z.literal('addition'),
  digitsA: digits,
  digitsB: digits,
  carry: regrouping,
});

export const subtractionSpec = z
  .object({
    kind: z.literal('subtraction'),
    digitsA: digits,
    digitsB: digits,
    borrow: regrouping,
  })
  // The first number must be able to be larger, so the answer is never negative.
  .refine((s) => s.digitsA >= s.digitsB, { message: 'digitsA must be at least digitsB' });

export const multiplicationSpec = z.object({
  kind: z.literal('multiplication'),
  a: range,
  b: range,
});

// Exact division only: the dividend is built as divisor x quotient, so there is no remainder.
export const divisionSpec = z.object({
  kind: z.literal('division'),
  divisor: range,
  quotient: range,
});

export const exerciseSpec = z.discriminatedUnion('kind', [additionSpec, subtractionSpec, multiplicationSpec, divisionSpec]);

export type ExerciseSpec = z.infer<typeof exerciseSpec>;

// What the client receives and renders. Data, not formatting: the UI decides how to lay out
// the numbers (vertically, right-to-left page, and so on).
export interface Prompt {
  operator: '+' | '-' | '×' | '÷';
  operands: [number, number];
}

export interface Question {
  prompt: Prompt;
  /** Computed by the generator. Never sent to the client. */
  answer: number;
}
