import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UserRole } from '../src/common/enums/user-role.enum.js';
import { FileStorage } from '../src/common/storage/file-storage.service.js';
import { AuditLog } from '../src/modules/audit/entities/audit-log.entity.js';
import { ClientReviewAttachment } from '../src/modules/client-reviews/entities/client-review-attachment.entity.js';
import {
  createLoggedInUser,
  bearer,
  type TestUser,
} from './utils/auth-helpers.js';
import {
  createTestApp,
  resetDatabase,
  type TestApp,
} from './utils/test-app.js';

// Previous works (same table as client reviews, another section) and what
// the website reads of both: published entries, their pictures and video.

// Uploaded files go to a throw-away folder (git-ignored).
vi.hoisted(() => {
  process.env.STORAGE_LOCAL_PATH = '.tmp/e2e-storage';
});

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake png poster'),
]);
const PDF = Buffer.from('%PDF-1.4\na private letter', 'ascii');
// An ISO media "ftyp" box, then 1000 bytes the range tests can count.
const MP4 = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypisom', 'latin1'),
  Buffer.from([0, 0, 2, 0]),
  Buffer.from('isomiso2', 'latin1'),
  Buffer.alloc(1000, 0x61),
]);

const WORK = {
  reviewType: 'VIDEO',
  clientName: 'إعادة تأهيل حالات الرباط الصليبي',
  category: 'SPORTS_INJURIES',
  content: 'برنامج تأهيل بعد إصابة الرباط الصليبي.',
  keywords: ['الرباط الصليبي', 'تأهيل'],
};
const REVIEW = {
  reviewType: 'TEXT',
  clientName: 'السيدة وائلة من العراق',
  content: 'شكرا لفريق المركز.',
};

type Fields = Record<string, string | string[] | boolean>;
type Upload = [Buffer, string];
type Entry = { id: string; attachments: { id: string; mimeType: string }[] };

