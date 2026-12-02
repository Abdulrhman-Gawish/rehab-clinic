// Usage: npm run import:legacy-site -- <folder> [--dry-run]
//
// Copies the legacy website's content (rehabeg.clinic: Next.js + MongoDB) into this app: its blog posts, previous
// works and client reviews. <folder> holds:
//   blogs.json, works.json, reviews.json   the legacy records, as its public API returned them (all pages of
//                                          GET /api/getData?method=get-blogs|get-works|get-reviews&page=N)
//   uploads/blogs|works|reviews/...        its uploads folder (covers, videos, video thumbnails)
//
// The rules are the staff UI's: lengths and keywords as the DTOs check them, the blog HTML sanitized, every file's
// type read from its content and its size limited (pictures 5 MB, videos 200 MB). Every record is checked before
// anything is written; a problem stops the import with a list. Entries keep the legacy dates, belong to the first
// active OWNER and are audited as system actions. Reviews and works are published, as on the old website. An entry
// whose title already exists in its section is skipped, so running the import again only adds what is missing.
// --dry-run checks everything and writes nothing.
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { DateTime } from 'luxon';
import { IsNull, type EntityManager } from 'typeorm';
import { UserRole } from '../common/enums/user-role.enum.js';
import { FileStorage } from '../common/storage/file-storage.service.js';
import {
  checkFileType,
  DOCUMENT_AND_VIDEO_TYPES,
  FILE_SIGNATURE_BYTES,
  IMAGE_TYPES,
  isVideo,
  MAX_UPLOAD_BYTES,
  type DetectedType,
} from '../common/storage/file-type.util.js';
import { normalizePersonName } from '../common/utils/person-name.util.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import {
  AuditAction,
  AuditEntityType,
} from '../modules/audit/audit.constants.js';
import { AuditLog } from '../modules/audit/entities/audit-log.entity.js';
import {
  BLOG_CONTENT_MAX,
  BLOG_DESCRIPTION_MAX,
  BLOG_KEYWORD_MAX,
  BLOG_KEYWORDS_MAX,
  BLOG_KEYWORDS_MIN,
  BLOG_TITLE_MAX,
} from '../modules/blog/blog.constants.js';
import { BlogCategory } from '../modules/blog/blog.enums.js';
import { sanitizeBlogHtml } from '../modules/blog/blog-html.js';
import { BlogPost } from '../modules/blog/entities/blog-post.entity.js';
import { cleanAttachmentName } from '../modules/client-reviews/attachment-file-name.js';
import {
  REVIEW_CONTENT_MAX,
  REVIEW_KEYWORD_MAX,
  REVIEW_KEYWORDS_MAX,
  REVIEW_STORAGE_PREFIX,
  REVIEW_VIDEO_MAX_BYTES,
} from '../modules/client-reviews/client-reviews.constants.js';
import {
  ClientReviewSection,
  ClientReviewType,
} from '../modules/client-reviews/client-reviews.enums.js';
import { ClientReviewAttachment } from '../modules/client-reviews/entities/client-review-attachment.entity.js';
import { ClientReview } from '../modules/client-reviews/entities/client-review.entity.js';
import { User } from '../modules/users/entities/user.entity.js';
import dataSource from './data-source.js';

// ---------- the legacy records ----------

interface LegacyBlog {
  name: string;
  description: string;
  keywords: string[];
  cover: string;
  html: string;
  date: string; // dd/MM/yyyy
  category: string;
}

interface LegacyEntry {
  name: string;
  description: string;
  keywords: string[];
  type: string;
  date: string; // dd/MM/yyyy
  pic: string;
  gallery: string[];
  video: string;
  videoThumbnail: string;
  category?: string; // works only
}

// The legacy category names are the Arabic labels of BlogCategory.
const CATEGORIES: Record<string, BlogCategory> = {
  'تأهيل امراض الأعصاب وجراحاتها': BlogCategory.NEUROLOGICAL,
  'تأهيل امراض العظام والعمود الفقري وجراحاتها': BlogCategory.ORTHOPEDIC_SPINE,
  'تأهيل اصابات الرياضيين': BlogCategory.SPORTS_INJURIES,
  'التغذية العلاجية ونحت وتنسيق القوام': BlogCategory.NUTRITION_BODY_SHAPING,
  'تأهيل امراض الصدر': BlogCategory.CHEST,
  'تأهيل امراض النسا والولادة': BlogCategory.OBSTETRICS_GYNECOLOGY,
  'تأهيل امراض القلب': BlogCategory.CARDIAC,
  'تأهيل امراض الباطنة والمسنين': BlogCategory.INTERNAL_GERIATRIC,
  اخرى: BlogCategory.OTHER,
};

