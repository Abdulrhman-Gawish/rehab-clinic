// Usage: npm run seed-data:check [-- --hashes]
// Checks the bundled website content (seed-data/, or SEED_DATA_PATH): the
// records, and that every media file is there with its size (and with
// --hashes its SHA-256). No database needed. The Docker build runs it, so an
// image never ships Git LFS pointers in place of the media.
import {
  bundledFiles,
  checkBundledFiles,
  loadBundledContent,
  seedDataPath,
} from './seeds/bundled-content.js';

const hashes = process.argv.slice(2).includes('--hashes');
const bundle = await loadBundledContent(seedDataPath());
const problems = await checkBundledFiles(bundle, { hashes });
if (problems.length > 0) {
  console.error(
    `Bundled website content in ${bundle.root} is incomplete:\n- ${problems.join('\n- ')}`,
  );
  process.exit(1);
}
console.log(
  `Bundled website content OK: ${bundle.blogPosts.length} blog posts, ` +
    `${bundle.previousWorks.length} previous works, ${bundle.clientReviews.length} client reviews, ` +
    `${bundledFiles(bundle).length} files${hashes ? ' (contents verified)' : ''}.`,
);
