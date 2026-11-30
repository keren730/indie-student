import { describe, it, expect } from 'vitest';
import { generateQuestions, ImpossibleSpecError } from '../src/questions/generate.js';
import { exerciseSpec, type ExerciseSpec } from '../src/questions/spec.js';

const digitSum = (n: number) => [...String(n)].reduce((sum, d) => sum + Number(d), 0);

// Independent ways to detect carrying and borrowing, so the tests do not just repeat the generator's logic.
// Adding: each carry loses 9 from the digit sum. Subtracting: each borrow adds 9 to it.
const carried = (a: number, b: number) => digitSum(a + b) !== digitSum(a) + digitSum(b);
const borrowed = (a: number, b: number) => digitSum(a - b) !== digitSum(a) - digitSum(b);

const digitsOf = (n: number) => String(n).length;

describe('question generator', () => {
  describe('determinism', () => {
    const spec: ExerciseSpec = { kind: 'addition', digitsA: 3, digitsB: 3, carry: 'any' };

    it('gives identical questions for the same seed', () => {
      expect(generateQuestions(spec, 'seed-1', 10)).toEqual(generateQuestions(spec, 'seed-1', 10));
    });

    it('gives different questions for different seeds', () => {
      expect(generateQuestions(spec, 'seed-1', 10)).not.toEqual(generateQuestions(spec, 'seed-2', 10));
    });

    it('makes every question in a set different', () => {
      const keys = generateQuestions(spec, 'seed-1', 30).map((q) => q.prompt.operands.join());
      expect(new Set(keys).size).toBe(30);
    });
  });

  describe('addition', () => {
    it.each([
      ['required', true],
      ['none', false],
    ] as const)('carry "%s" is respected', (carry, expected) => {
      const qs = generateQuestions({ kind: 'addition', digitsA: 3, digitsB: 3, carry }, 's', 40);
      for (const q of qs) expect(carried(...q.prompt.operands)).toBe(expected);
    });

    it('uses numbers with the requested digit counts and the right answer', () => {
      const qs = generateQuestions({ kind: 'addition', digitsA: 3, digitsB: 2, carry: 'any' }, 's', 40);
      for (const q of qs) {
        const [a, b] = q.prompt.operands;
        expect(digitsOf(a)).toBe(3);
        expect(digitsOf(b)).toBe(2);
        expect(q.prompt.operator).toBe('+');
        expect(q.answer).toBe(a + b);
      }
    });
  });

  describe('subtraction', () => {
    it.each([
      ['required', true],
      ['none', false],
    ] as const)('borrow "%s" is respected, and answers are never negative', (borrow, expected) => {
      const qs = generateQuestions({ kind: 'subtraction', digitsA: 4, digitsB: 3, borrow }, 's', 40);
      for (const q of qs) {
        const [a, b] = q.prompt.operands;
        expect(borrowed(a, b)).toBe(expected);
        expect(q.answer).toBe(a - b);
        expect(q.answer).toBeGreaterThanOrEqual(0);
      }
    });
  });

  describe('multiplication', () => {
    it('stays inside the ranges and gets the right answer', () => {
      const spec: ExerciseSpec = { kind: 'multiplication', a: { min: 2, max: 10 }, b: { min: 2, max: 10 } };
      for (const q of generateQuestions(spec, 's', 30)) {
        const [a, b] = q.prompt.operands;
        expect(a).toBeGreaterThanOrEqual(2);
        expect(a).toBeLessThanOrEqual(10);
        expect(b).toBeGreaterThanOrEqual(2);
        expect(b).toBeLessThanOrEqual(10);
        expect(q.prompt.operator).toBe('×');
        expect(q.answer).toBe(a * b);
      }
    });
  });

  describe('division', () => {
    it('always divides exactly', () => {
      const spec: ExerciseSpec = { kind: 'division', divisor: { min: 2, max: 9 }, quotient: { min: 2, max: 12 } };
      for (const q of generateQuestions(spec, 's', 30)) {
        const [dividend, divisor] = q.prompt.operands;
        expect(dividend % divisor).toBe(0);
        expect(q.answer).toBe(dividend / divisor);
        expect(q.prompt.operator).toBe('÷');
      }
    });
  });

  describe('bad input', () => {
    it('fails with a clear error when the spec cannot produce enough different questions', () => {
      // Only 36 one-digit sums have no carry, so 100 different ones are impossible.
      const spec = { kind: 'addition', digitsA: 1, digitsB: 1, carry: 'none' };
      expect(() => generateQuestions(spec, 's', 100)).toThrow(ImpossibleSpecError);
    });

    it.each([
      ['unknown kind', { kind: 'magic' }],
      ['zero digits', { kind: 'addition', digitsA: 0, digitsB: 2, carry: 'any' }],
      ['bad carry value', { kind: 'addition', digitsA: 2, digitsB: 2, carry: 'sometimes' }],
      ['subtraction that could go negative', { kind: 'subtraction', digitsA: 2, digitsB: 3, borrow: 'any' }],
      ['min above max', { kind: 'multiplication', a: { min: 9, max: 2 }, b: { min: 1, max: 5 } }],
      ['missing fields', { kind: 'division' }],
    ])('rejects an invalid spec: %s', (_name, spec) => {
      expect(exerciseSpec.safeParse(spec).success).toBe(false);
      expect(() => generateQuestions(spec, 's', 5)).toThrow();
    });
  });
});