const TYPES: Record<string, ClientReviewType> = {
  فيديو: ClientReviewType.VIDEO,
  صورة: ClientReviewType.IMAGE,
  'مجموعة صور': ClientReviewType.GALLERY,
};

// ---------- what will be written ----------

interface MediaFile {
  path: string;
  fileName: string; // shown in the staff UI
  type: DetectedType;
  size: number;
}

interface BlogRow {
  title: string;
  description: string;
  keywords: string[];
  category: BlogCategory;
  content: string;
  cover: MediaFile;
  createdAt: Date;
}

interface EntryRow {
  section: ClientReviewSection;
  reviewType: ClientReviewType;
  clientName: string;
  category: BlogCategory | null;
  content: string;
  keywords: string[];
  files: MediaFile[]; // the video first, then the pictures (the first one is its poster)
  createdAt: Date;
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const folder = args.find((a) => !a.startsWith('--'));
if (!folder) {
  throw new Error('Usage: npm run import:legacy-site -- <folder> [--dry-run]');
}
const zone = process.env.CLINIC_TIMEZONE ?? 'Africa/Cairo';
const problems: string[] = [];

// Every file under a folder, by file name (the legacy names start with an
// upload timestamp, so they are unique).
async function filesByName(dir: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (found.has(entry.name)) {
      problems.push(`${dir}: two files named ${entry.name}`);
    }
    found.set(entry.name, join(entry.parentPath, entry.name));
  }
  return found;
}

// The type from the first bytes, and the size limit of that type.
async function media(
  files: Map<string, string>,
  name: string,
  owner: string,
  imagesOnly: boolean,
): Promise<MediaFile | null> {
  const path = files.get(name);
  if (!path) {
    problems.push(`${owner}: missing file ${name}`);
    return null;
  }
  const handle = await open(path, 'r');
  try {
    const head = Buffer.alloc(FILE_SIGNATURE_BYTES);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    const { size } = await handle.stat();
    const type = checkFileType(
      head.subarray(0, bytesRead),
      name,
      imagesOnly ? IMAGE_TYPES : DOCUMENT_AND_VIDEO_TYPES,
    );
    const limit = isVideo(type) ? REVIEW_VIDEO_MAX_BYTES : MAX_UPLOAD_BYTES;
    if (size > limit) {
      problems.push(
        `${owner}: ${name} is ${(size / 1024 / 1024).toFixed(1)} MB (at most ${limit / 1024 / 1024} MB)`,
      );
      return null;
    }
    // The legacy name is "<13-digit upload time><original name>".
    const fileName = cleanAttachmentName(
      name.replace(/^\d{13}/, ''),
      type.extension,
    );
    return { path, fileName, type, size };
  } catch (error) {
    problems.push(`${owner}: ${name}: ${(error as Error).message}`);
    return null;
  } finally {
    await handle.close();
  }
}

// Trimmed, blank ones dropped, unique ignoring case (as the DTOs take them).
function keywordsOf(
  list: string[],
  owner: string,
  { min, max, each }: { min: number; max: number; each: number },
): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of list) {
    const keyword = raw.trim();
    if (!keyword || seen.has(keyword.toLocaleLowerCase())) continue;
    seen.add(keyword.toLocaleLowerCase());
    if (keyword.length > each) {
      problems.push(`${owner}: keyword longer than ${each}: ${keyword}`);
    }
    kept.push(keyword);
  }
  if (kept.length < min || kept.length > max) {
    problems.push(`${owner}: ${kept.length} keywords (${min} to ${max})`);
  }
  return kept;
}

// Noon in the clinic's zone on the legacy date, a minute apart per record so
// the newest-first lists keep the legacy order within a day.
function dateOf(date: string, index: number, owner: string): Date {
  const day = DateTime.fromFormat(date, 'dd/MM/yyyy', { zone });
  if (!day.isValid) {
    problems.push(`${owner}: bad date ${date}`);
    return new Date(0);
  }
  return day.set({ hour: 12 }).plus({ minutes: index }).toJSDate();
}

function within(value: string, max: number, what: string, owner: string) {
  if (value.length === 0 || value.length > max) {
    problems.push(`${owner}: ${what} must be 1 to ${max} characters`);
  }
}

