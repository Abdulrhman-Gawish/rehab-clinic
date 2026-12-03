import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  bundleFixture,
  writeBundle,
  type BundleFixture,
} from '../../../test/utils/bundle-fixture.js';
import {
  bundledFiles,
  checkBundledFiles,
  loadBundledContent,
  seedDataPath,
} from './bundled-content.js';

describe('bundled website content', () => {
  let tmp: string;
  let fixture: BundleFixture;

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'bundle-'));
    fixture = bundleFixture();
    await writeBundle(tmp, fixture);
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  const media = (key: string) => join(tmp, 'media', key);

  it('loads the records as written, microseconds included', async () => {
    const bundle = await loadBundledContent(tmp);
    expect(bundle.blogPosts).toEqual(fixture.blogPosts);
    expect(bundle.previousWorks).toEqual(fixture.previousWorks);
    expect(bundle.clientReviews).toEqual(fixture.clientReviews);
    expect(bundle.clientReviews[1].updatedAt).toBe(
      '2024-11-06T10:30:00.123456Z',
    );
    expect(bundledFiles(bundle)).toHaveLength(8);
    expect(await checkBundledFiles(bundle, { hashes: true })).toEqual([]);
  });

  it('names missing files, other sizes, Git LFS pointers and changed contents', async () => {
    const [missing, resized, pointer, changed] = bundledFiles(
      await loadBundledContent(tmp),
    );
    await rm(media(missing.fileKey));
    await writeFile(media(resized.fileKey), 'short');
    await writeFile(
      media(pointer.fileKey),
      `version https://git-lfs.github.com/spec/v1\noid sha256:${pointer.sha256}\nsize ${pointer.sizeBytes}\n`,
    );
    const same = Buffer.alloc(changed.sizeBytes, 0x7a);
    await writeFile(media(changed.fileKey), same);

    const bundle = await loadBundledContent(tmp);
    expect(await checkBundledFiles(bundle)).toEqual([
      `media/${missing.fileKey} is missing`,
      `media/${resized.fileKey} has 5 bytes, ${resized.sizeBytes} expected`,
      `media/${pointer.fileKey} is a Git LFS pointer, not the file: run "git lfs pull"`,
    ]);
    expect(await checkBundledFiles(bundle, { hashes: true })).toContain(
      `media/${changed.fileKey} differs from its recorded SHA-256`,
    );
  });

  it('refuses records that break the format', async () => {
    const broken = bundleFixture();
    Object.assign(broken.blogPosts[0], { title: '', category: 'NOPE' });
    broken.blogPosts[1].cover.fileKey = 'patients/x.png';
    broken.blogPosts[1].createdAt = '2024-01-02 09:01:00';
    await writeBundle(tmp, broken);
    const error = await loadBundledContent(tmp).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/^blog-posts\.json: /);
    for (const field of ['title', 'category', 'fileKey', 'createdAt']) {
      expect((error as Error).message).toContain(field);
    }

    const work = bundleFixture();
    delete work.previousWorks[0].category;
    await writeBundle(tmp, work);
    await expect(loadBundledContent(tmp)).rejects.toThrow(
      /previous-works\.json: .*category/,
    );

    const review = bundleFixture();
    review.clientReviews[0].category = 'CHEST' as never;
    await writeBundle(tmp, review);
    await expect(loadBundledContent(tmp)).rejects.toThrow(
      /client-reviews\.json: .*category/,
    );
  });

  it('refuses an id or a file used twice', async () => {
    const twice = bundleFixture();
    twice.clientReviews[1].id = twice.blogPosts[0].id;
    await writeBundle(tmp, twice);
    await expect(loadBundledContent(tmp)).rejects.toThrow('used twice');

    const shared = bundleFixture();
    shared.clientReviews[1].attachments[0].fileKey =
      shared.clientReviews[0].attachments[1].fileKey;
    await writeBundle(tmp, shared);
    await expect(loadBundledContent(tmp)).rejects.toThrow('used twice');
  });

  it('is found under SEED_DATA_PATH, by default ./seed-data', () => {
    expect(seedDataPath({ SEED_DATA_PATH: tmp })).toBe(resolve(tmp));
    expect(seedDataPath({})).toBe(resolve('seed-data'));
  });
});
