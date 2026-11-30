import { createRng, type Rng } from './rng.js';
import { exerciseSpec, type ExerciseSpec, type Question } from './spec.js';

export class ImpossibleSpecError extends Error {}

type Regrouping = 'any' | 'required' | 'none';

// The smallest and largest number with this many digits (1 digit starts at 1, so 0 never appears).
const lowest = (d: number) => (d === 1 ? 1 : 10 ** (d - 1));
const highest = (d: number) => 10 ** d - 1;

// Does adding a and b involve a carry? Without an earlier carry, a column carries
// exactly when its two digits add up to 10 or more, so the first such column is enough.
function hasCarry(a: number, b: number): boolean {
  while (a > 0 || b > 0) {
    if ((a % 10) + (b % 10) >= 10) return true;
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
  }
  return false;
}

// Does a - b involve borrowing? Same idea: some column where a's digit is smaller than b's.
function hasBorrow(a: number, b: number): boolean {
  while (b > 0) {
    if (a % 10 < b % 10) return true;
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
  }
  return false;
}

function allows(rule: Regrouping, happened: boolean): boolean {
  return rule === 'any' || (rule === 'required') === happened;
}

// Tries once to make a question. Returns null when the numbers it drew break a rule,
// and the caller simply draws again ("rejection sampling").
function tryMake(spec: ExerciseSpec, rng: Rng): Question | null {
  switch (spec.kind) {
    case 'addition': {
      const a = rng.int(lowest(spec.digitsA), highest(spec.digitsA));
      const b = rng.int(lowest(spec.digitsB), highest(spec.digitsB));
      if (!allows(spec.carry, hasCarry(a, b))) return null;
      return { prompt: { operator: '+', operands: [a, b] }, answer: a + b };
    }
    case 'subtraction': {
      const a = rng.int(lowest(spec.digitsA), highest(spec.digitsA));
      const b = rng.int(lowest(spec.digitsB), highest(spec.digitsB));
      if (b > a || !allows(spec.borrow, hasBorrow(a, b))) return null;
      return { prompt: { operator: '-', operands: [a, b] }, answer: a - b };
    }
    case 'multiplication': {
      const a = rng.int(spec.a.min, spec.a.max);
      const b = rng.int(spec.b.min, spec.b.max);
      return { prompt: { operator: '×', operands: [a, b] }, answer: a * b };
    }
    case 'division': {
      const divisor = rng.int(spec.divisor.min, spec.divisor.max);
      const quotient = rng.int(spec.quotient.min, spec.quotient.max);
      return { prompt: { operator: '÷', operands: [divisor * quotient, divisor] }, answer: quotient };
    }
  }
}

// Same spec + same seed + same count always gives the same questions, in the same order.
// All questions in one set are different from each other.
export function generateQuestions(rawSpec: unknown, seed: string, count: number): Question[] {
  const spec = exerciseSpec.parse(rawSpec); // throws on an invalid spec
  const rng = createRng(seed);
  const questions: Question[] = [];
  const seen = new Set<string>();

  // A spec can be too strict to ever fill the set (for example, 100 one-digit sums with no carry
  // when only 36 exist). The attempt cap turns that into a clear error instead of an endless loop.
  const maxAttempts = count * 200 + 1000;
  for (let attempts = 0; questions.length < count; attempts++) {
    if (attempts >= maxAttempts) {
      throw new ImpossibleSpecError(`Could not make ${count} different questions from this spec`);
    }
    const question = tryMake(spec, rng);
    if (!question) continue;
    const key = `${question.prompt.operands.join(question.prompt.operator)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    questions.push(question);
  }
  return questions;
}
