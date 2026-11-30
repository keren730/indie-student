// Synthetic exercise specs for the public demo and the tests. They describe generic exercise TYPES
// (for example "3-digit addition with a carry"), not anything copied from a booklet.
// Specs derived from real study material belong in src/content/private/ (gitignored).

import type { ExerciseSpec } from '../../questions/spec.js';

export interface TopicSpecs {
  /** Slug of a topic in the curriculum. */
  topic: string;
  specs: { label: string; spec: ExerciseSpec }[];
}

export const grade4MathSpecs: TopicSpecs[] = [
  {
    topic: 'addition-subtraction',
    specs: [
      { label: 'Addition, 3 digits, no carry', spec: { kind: 'addition', digitsA: 3, digitsB: 3, carry: 'none' } },
      { label: 'Addition, 4 digits, with carry', spec: { kind: 'addition', digitsA: 4, digitsB: 4, carry: 'required' } },
      { label: 'Subtraction, 3 digits, no borrow', spec: { kind: 'subtraction', digitsA: 3, digitsB: 3, borrow: 'none' } },
      { label: 'Subtraction, 4 digits, with borrow', spec: { kind: 'subtraction', digitsA: 4, digitsB: 3, borrow: 'required' } },
    ],
  },
  {
    topic: 'multiplication-tables',
    specs: [{ label: 'Times tables 2 to 10', spec: { kind: 'multiplication', a: { min: 2, max: 10 }, b: { min: 2, max: 10 } } }],
  },
  {
    topic: 'multiplication',
    specs: [{ label: 'Two-digit times one-digit', spec: { kind: 'multiplication', a: { min: 10, max: 99 }, b: { min: 2, max: 9 } } }],
  },
  {
    topic: 'long-division',
    specs: [{ label: 'Exact division by 2 to 9', spec: { kind: 'division', divisor: { min: 2, max: 9 }, quotient: { min: 10, max: 99 } } }],
  },
];
