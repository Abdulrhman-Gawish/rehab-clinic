// The website content that ships with the project (seed-data/README.md): the
// records in seed-data/*.json and their files in seed-data/media. Reading and
// checking it needs no database, so the Docker build can check it too.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import Joi from 'joi';
import { BlogCategory } from '../../modules/blog/blog.enums.js';
import { ClientReviewType } from '../../modules/client-reviews/client-reviews.enums.js';

export interface BundledFile {
  fileKey: string; // the storage key, and the file's path under media/
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

// Times are ISO 8601 in UTC, to the microsecond as PostgreSQL keeps them.
export interface BundledBlogPost {
  id: string;
  title: string;
  description: string;
  category: BlogCategory;
  keywords: string[];
  createdAt: string;
  updatedAt: string;
  cover: BundledFile;
  content: string; // sanitized HTML
}

export interface BundledAttachment extends BundledFile {
  id: string;
  fileName: string;
  createdAt: string;
}

// A client review, or a previous work (only those have a category).
export interface BundledEntry {
  id: string;
  reviewType: ClientReviewType;
  clientName: string;
  category?: BlogCategory;
  keywords: string[];
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
  content: string;
  attachments: BundledAttachment[];
}

export interface BundledContent {
  root: string;
  blogPosts: BundledBlogPost[];
  previousWorks: BundledEntry[];
  clientReviews: BundledEntry[];
}

export function seedDataPath(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.SEED_DATA_PATH ?? './seed-data');
}

// ---------- the records ----------

const id = Joi.string().guid().required();
const time = Joi.string()
  .pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/)
  .required();
const text = Joi.string().min(1).required();
const keywords = Joi.array().items(Joi.string().min(1)).required();
const category = Joi.string().valid(...Object.values(BlogCategory));
// Lengths, keyword counts and the other rules are the tables' own
// constraints: a record that breaks one stops the seed.
const file = (key: RegExp) => ({
  fileKey: Joi.string().pattern(key).required(),
  mimeType: Joi.string()
    .pattern(/^[a-z]+\/[a-z0-9.+-]+$/)
    .required(),
  sizeBytes: Joi.number().integer().min(1).required(),
  sha256: Joi.string().hex().length(64).required(),
});

const blogPostSchema = Joi.object({
  id,
  title: text,
  description: text,
  category: category.required(),
  keywords,
  createdAt: time,
  updatedAt: time,
  cover: Joi.object(file(/^blog\/[a-z0-9][a-z0-9-]*\.[a-z0-9]+$/)).required(),
  content: text,
});

const entrySchema = (work: boolean) =>
  Joi.object({
    id,
    reviewType: Joi.string()
      .valid(...Object.values(ClientReviewType))
      .required(),
    clientName: text,
    category: work ? category.required() : Joi.forbidden(),
    keywords,
    isPublished: Joi.boolean().required(),
    createdAt: time,
    updatedAt: time,
    content: Joi.string().allow('').required(),
    attachments: Joi.array()
      .items(
        Joi.object({
          id,
          fileName: text,
          createdAt: time,
          ...file(/^client-reviews\/[a-z0-9][a-z0-9-]*\.[a-z0-9]+$/),
        }),
      )
      .required(),
  });

async function readRecords<T>(
  root: string,
  name: string,
  item: Joi.ObjectSchema,
): Promise<T[]> {
  const value: unknown = JSON.parse(await readFile(join(root, name), 'utf8'));
  const { error } = Joi.array()
    .items(item)
    .required()
    .validate(value, { abortEarly: false, convert: false });
  if (error) throw new Error(`${name}: ${error.message}`);
  return value as T[];
}

// Reads and checks the records (not the files: see checkBundledFiles).
export async function loadBundledContent(
  root: string,
): Promise<BundledContent> {
  const bundle: BundledContent = {
    root,
    blogPosts: await readRecords(root, 'blog-posts.json', blogPostSchema),
    previousWorks: await readRecords(
      root,
      'previous-works.json',
      entrySchema(true),
    ),
    clientReviews: await readRecords(
      root,
      'client-reviews.json',
      entrySchema(false),
    ),
  };
  const ids = new Set<string>();
  const keys = new Set<string>();
  const entries = [...bundle.previousWorks, ...bundle.clientReviews];
  for (const value of [
    ...bundle.blogPosts.map((p) => p.id),
    ...entries.flatMap((e) => [e.id, ...e.attachments.map((a) => a.id)]),
  ]) {
    if (ids.has(value)) throw new Error(`Bundled id ${value} is used twice`);
    ids.add(value);
  }
  for (const { fileKey } of bundledFiles(bundle)) {
    if (keys.has(fileKey)) throw new Error(`${fileKey} is used twice`);
    keys.add(fileKey);
  }
  return bundle;
}

// ---------- the files ----------

export function bundledFiles(bundle: BundledContent): BundledFile[] {
  return [
    ...bundle.blogPosts.map((post) => post.cover),
    ...[...bundle.previousWorks, ...bundle.clientReviews].flatMap(
      (entry) => entry.attachments,
    ),
  ];
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

// A clone made without Git LFS has small text pointers instead of the media.
async function isLfsPointer(path: string): Promise<boolean> {
  const handle = await open(path, 'r');
  try {
    const head = Buffer.alloc(40);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return head
      .subarray(0, bytesRead)
      .toString('latin1')
      .startsWith('version https://git-lfs');
  } finally {
    await handle.close();
  }
}

/**
 * The problems of the bundled files: missing, another size (a Git LFS
 * pointer is named as such), and with `hashes` content that differs from its
 * SHA-256. An empty list means every file is there as recorded.
 */
export async function checkBundledFiles(
  bundle: BundledContent,
  { files = bundledFiles(bundle), hashes = false } = {},
): Promise<string[]> {
  const problems: string[] = [];
  for (const file of files) {
    const path = join(bundle.root, 'media', file.fileKey);
    let size: number;
    try {
      ({ size } = await stat(path));
    } catch {
      problems.push(`media/${file.fileKey} is missing`);
      continue;
    }
    if (size !== file.sizeBytes) {
      problems.push(
        (await isLfsPointer(path))
          ? `media/${file.fileKey} is a Git LFS pointer, not the file: run "git lfs pull"`
          : `media/${file.fileKey} has ${size} bytes, ${file.sizeBytes} expected`,
      );
    } else if (hashes && (await sha256Of(path)) !== file.sha256) {
      problems.push(`media/${file.fileKey} differs from its recorded SHA-256`);
    }
  }
  return problems;
}
