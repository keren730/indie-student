import { db, pool } from './client.js';
import { seedCurriculum, seedExerciseSpecs } from './seed.js';
import { grade4MathSpecs } from '../content/synthetic/grade4-math-specs.js';
import { grade4Math } from '../curriculum/grade4-math.js';

try {
  await seedCurriculum(db, grade4Math);
  await seedExerciseSpecs(db, grade4MathSpecs);
  console.log(`Seeded "${grade4Math.subject.slug}": ${grade4Math.topics.length} topics`);
} finally {
  await pool.end();
}
