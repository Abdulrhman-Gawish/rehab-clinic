import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type {
  BundledAttachment,
  BundledBlogPost,
  BundledEntry,
  BundledFile,
} from '../../src/database/seeds/bundled-content.js';

// A small bundled website content (the seed-data/ layout) for tests: two
// blog posts, one previous work (a video and its poster) and two client
// reviews (a published video with a private PDF, an unpublished picture).

export const FIXTURE_BYTES = {
  png: Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('bundled png'),
  ]),
  jpg: Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.from('bundled jpeg poster'),
  ]),
  mp4: Buffer.concat([
    Buffer.from([0, 0, 0, 0x18]),
    Buffer.from('ftypisom', 'latin1'),
    Buffer.from([0, 0, 2, 0]),
    Buffer.from('isomiso2', 'latin1'),
    Buffer.alloc(1000, 0x62),
  ]),
  pdf: Buffer.from('%PDF-1.4\na private bundled letter', 'ascii'),
};

export interface BundleFixture {
  blogPosts: BundledBlogPost[];
  previousWorks: BundledEntry[];
  clientReviews: BundledEntry[];
  media: Map<string, Buffer>; // by file key
}

const KEYWORDS = ['علاج طبيعي', 'تأهيل', 'العمود الفقري', 'الركبة', 'ريهاب'];

export function bundleFixture(): BundleFixture {
  const media = new Map<string, Buffer>();
  const file = (
    prefix: string,
    extension: keyof typeof FIXTURE_BYTES,
    mimeType: string,
  ): BundledFile => {
    const bytes = FIXTURE_BYTES[extension];
    const fileKey = `${prefix}/${randomUUID()}.${extension}`;
    media.set(fileKey, bytes);
    return {
      fileKey,
      mimeType,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  };
  const attachment = (
    extension: keyof typeof FIXTURE_BYTES,
    mimeType: string,
    fileName: string,
    createdAt: string,
  ): BundledAttachment => ({
    id: randomUUID(),
    fileName,
    createdAt,
    ...file('client-reviews', extension, mimeType),
  });

  return {
    media,
    blogPosts: [
      {
        id: randomUUID(),
        title: 'علاج الانزلاق الغضروفي بدون جراحة',
        description: 'كيف يساعد العلاج الطبيعي في الانزلاق الغضروفي.',
        category: 'ORTHOPEDIC_SPINE',
        keywords: KEYWORDS,
        createdAt: '2023-05-10T09:00:00.000000Z',
        updatedAt: '2023-05-10T09:00:00.000000Z',
        cover: file('blog', 'png', 'image/png'),
        content: '<p>العلاج الطبيعي <strong>أولا</strong>.</p>',
      },
      {
        id: randomUUID(),
        title: 'تأهيل الرباط الصليبي',
        description: 'برنامج التأهيل بعد إصابة الرباط الصليبي.',
        category: 'SPORTS_INJURIES',
        keywords: KEYWORDS,
        createdAt: '2024-01-02T09:01:00.000000Z',
        updatedAt: '2024-01-02T09:01:00.000000Z',
        cover: file('blog', 'jpg', 'image/jpeg'),
        content: '<p>تمارين تدريجية.</p>',
      },
    ] as BundledBlogPost[],
    previousWorks: [
      {
        id: randomUUID(),
        reviewType: 'VIDEO',
        clientName: 'تأهيل حالة شلل نصفي',
        category: 'NEUROLOGICAL',
        keywords: ['شلل نصفي'],
        isPublished: true,
        createdAt: '2024-03-04T09:00:00.000000Z',
        updatedAt: '2024-03-04T09:00:00.000000Z',
        content: '',
        attachments: [
          attachment(
            'mp4',
            'video/mp4',
            'work.mp4',
            '2026-12-02T09:58:59.857600Z',
          ),
          attachment(
            'jpg',
            'image/jpeg',
            'work.jpg',
            '2026-12-02T09:58:59.858787Z',
          ),
        ],
      },
    ] as BundledEntry[],
    clientReviews: [
      {
        id: randomUUID(),
        reviewType: 'VIDEO',
        clientName: 'السيدة وائلة من العراق',
        keywords: [],
        isPublished: true,
        createdAt: '2024-10-03T09:00:00.000000Z',
        updatedAt: '2024-10-03T09:00:00.000000Z',
        content: 'شكرا لفريق المركز.',
        attachments: [
          attachment(
            'mp4',
            'video/mp4',
            'review.mp4',
            '2026-12-02T09:59:00.000001Z',
          ),
          attachment(
            'jpg',
            'image/jpeg',
            'review.jpg',
            '2026-12-02T09:59:00.000002Z',
          ),
          attachment(
            'pdf',
            'application/pdf',
            'letter.pdf',
            '2026-12-02T09:59:00.000003Z',
          ),
        ],
      },
      {
        id: randomUUID(),
        reviewType: 'IMAGE',
        clientName: 'الأستاذ أحمد',
        keywords: ['الكتف'],
        isPublished: false,
        createdAt: '2024-11-05T09:00:00.000000Z',
        updatedAt: '2024-11-06T10:30:00.123456Z',
        content: 'تحسن كبير في الكتف.',
        attachments: [
          attachment(
            'png',
            'image/png',
            'shoulder.png',
            '2026-12-02T09:59:01.000000Z',
          ),
        ],
      },
    ] as BundledEntry[],
  };
}

// Writes the fixture as a seed-data folder: records and media/.
export async function writeBundle(
  root: string,
  fixture: BundleFixture,
): Promise<void> {
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
  await writeFile(join(root, 'blog-posts.json'), json(fixture.blogPosts));
  await writeFile(
    join(root, 'previous-works.json'),
    json(fixture.previousWorks),
  );
  await writeFile(
    join(root, 'client-reviews.json'),
    json(fixture.clientReviews),
  );
  for (const [key, bytes] of fixture.media) {
    const path = join(root, 'media', key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
}