async function blogRows(): Promise<BlogRow[]> {
  const legacy = JSON.parse(
    await readFile(join(folder!, 'blogs.json'), 'utf8'),
  ) as LegacyBlog[];
  const files = await filesByName(join(folder!, 'uploads', 'blogs'));
  const rows: BlogRow[] = [];
  for (const [index, blog] of legacy.entries()) {
    const owner = `blog "${blog.name}"`;
    const title = blog.name.trim();
    const description = blog.description.trim();
    const content = sanitizeBlogHtml(blog.html);
    within(title, BLOG_TITLE_MAX, 'the title', owner);
    within(description, BLOG_DESCRIPTION_MAX, 'the description', owner);
    within(content, BLOG_CONTENT_MAX, 'the content', owner);
    const category = CATEGORIES[blog.category];
    if (!category) problems.push(`${owner}: unknown category ${blog.category}`);
    const cover = await media(files, blog.cover, owner, true);
    if (!cover) continue;
    rows.push({
      title,
      description,
      keywords: keywordsOf(blog.keywords, owner, {
        min: BLOG_KEYWORDS_MIN,
        max: BLOG_KEYWORDS_MAX,
        each: BLOG_KEYWORD_MAX,
      }),
      category,
      content,
      cover,
      createdAt: dateOf(blog.date, index, owner),
    });
  }
  return rows;
}

async function entryRows(
  section: ClientReviewSection,
  kind: 'works' | 'reviews',
): Promise<EntryRow[]> {
  const legacy = JSON.parse(
    await readFile(join(folder!, `${kind}.json`), 'utf8'),
  ) as LegacyEntry[];
  const files = await filesByName(join(folder!, 'uploads', kind));
  const rows: EntryRow[] = [];
  for (const [index, entry] of legacy.entries()) {
    const owner = `${kind} "${entry.name}"`;
    const clientName = normalizePersonName(entry.name);
    if (clientName.length < 2 || clientName.length > 120) {
      problems.push(`${owner}: the title must be 2 to 120 characters`);
    }
    const content = entry.description.replace(/\r\n?/g, '\n').trim();
    if (content.length > REVIEW_CONTENT_MAX) {
      problems.push(`${owner}: the text is over ${REVIEW_CONTENT_MAX}`);
    }
    const reviewType = TYPES[entry.type];
    if (!reviewType) problems.push(`${owner}: unknown type ${entry.type}`);
    if (reviewType !== ClientReviewType.VIDEO && !content) {
      problems.push(`${owner}: only a video can have no text`);
    }
    let category: BlogCategory | null = null;
    if (section === ClientReviewSection.PREVIOUS_WORK) {
      category = CATEGORIES[entry.category ?? ''] ?? null;
      if (!category)
        problems.push(`${owner}: unknown category ${entry.category}`);
    }

    const names =
      reviewType === ClientReviewType.VIDEO
        ? [entry.video, entry.videoThumbnail]
        : reviewType === ClientReviewType.IMAGE
          ? [entry.pic]
          : entry.gallery;
    const found: MediaFile[] = [];
    for (const name of names.filter(Boolean)) {
      const file = await media(files, name, owner, false);
      if (file) found.push(file);
    }
    const videos = found.filter((f) => isVideo(f.type)).length;
    if (videos !== (reviewType === ClientReviewType.VIDEO ? 1 : 0)) {
      problems.push(`${owner}: ${videos} video(s) for a ${entry.type} entry`);
    }
    rows.push({
      section,
      reviewType,
      clientName,
      category,
      content,
      keywords: keywordsOf(entry.keywords, owner, {
        min: 0,
        max: REVIEW_KEYWORDS_MAX,
        each: REVIEW_KEYWORD_MAX,
      }),
      files: found,
      createdAt: dateOf(entry.date, index, owner),
    });
  }
  return rows;
}

// ---------- writing ----------

const storage = new FileStorage({
  get: () => process.env.STORAGE_LOCAL_PATH ?? './storage',
} as unknown as ConfigService<EnvironmentVariables, true>);

// Like the API: the files are written first and removed again when the row
// cannot be saved, so a failure leaves nothing behind.
async function withFiles<T>(
  keys: string[],
  write: (manager: EntityManager) => Promise<T>,
): Promise<T> {
  try {
    return await dataSource.transaction(write);
  } catch (error) {
    for (const key of keys) await storage.discard(key);
    throw error;
  }
}

async function importBlog(row: BlogRow, authorId: string): Promise<void> {
  const key = `blog/${randomUUID()}.${row.cover.type.extension}`;
  await storage.put(key, await readFile(row.cover.path));
  await withFiles([key], async (manager) => {
    const post = await manager.getRepository(BlogPost).save({
      title: row.title,
      description: row.description,
      keywords: row.keywords,
      category: row.category,
      content: row.content,
      coverImageKey: key,
      coverImageMimeType: row.cover.type.mimeType,
      authorId,
      deletedAt: null,
      createdAt: row.createdAt,
      updatedAt: row.createdAt,
    });
    await audit(
      manager,
      AuditAction.BLOG_POST_CREATED,
      AuditEntityType.BLOG_POST,
      post.id,
      {
        title: post.title,
        category: post.category,
        coverImageKey: key,
      },
    );
  });
}