describe('Previous works and the public reviews (e2e)', () => {
  let ctx: TestApp;
  let server: App;
  let owner: TestUser;
  let receptionist: TestUser;

  const as = (user: TestUser) => ({ Authorization: bearer(user) });
  const api = (path: string) => `/api/v1${path}`;

  beforeAll(async () => {
    ctx = await createTestApp();
    server = ctx.app.getHttpServer();
  });

  beforeEach(async () => {
    await resetDatabase(ctx.dataSource);
    owner = await createLoggedInUser(ctx.app, ctx.dataSource, UserRole.OWNER);
    receptionist = await createLoggedInUser(
      ctx.app,
      ctx.dataSource,
      UserRole.RECEPTIONIST,
    );
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  // ---------- helpers ----------

  const multipart = (
    req: request.Test,
    fields: Fields,
    files: Upload[],
  ): request.Test => {
    for (const [key, value] of Object.entries(fields)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        req.field(key, String(item));
      }
    }
    for (const [buffer, name] of files) req.attach('attachments', buffer, name);
    return req;
  };

  const createIn = (
    path: '/previous-works' | '/client-reviews',
    fields: Fields,
    files: Upload[] = [],
    user = owner,
  ) => multipart(request(server).post(api(path)).set(as(user)), fields, files);

  const work = async (
    fields: Fields = {},
    files: Upload[] = [[MP4, 'v.mp4']],
  ) =>
    (
      await createIn('/previous-works', { ...WORK, ...fields }, files).expect(
        201,
      )
    ).body as Entry;

  const review = async (fields: Fields = {}, files: Upload[] = []) =>
    (
      await createIn('/client-reviews', { ...REVIEW, ...fields }, files).expect(
        201,
      )
    ).body as Entry;

  // A public file, read as raw bytes.
  const publicFile = (path: string, range?: string) => {
    const req = request(server).get(api(path));
    if (range) req.set('Range', range);
    return req.buffer(true).parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    });
  };

  const fileOf = (entry: Entry, mime: string) =>
    entry.attachments.find((a) => a.mimeType.startsWith(mime))!;

  // ---------- previous works (OWNER) ----------

  it('works: the OWNER adds a work with its category; it is audited as a previous work', async () => {
    const res = await createIn('/previous-works', WORK, [
      [MP4, 'تأهيل.mp4'],
      [PNG, 'poster.png'],
    ]).expect(201);
    expect(res.body).toMatchObject({
      reviewType: 'VIDEO',
      clientName: WORK.clientName,
      category: 'SPORTS_INJURIES',
      isPublished: false,
      attachments: [{ mimeType: 'video/mp4' }, { mimeType: 'image/png' }],
    });
    // A work's files go to the works/ folder, never the reviews' one.
    const rows = await ctx.dataSource
      .getRepository(ClientReviewAttachment)
      .findBy({ reviewId: res.body.id });
    const keys = rows.map((row) => row.fileKey.replace(/[0-9a-f-]{36}/, 'ID'));
    expect(keys.sort()).toEqual(['works/ID.mp4', 'works/ID.png']);

    const audit = await ctx.dataSource.getRepository(AuditLog).find({
      where: { entityId: res.body.id },
    });
    expect(audit).toEqual([
      expect.objectContaining({
        action: 'PREVIOUS_WORK_CREATED',
        entityType: 'PREVIOUS_WORK',
        newValues: expect.objectContaining({ category: 'SPORTS_INJURIES' }),
      }),
    ]);
  });

  it('works: the category is required and checked; a review takes none', async () => {
    const { category: _omit, ...noCategory } = WORK;
    const missing = await createIn('/previous-works', noCategory, [
      [MP4, 'v.mp4'],
    ]).expect(400);
    expect(JSON.stringify(missing.body)).toContain('category');
    await createIn('/previous-works', { ...WORK, category: 'NOPE' }, [
      [MP4, 'v.mp4'],
    ]).expect(400);
    // A client review has no category field at all.
    await createIn('/client-reviews', {
      ...REVIEW,
      category: 'CARDIAC',
    }).expect(400);

    // The database agrees: a work needs a category, a review has none.
    const w = await work();
    const r = await review();
    await expect(
      ctx.dataSource.query(
        `UPDATE client_reviews SET category = NULL WHERE id = $1`,
        [w.id],
      ),
    ).rejects.toThrow(/chk_client_reviews_category/);
    await expect(
      ctx.dataSource.query(
        `UPDATE client_reviews SET category = 'CARDIAC' WHERE id = $1`,
        [r.id],
      ),
    ).rejects.toThrow(/chk_client_reviews_category/);
  });

  it('works: list (category filter), edit the category, delete; the sections never mix', async () => {
    const sports = await work();
    const spine = await work({
      clientName: 'تأهيل آلام أسفل الظهر',
      category: 'ORTHOPEDIC_SPINE',
    });
    const r = await review();

    const all = await request(server)
      .get(api('/previous-works'))
      .set(as(owner))
      .expect(200);
    expect(all.body.items.map((i: { id: string }) => i.id)).toEqual([
      spine.id,
      sports.id,
    ]);
    const filtered = await request(server)
      .get(api('/previous-works?category=ORTHOPEDIC_SPINE'))
      .set(as(owner))
      .expect(200);
    expect(filtered.body.items.map((i: { id: string }) => i.id)).toEqual([
      spine.id,
    ]);
    const reviews = await request(server)
      .get(api('/client-reviews'))
      .set(as(owner))
      .expect(200);
    expect(reviews.body.items.map((i: { id: string }) => i.id)).toEqual([r.id]);
    expect(reviews.body.items[0]).not.toHaveProperty('category');

    // An entry is only reachable through its own section.
    await request(server)
      .get(api(`/client-reviews/${sports.id}`))
      .set(as(owner))
      .expect(404);
    await request(server)
      .get(api(`/previous-works/${r.id}`))
      .set(as(owner))
      .expect(404);
    await request(server)
      .get(
        api(
          `/client-reviews/${sports.id}/attachments/${sports.attachments[0].id}`,
        ),
      )
      .set(as(owner))
      .expect(404);
    await multipart(
      request(server)
        .patch(api(`/client-reviews/${sports.id}`))
        .set(as(owner)),
      { clientName: 'Moved' },
      [],
    ).expect(404);
    await request(server)
      .delete(api(`/previous-works/${r.id}`))
      .set(as(owner))
      .expect(404);

    const edited = await request(server)
      .patch(api(`/previous-works/${sports.id}`))
      .set(as(owner))
      .send({ category: 'NEUROLOGICAL', isPublished: true })
      .expect(200);
    expect(edited.body).toMatchObject({
      category: 'NEUROLOGICAL',
      isPublished: true,
    });

    await request(server)
      .delete(api(`/previous-works/${sports.id}`))
      .set(as(owner))
      .expect(204);
    await request(server)
      .get(api(`/previous-works/${sports.id}`))
      .set(as(owner))
      .expect(404);
    const audit = await ctx.dataSource.getRepository(AuditLog).find({
      where: { entityId: sports.id },
      order: { createdAt: 'ASC' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'PREVIOUS_WORK_CREATED',
      'PREVIOUS_WORK_UPDATED',
      'PREVIOUS_WORK_DELETED',
    ]);
    expect(audit[1]).toMatchObject({
      oldValues: { category: 'SPORTS_INJURIES', isPublished: false },
      newValues: { category: 'NEUROLOGICAL', isPublished: true },
    });
  });

  it('works: the OWNER only (403 for staff, 401 without login)', async () => {
    const w = await work();
    const path = `/previous-works/${w.id}`;
    await request(server)
      .get(api('/previous-works'))
      .set(as(receptionist))
      .expect(403);
    await request(server).get(api(path)).set(as(receptionist)).expect(403);
    await createIn('/previous-works', WORK, [], receptionist).expect(403);
    await request(server).delete(api(path)).set(as(receptionist)).expect(403);
    await request(server).get(api('/previous-works')).expect(401);
    await request(server).delete(api(path)).expect(401);
  });

  // ---------- website ----------

  it('website: only published entries of the section, newest first, without login', async () => {
    const hidden = await work({ clientName: 'Hidden work' });
    const shown = await work({ isPublished: true });
    const other = await work({
      isPublished: true,
      category: 'ORTHOPEDIC_SPINE',
      clientName: 'Back pain',
    });
    const r = await review({ isPublished: true });
    await review({ clientName: 'Not published' });

    const works = await request(server)
      .get(api('/public/previous-works'))
      .expect(200);
    expect(works.body.items.map((i: { id: string }) => i.id)).toEqual([
      other.id,
      shown.id,
    ]);
    expect(works.body.items[1]).toEqual({
      id: shown.id,
      reviewType: 'VIDEO',
      clientName: WORK.clientName,
      category: 'SPORTS_INJURIES',
      content: WORK.content,
      keywords: WORK.keywords,
      video: { id: shown.attachments[0].id, mimeType: 'video/mp4' },
      images: [],
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    const spine = await request(server)
      .get(api('/public/previous-works?category=ORTHOPEDIC_SPINE'))
      .expect(200);
    expect(spine.body.items.map((i: { id: string }) => i.id)).toEqual([
      other.id,
    ]);

    const reviews = await request(server)
      .get(api('/public/client-reviews'))
      .expect(200);
    expect(reviews.body.items.map((i: { id: string }) => i.id)).toEqual([r.id]);
    await request(server)
      .get(api('/public/client-reviews?category=CARDIAC'))
      .expect(400);

    await request(server)
      .get(api(`/public/previous-works/${shown.id}`))
      .expect(200);
    for (const missing of [
      `/public/previous-works/${hidden.id}`,
      `/public/previous-works/${r.id}`,
      `/public/client-reviews/${shown.id}`,
    ]) {
      await request(server).get(api(missing)).expect(404);
    }
  });

  it('website: pictures and the video are public, PDFs never; unpublishing or deleting hides them', async () => {
    const r = await review({ reviewType: 'IMAGE', isPublished: true }, [
      [PNG, 'photo.png'],
      [PDF, 'letter.pdf'],
    ]);
    const png = fileOf(r, 'image/');
    const pdf = fileOf(r, 'application/');
    const detail = await request(server)
      .get(api(`/public/client-reviews/${r.id}`))
      .expect(200);
    expect(detail.body).toMatchObject({
      video: null,
      images: [{ id: png.id, mimeType: 'image/png' }],
    });

    const base = `/public/client-reviews/${r.id}/files`;
    const res = await publicFile(`${base}/${png.id}`).expect(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.body).toEqual(PNG);
    await publicFile(`${base}/${pdf.id}`).expect(404);
    // Not through the other section either.
    await publicFile(`/public/previous-works/${r.id}/files/${png.id}`).expect(
      404,
    );

    await request(server)
      .patch(api(`/client-reviews/${r.id}`))
      .set(as(owner))
      .send({ isPublished: false })
      .expect(200);
    await publicFile(`${base}/${png.id}`).expect(404);
    await request(server)
      .get(api(`/public/client-reviews/${r.id}`))
      .expect(404);

    const w = await work({ isPublished: true }, [
      [MP4, 'v.mp4'],
      [PNG, 'poster.png'],
    ]);
    const files = (
      await ctx.dataSource
        .getRepository(ClientReviewAttachment)
        .findBy({ reviewId: w.id })
    ).map((row) => row.fileKey);
    const storage = ctx.app.get(FileStorage, { strict: false });
    const listed = async () => (await storage.list('works/')).map((f) => f.key);
    expect(await listed()).toEqual(expect.arrayContaining(files));
    // Taking the poster off deletes its file at once.
    const poster = fileOf(w, 'image/');
    await request(server)
      .patch(api(`/previous-works/${w.id}`))
      .set(as(owner))
      .send({ removeAttachmentIds: [poster.id] })
      .expect(200);
    const posterKey = (
      await ctx.dataSource
        .getRepository(ClientReviewAttachment)
        .findOneByOrFail({ id: poster.id })
    ).fileKey;
    expect(await listed()).not.toContain(posterKey);
    expect(await listed()).toEqual(
      expect.arrayContaining(files.filter((key) => key !== posterKey)),
    );
    await request(server)
      .delete(api(`/previous-works/${w.id}`))
      .set(as(owner))
      .expect(204);
    await publicFile(
      `/public/previous-works/${w.id}/files/${w.attachments[0].id}`,
    ).expect(404);
    // Deleting the work deleted its video (and the poster) from disk.
    expect(files).toHaveLength(2);
    for (const key of files) {
      await expect(storage.get(key)).rejects.toThrow('File not found');
    }
  });

  it('website: a video is served in parts (206), whole without a Range (200), 416 past the end', async () => {
    const w = await work({ isPublished: true });
    const path = `/public/previous-works/${w.id}/files/${fileOf(w, 'video/').id}`;
    const size = MP4.length;

    const whole = await publicFile(path).expect(200);
    expect(whole.headers['content-length']).toBe(String(size));
    expect(whole.headers['cache-control']).toBe('public, max-age=3600');
    expect(whole.body).toEqual(MP4);

    const head = await publicFile(path, 'bytes=0-15').expect(206);
    expect(head.headers['content-range']).toBe(`bytes 0-15/${size}`);
    expect(head.headers['content-length']).toBe('16');
    expect(head.headers['content-type']).toBe('video/mp4');
    expect(head.body).toEqual(MP4.subarray(0, 16));

    const rest = await publicFile(path, 'bytes=1000-').expect(206);
    expect(rest.headers['content-range']).toBe(
      `bytes 1000-${size - 1}/${size}`,
    );
    expect(rest.body).toEqual(MP4.subarray(1000));

    const tail = await publicFile(path, 'bytes=-10').expect(206);
    expect(tail.body).toEqual(MP4.subarray(size - 10));

    const past = await publicFile(path, `bytes=${size}-`).expect(416);
    expect(past.headers['content-range']).toBe(`bytes */${size}`);

    // Several ranges are not served in parts: the whole file instead.
    await publicFile(path, 'bytes=0-1,5-6').expect(200);
  });
});
