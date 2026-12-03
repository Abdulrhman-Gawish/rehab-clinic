// Usage: npm run seed  (reads SEED_* variables from the environment / .env)
// The first OWNER (fresh database only), then the bundled website content
// this database never had (seed-data/README.md).
import dataSource from '../data-source.js';
import { seedBundledContent } from './seed-bundled-content.js';
import { seedOwner } from './seed-owner.js';

await dataSource.initialize();
try {
  await seedOwner(dataSource);
  try {
    await seedBundledContent(dataSource);
  } catch (error) {
    // Website content never keeps the clinic app from starting. Nothing was
    // written; the seed tries again on the next start.
    console.error(
      `Bundled website content NOT seeded: ${(error as Error).message}`,
    );
  }
} finally {
  await dataSource.destroy();
}