async function importEntry(row: EntryRow, ownerId: string): Promise<void> {
  const stored: { key: string; file: MediaFile }[] = [];
  try {
    for (const file of row.files) {
      const key = `${REVIEW_STORAGE_PREFIX}${randomUUID()}.${file.type.extension}`;
      await storage.putStream(key, createReadStream(file.path));
      stored.push({ key, file });
    }
  } catch (error) {
    for (const { key } of stored) await storage.discard(key);
    throw error;
  }
  const work = row.section === ClientReviewSection.PREVIOUS_WORK;
  await withFiles(
    stored.map((s) => s.key),
    async (manager) => {
      const review = await manager.getRepository(ClientReview).save({
        section: row.section,
        reviewType: row.reviewType,
        clientName: row.clientName,
        category: row.category,
        content: row.content,
        keywords: row.keywords,
        isPublished: true,
        createdById: ownerId,
        deletedAt: null,
        createdAt: row.createdAt,
        updatedAt: row.createdAt,
      });
      // One at a time: created_at (clock_timestamp()) keeps this order.
      for (const { key, file } of stored) {
        await manager.getRepository(ClientReviewAttachment).save({
          reviewId: review.id,
          fileName: file.fileName,
          fileKey: key,
          mimeType: file.type.mimeType,
          sizeBytes: file.size,
          uploadedById: ownerId,
          deletedAt: null,
        });
      }
      await audit(
        manager,
        work
          ? AuditAction.PREVIOUS_WORK_CREATED
          : AuditAction.CLIENT_REVIEW_CREATED,
        work ? AuditEntityType.PREVIOUS_WORK : AuditEntityType.CLIENT_REVIEW,
        review.id,
        {
          reviewType: review.reviewType,
          clientName: review.clientName,
          ...(work && { category: review.category }),
          isPublished: true,
          attachmentsAdded: stored.map((s) => s.file.fileName),
        },
      );
    },
  );
}

// A system action (no user), like the API's audit entries otherwise.
async function audit(
  manager: EntityManager,
  action: AuditAction,
  entityType: AuditEntityType,
  entityId: string,
  newValues: Record<string, unknown>,
): Promise<void> {
  await manager.getRepository(AuditLog).save({
    userId: null,
    action,
    entityType,
    entityId,
    oldValues: null,
    newValues,
  });
}

// ---------- run ----------

const blogs = await blogRows();
const works = await entryRows(ClientReviewSection.PREVIOUS_WORK, 'works');
const reviews = await entryRows(ClientReviewSection.CLIENT_REVIEW, 'reviews');
if (problems.length > 0) {
  console.error(
    `Nothing imported; fix these first:\n- ${problems.join('\n- ')}`,
  );
  process.exit(1);
}
console.log(
  `Checked ${blogs.length} blog posts, ${works.length} previous works and ${reviews.length} client reviews.`,
);

await dataSource.initialize();
try {
  const owner = await dataSource.getRepository(User).findOne({
    where: { role: UserRole.OWNER, isActive: true },
    order: { createdAt: 'ASC' },
  });
  if (!owner) throw new Error('No active OWNER to own the imported content');

  const existingPosts = new Set(
    (
      await dataSource
        .getRepository(BlogPost)
        .find({ select: { title: true }, where: { deletedAt: IsNull() } })
    ).map((p) => p.title),
  );
  const existingEntries = new Set(
    (
      await dataSource.getRepository(ClientReview).find({
        select: { section: true, clientName: true },
        where: { deletedAt: IsNull() },
      })
    ).map((r) => `${r.section}:${r.clientName}`),
  );

  const counts = { added: 0, skipped: 0 };
  for (const row of blogs) {
    if (existingPosts.has(row.title)) {
      counts.skipped++;
      continue;
    }
    if (!dryRun) await importBlog(row, owner.id);
    existingPosts.add(row.title);
    counts.added++;
    console.log(`${dryRun ? 'would add' : 'added'} blog post: ${row.title}`);
  }
  for (const row of [...works, ...reviews]) {
    const key = `${row.section}:${row.clientName}`;
    if (existingEntries.has(key)) {
      counts.skipped++;
      continue;
    }
    if (!dryRun) await importEntry(row, owner.id);
    existingEntries.add(key);
    counts.added++;
    console.log(
      `${dryRun ? 'would add' : 'added'} ${row.section === ClientReviewSection.PREVIOUS_WORK ? 'previous work' : 'client review'}: ${row.clientName}`,
    );
  }
  console.log(
    `${dryRun ? 'Dry run: would add' : 'Added'} ${counts.added}; skipped ${counts.skipped} already there.`,
  );
} finally {
  await dataSource.destroy();
}
