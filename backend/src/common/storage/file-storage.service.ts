import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import type { ByteRange } from './byte-range.js';

export interface StoredFile {
  stream: Readable;
  size: number;
}

export interface StoredKey {
  key: string;
  modifiedAt: Date;
}

// Keys are generated server-side; this also blocks path traversal.
const SAFE_KEY = /^[a-z0-9][a-z0-9/_.-]*$/i;

// The website media uploaded in the app: one folder per section, under
// WEBSITE_UPLOADS_PATH (backend/uploads/ in Docker, in the project folder).
export const WEBSITE_UPLOAD_PREFIXES = {
  blog: 'blogs/',
  review: 'reviews/',
  work: 'works/',
} as const;
const WEBSITE_PREFIXES: string[] = Object.values(WEBSITE_UPLOAD_PREFIXES);

// The keys of the website media that ships with the project (the legacy
// website's blog covers, and its reviews' and previous works' files), which
// may come from the bundled layer. Never patients' or expenses'.
export const BUNDLED_PREFIXES = ['blog/', 'client-reviews/'];

/**
 * Private files on local disk, in three places:
 * - website uploads, under WEBSITE_UPLOADS_PATH (by default the same folder
 *   as STORAGE_LOCAL_PATH): the blog covers, review files and previous work
 *   files uploaded in the app, in blogs/, reviews/ and works/;
 * - runtime, under STORAGE_LOCAL_PATH (the Docker volume): every other
 *   upload (expense receipts, patient attachments), and the legacy
 *   website's files the import of 2026-12-02 put there (blog/,
 *   client-reviews/);
 * - bundled, under SEED_DATA_PATH/media: the website media that ships with
 *   the project (seed-data/README.md). Read only: a legacy website key that
 *   the runtime folder doesn't have is read from there.
 * A key's prefix decides its folder. Files are only ever streamed through
 * authorized endpoints, never served statically.
 *
 * A file is written before the transaction that records it commits. Callers
 * use a fresh random key per upload and `discard` it when the transaction
 * fails, so a rollback leaves no file behind. A crash between the two
 * steps can still leave one: see `npm run storage:orphans`.
 */
@Injectable()
export class FileStorage {
  private readonly logger = new Logger(FileStorage.name);
  private readonly root: string;
  private readonly websiteRoot: string;
  private readonly bundledRoot: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.root = resolve(config.get('STORAGE_LOCAL_PATH', { infer: true }));
    this.websiteRoot = resolve(
      config.get('WEBSITE_UPLOADS_PATH', { infer: true }) || this.root,
    );
    this.bundledRoot = resolve(
      config.get('SEED_DATA_PATH', { infer: true }),
      'media',
    );
  }

  // For scripts that run without Nest: the same settings and defaults, read
  // from the environment.
  static fromEnv(env: NodeJS.ProcessEnv = process.env): FileStorage {
    const settings: Record<string, string> = {
      STORAGE_LOCAL_PATH: env.STORAGE_LOCAL_PATH ?? './storage',
      WEBSITE_UPLOADS_PATH: env.WEBSITE_UPLOADS_PATH ?? '',
      SEED_DATA_PATH: env.SEED_DATA_PATH ?? './seed-data',
    };
    return new FileStorage({
      get: (name: string) => settings[name],
    } as unknown as ConfigService<EnvironmentVariables, true>);
  }

  // Never overwrites ('wx'). A failed write removes what it left behind.
  async put(key: string, data: Buffer): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, data, { flag: 'wx' });
    } catch (error) {
      // EEXIST: the file belongs to someone else; leave it alone.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        await rm(path, { force: true }).catch(() => undefined);
      }
      throw error;
    }
  }

  /**
   * Streams `source` into a new file (large uploads never sit in memory).
   * Same rules as `put`: never overwrites, and a failed or aborted write
   * (the source throwing included) removes what it left behind.
   */
  async putStream(
    key: string,
    source: AsyncIterable<Buffer> | Readable,
  ): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    const file = createWriteStream(path, { flags: 'wx' });
    try {
      await pipeline(source, file);
    } catch (error) {
      // The file must be closed before it can be removed (Windows).
      if (!file.closed) await once(file, 'close').catch(() => undefined);
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        await rm(path, { force: true }).catch(() => undefined);
      }
      throw error;
    }
  }

  // Idempotent: a missing file is not an error.
  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  /**
   * Removes a file nothing may point to any more: the upload of a failed
   * transaction, or a file of a post, review or work deleted for good (after
   * the deletion is committed). Never throws, so the caller's outcome stands;
   * a failed removal is logged and leaves an orphan for the sweep.
   */
  async discard(key: string): Promise<void> {
    try {
      await this.delete(key);
    } catch (error) {
      this.logger.warn(
        `Could not remove ${key}; the orphan sweep will find it: ${String(error)}`,
      );
    }
  }

  // `size` is the whole file's; with a range the stream holds only that part.
  // The key's own folder first, then (legacy website media only) the bundled
  // layer.
  async get(key: string, range?: ByteRange): Promise<StoredFile> {
    const paths = [this.pathFor(key)];
    if (BUNDLED_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      paths.push(this.pathIn(this.bundledRoot, key));
    }
    for (const path of paths) {
      let size: number;
      try {
        ({ size } = await stat(path));
      } catch {
        continue;
      }
      return { stream: createReadStream(path, range), size };
    }
    throw new NotFoundException('File not found');
  }

  // Every stored file under `prefix` (e.g. 'patients/'), for the orphan sweep.
  // Never the bundled files: they are never orphans.
  async list(prefix: string): Promise<StoredKey[]> {
    const root = this.rootFor(prefix);
    const dir = resolve(root, prefix);
    if (!dir.startsWith(root + sep)) {
      throw new Error(`Storage prefix escapes the root: ${prefix}`);
    }
    let entries;
    try {
      entries = await readdir(dir, { recursive: true, withFileTypes: true });
    } catch {
      return []; // nothing stored yet
    }
    const keys: StoredKey[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const path = resolve(entry.parentPath, entry.name);
      const { mtime } = await stat(path);
      keys.push({
        key: relative(root, path).split(sep).join('/'),
        modifiedAt: mtime,
      });
    }
    return keys;
  }

  // Where a key is written to and deleted from: the website uploads folder
  // for website media uploaded in the app, the runtime folder for the rest.
  private pathFor(key: string): string {
    return this.pathIn(this.rootFor(key), key);
  }

  private rootFor(key: string): string {
    return WEBSITE_PREFIXES.some((prefix) => key.startsWith(prefix))
      ? this.websiteRoot
      : this.root;
  }

  private pathIn(root: string, key: string): string {
    if (!SAFE_KEY.test(key) || key.includes('..')) {
      throw new Error(`Unsafe storage key: ${key}`);
    }
    const path = resolve(root, key);
    if (!path.startsWith(root + sep)) {
      throw new Error(`Storage key escapes the root: ${key}`);
    }
    return path;
  }
}
