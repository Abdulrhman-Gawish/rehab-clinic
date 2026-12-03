import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UserRole } from '../src/common/enums/user-role.enum.js';
import { seedBundledContent } from '../src/database/seeds/seed-bundled-content.js';
import {
  createLoggedInUser,
  bearer,
  type TestUser,
} from './utils/auth-helpers.js';
import {
  bundleFixture,
  FIXTURE_BYTES,
  writeBundle,
  type BundleFixture,
} from './utils/bundle-fixture.js';
import {
  createTestApp,
  resetDatabase,
  type TestApp,
} from './utils/test-app.js';

// The website content that ships with the project (seed-data/): the seed
// adds it once, keeps its ids, dates and files, never touches it again, and
// the API serves its media with the usual rules.

// Uploads go to a throw-away folder; the bundle is a small fixture.
vi.hoisted(() => {
  process.env.STORAGE_LOCAL_PATH = '.tmp/e2e-storage';
  process.env.SEED_DATA_PATH = '.tmp/e2e-bundle';
});
const BUNDLE = resolve('.tmp/e2e-bundle');

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('a runtime upload'),
]);

describe('Bundled website content (e2e)', () => {
  let ctx: TestApp;
  let server: App;
  let owner: TestUser;
  let receptionist: TestUser;
  let fixture: BundleFixture;

  const as = (user: TestUser) => ({ Authorization: bearer(user) });
  const api = (path: string) => `/api/v1${path}`;
  const seed = () => seedBundledContent(ctx.dataSource, BUNDLE);
  const q = <T = Record<string, unknown>>(sql: string, params?: unknown[]) =>
    ctx.dataSource.query(sql, params) as Promise<T[]>;
  const count = async (table: string) =>
    (await q<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0].n;

  // A file as raw bytes.
  const bytes = (req: request.Test) =>
    req.buffer(true).parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    });

  beforeAll(async () => {
    ctx = await createTestApp();
    server = ctx.app.getHttpServer();
  });

  beforeEach(async () => {
    await resetDatabase(ctx.dataSource);
    fixture = bundleFixture();
    await writeBundle(BUNDLE, fixture);
    owner = await createLoggedInUser(ctx.app, ctx.dataSource, UserRole.OWNER);
    receptionist = await createLoggedInUser(
      ctx.app,
      ctx.dataSource,
      UserRole.RECEPTIONIST,
    );
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('adds every item once, with its ids, dates, status and files, owned by the OWNER', async () => {
    expect(await seed()).toEqual({
      inserted: 5,
      adopted: 0,
      appliedEarlier: 0,
    });

    const [post] = fixture.blogPosts;
    expect(
      await q(
        `SELECT title, description, keywords, category, content, cover_image_key, cover_image_mime_type,
                author_id, deleted_at,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
           FROM blog_posts WHERE id = $1`,
        [post.id],
      ),
    ).toEqual([
      {
        title: post.title,
        description: post.description,
        keywords: post.keywords,
        category: post.category,
        content: post.content,
        cover_image_key: post.cover.fileKey,
        cover_image_mime_type: post.cover.mimeType,
        author_id: owner.id,
        deleted_at: null,
        created_at: post.createdAt,
      },
    ]);

    const entries = await q(
      `SELECT id, section, review_type, client_name, category, is_published, created_by_id,
              to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
         FROM client_reviews ORDER BY created_at`,
    );
    const [work] = fixture.previousWorks;
    const [video, picture] = fixture.clientReviews;
    expect(entries).toEqual([
      expect.objectContaining({
        id: work.id,
        section: 'PREVIOUS_WORK',
        category: 'NEUROLOGICAL',
        is_published: true,
      }),
      expect.objectContaining({
        id: video.id,
        section: 'CLIENT_REVIEW',
        category: null,
        is_published: true,
      }),
      {
        id: picture.id,
        section: 'CLIENT_REVIEW',
        review_type: 'IMAGE',
        client_name: picture.clientName,
        category: null,
        is_published: false,
        created_by_id: owner.id,
        updated_at: '2024-11-06T10:30:00.123456Z',
      },
    ]);

    // The attachments keep their ids, keys and order (microseconds apart).
    expect(
      await q(
        `SELECT id, file_key, file_name, mime_type, size_bytes, uploaded_by,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
           FROM client_review_attachments WHERE review_id = $1 ORDER BY created_at, id`,
        [video.id],
      ),
    ).toEqual(
      video.attachments.map((a) => ({
        id: a.id,
        file_key: a.fileKey,
        file_name: a.fileName,
        mime_type: a.mimeType,
        size_bytes: a.sizeBytes,
        uploaded_by: owner.id,
        created_at: a.createdAt,
      })),
    );

    // Audited as system actions, and recorded as applied.
    expect(
      await q(
        `SELECT action, count(*)::int AS n FROM audit_logs
          WHERE user_id IS NULL AND new_values->>'source' = 'bundled-content'
          GROUP BY action ORDER BY action`,
      ),
    ).toEqual([
      { action: 'BLOG_POST_CREATED', n: 2 },
      { action: 'CLIENT_REVIEW_CREATED', n: 2 },
      { action: 'PREVIOUS_WORK_CREATED', n: 1 },
    ]);
    expect(
      await q(
        `SELECT kind, outcome, (id = row_id) AS same FROM bundled_content ORDER BY kind, id`,
      ),
    ).toEqual([
      ...Array(2).fill({ kind: 'BLOG_POST', outcome: 'INSERTED', same: true }),
      ...Array(2).fill({
        kind: 'CLIENT_REVIEW',
        outcome: 'INSERTED',
        same: true,
      }),
      { kind: 'PREVIOUS_WORK', outcome: 'INSERTED', same: true },
    ]);

    // Again: nothing more.
    const audits = await count('audit_logs');
    expect(await seed()).toEqual({
      inserted: 0,
      adopted: 0,
      appliedEarlier: 5,
    });
    expect(await count('blog_posts')).toBe(2);
    expect(await count('client_reviews')).toBe(3);
    expect(await count('client_review_attachments')).toBe(6);
    expect(await count('bundled_content')).toBe(5);
    expect(await count('audit_logs')).toBe(audits);
  });

  it('serves the bundled media with the usual public and private rules', async () => {
    await seed();
    const [post] = fixture.blogPosts;
    const [work] = fixture.previousWorks;
    const [video, picture] = fixture.clientReviews;
    const [videoFile, poster, pdf] = video.attachments;

    // Website: the blog cover, the work's video in parts, the review's poster.
    const cover = await bytes(
      request(server).get(api(`/public/blog-posts/${post.id}/cover`)),
    ).expect(200);
    expect(cover.headers['content-type']).toBe('image/png');
    expect(cover.body).toEqual(FIXTURE_BYTES.png);
    const part = await bytes(
      request(server)
        .get(
          api(
            `/public/previous-works/${work.id}/files/${work.attachments[0].id}`,
          ),
        )
        .set('Range', 'bytes=0-15'),
    ).expect(206);
    expect(part.body).toEqual(FIXTURE_BYTES.mp4.subarray(0, 16));
    expect(
      (
        await bytes(
          request(server).get(
            api(`/public/client-reviews/${video.id}/files/${poster.id}`),
          ),
        ).expect(200)
      ).body,
    ).toEqual(FIXTURE_BYTES.jpg);

    // The website lists the published review only, without its PDF.
    const list = await request(server)
      .get(api('/public/client-reviews'))
      .expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({
        id: video.id,
        video: { id: videoFile.id, mimeType: 'video/mp4' },
        images: [{ id: poster.id, mimeType: 'image/jpeg' }],
      }),
    ]);
    await request(server)
      .get(api(`/public/client-reviews/${video.id}/files/${pdf.id}`))
      .expect(404);
    await request(server)
      .get(api(`/public/client-reviews/${picture.id}`))
      .expect(404);
    await request(server)
      .get(
        api(
          `/public/client-reviews/${picture.id}/files/${picture.attachments[0].id}`,
        ),
      )
      .expect(404);

    // The PDF: the OWNER only.
    const path = api(`/client-reviews/${video.id}/attachments/${pdf.id}`);
    expect(
      (await bytes(request(server).get(path).set(as(owner))).expect(200)).body,
    ).toEqual(FIXTURE_BYTES.pdf);
    await request(server).get(path).set(as(receptionist)).expect(403);
    await request(server).get(path).expect(401);
  });

  it("keeps the OWNER's edits, deletions and uploads on every later seed", async () => {
    await seed();
    const [post, hardDeleted] = fixture.blogPosts;
    const [work] = fixture.previousWorks;
    const [video] = fixture.clientReviews;

    // Edit a post and replace its cover (a runtime upload).
    await request(server)
      .patch(api(`/blog-posts/${post.id}`))
      .set(as(owner))
      .field('title', 'عنوان عدله المالك')
      .attach('image', PNG, 'new-cover.png')
      .expect(200);
    // Unpublish the work and take its poster off; delete the review.
    await request(server)
      .patch(api(`/previous-works/${work.id}`))
      .set(as(owner))
      .send({
        isPublished: false,
        removeAttachmentIds: [work.attachments[1].id],
      })
      .expect(200);
    await request(server)
      .delete(api(`/client-reviews/${video.id}`))
      .set(as(owner))
      .expect(204);
    // A row removed by hand (the app itself never removes rows).
    await q('DELETE FROM blog_posts WHERE id = $1', [hardDeleted.id]);
    // New content of the OWNER's own.
    const fresh = await request(server)
      .post(api('/blog-posts'))
      .set(as(owner))
      .field('title', 'مقال جديد')
      .field('description', 'مقال كتبه المالك بعد التشغيل.')
      .field('category', 'OTHER')
      .field('content', '<p>جديد</p>')
      .field('keywords', ['أ', 'ب', 'ج', 'د', 'ه'])
      .attach('image', PNG, 'fresh.png')
      .expect(201);

    const before = await q(`SELECT * FROM blog_posts ORDER BY id`);
    expect(await seed()).toEqual({
      inserted: 0,
      adopted: 0,
      appliedEarlier: 5,
    });
    expect(await q(`SELECT * FROM blog_posts ORDER BY id`)).toEqual(before);

    expect(
      await q('SELECT title FROM blog_posts WHERE id = $1', [post.id]),
    ).toEqual([{ title: 'عنوان عدله المالك' }]);
    expect(await count('blog_posts')).toBe(2); // the edited one and the new one
    expect(
      await q(
        'SELECT is_published, deleted_at IS NOT NULL AS deleted FROM client_reviews WHERE id = ANY($1) ORDER BY section',
        [[work.id, video.id]],
      ),
    ).toEqual([
      { is_published: true, deleted: true }, // CLIENT_REVIEW: still deleted
      { is_published: false, deleted: false }, // PREVIOUS_WORK: still unpublished
    ]);
    expect(
      await q(
        'SELECT deleted_at IS NOT NULL AS removed FROM client_review_attachments WHERE id = $1',
        [work.attachments[1].id],
      ),
    ).toEqual([{ removed: true }]);

    // The new cover is the runtime one; the bundled file is untouched.
    const cover = await bytes(
      request(server).get(api(`/public/blog-posts/${post.id}/cover`)),
    ).expect(200);
    expect(cover.body).toEqual(PNG);
    expect(await readFile(join(BUNDLE, 'media', post.cover.fileKey))).toEqual(
      FIXTURE_BYTES.png,
    );
    const freshCover = await bytes(
      request(server).get(api(`/public/blog-posts/${fresh.body.id}/cover`)),
    ).expect(200);
    expect(freshCover.body).toEqual(PNG);
  });

  it('adopts what is already there (same id, or same title) instead of adding it twice', async () => {
    // The same ids: a database that got the content before the ledger existed.
    await seed();
    await q('DELETE FROM bundled_content');
    expect(await seed()).toEqual({
      inserted: 0,
      adopted: 5,
      appliedEarlier: 0,
    });
    expect(
      await q(
        `SELECT DISTINCT outcome, (id = row_id) AS same FROM bundled_content`,
      ),
    ).toEqual([{ outcome: 'ADOPTED', same: true }]);
    expect(await count('blog_posts')).toBe(2);
    expect(await count('client_reviews')).toBe(3);

    // The same titles with other ids (the legacy import): a post, and a review
    // the OWNER deleted since.
    await resetDatabase(ctx.dataSource);
    owner = await createLoggedInUser(ctx.app, ctx.dataSource, UserRole.OWNER);
    const [post] = fixture.blogPosts;
    const [video] = fixture.clientReviews;
    const existing = await request(server)
      .post(api('/blog-posts'))
      .set(as(owner))
      .field('title', post.title)
      .field('description', 'imported earlier')
      .field('category', 'OTHER')
      .field('content', '<p>x</p>')
      .field('keywords', ['a', 'b', 'c', 'd', 'e'])
      .attach('image', PNG, 'x.png')
      .expect(201);
    const deleted = await request(server)
      .post(api('/client-reviews'))
      .set(as(owner))
      .field('reviewType', 'TEXT')
      .field('clientName', video.clientName)
      .field('content', 'imported earlier')
      .expect(201);
    await request(server)
      .delete(api(`/client-reviews/${deleted.body.id}`))
      .set(as(owner))
      .expect(204);

    expect(await seed()).toEqual({
      inserted: 3,
      adopted: 2,
      appliedEarlier: 0,
    });
    expect(
      await q(
        `SELECT id, row_id FROM bundled_content WHERE outcome = 'ADOPTED' ORDER BY kind`,
      ),
    ).toEqual([
      { id: post.id, row_id: existing.body.id },
      { id: video.id, row_id: deleted.body.id },
    ]);
    expect(
      await q('SELECT count(*)::int AS n FROM blog_posts WHERE title = $1', [
        post.title,
      ]),
    ).toEqual([{ n: 1 }]);
    expect(
      await q(
        'SELECT count(*)::int AS n, bool_and(deleted_at IS NOT NULL) AS deleted FROM client_reviews WHERE client_name = $1',
        [video.clientName],
      ),
    ).toEqual([{ n: 1, deleted: true }]);
  });

  it('writes nothing when the bundle is incomplete, a file was changed, or no OWNER is active', async () => {
    const nothing = async () => {
      for (const table of [
        'blog_posts',
        'client_reviews',
        'client_review_attachments',
        'bundled_content',
      ]) {
        expect(await count(table)).toBe(0);
      }
    };
    const [work] = fixture.previousWorks; // seeded after the two posts
    const videoKey = work.attachments[0].fileKey;
    const videoPath = join(BUNDLE, 'media', videoKey);

    // A clone without Git LFS.
    await writeFile(
      videoPath,
      'version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 1040\n',
    );
    await expect(seed()).rejects.toThrow(
      `media/${videoKey} is a Git LFS pointer`,
    );
    await nothing();

    // Same size, other content: found before any row points to it; the
    // posts added before it in the same run are rolled back too.
    await writeFile(videoPath, Buffer.alloc(FIXTURE_BYTES.mp4.length, 0x7a));
    await expect(seed()).rejects.toThrow(
      `media/${videoKey} differs from its recorded SHA-256`,
    );
    await nothing();

    await writeFile(videoPath, FIXTURE_BYTES.mp4);
    await q(`UPDATE users SET is_active = false WHERE role = 'OWNER'`);
    await expect(seed()).rejects.toThrow('no active OWNER');
    await nothing();

    await q(`UPDATE users SET is_active = true WHERE role = 'OWNER'`);
    expect(await seed()).toEqual({
      inserted: 5,
      adopted: 0,
      appliedEarlier: 0,
    });
  });
});
