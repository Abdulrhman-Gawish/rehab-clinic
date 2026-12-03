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

// The website media that may come from the bundled layer: blog covers and the
// files of client reviews and previous works. Never patients' or expenses'.
export const BUNDLED_PREFIXES = ['blog/', 'client-reviews/'];

/**
 * Private files on local disk, in two layers:
 * - runtime, under STORAGE_LOCAL_PATH (the Docker volume): every upload
 *   (expense receipts, patient attachments, blog covers, review files) is
 *   written, listed and deleted here;
 * - bundled, under SEED_DATA_PATH/media: the website media that ships with
 *   the project (seed-data/README.md). Read only: a website key that the
 *   runtime layer doesn't have is read from there.
 * Files are only ever streamed through authorized endpoints, never served
 * statically.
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
  private readonly bundledRoot: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.root = resolve(config.get('STORAGE_LOCAL_PATH', { infer: true }));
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
   * Removes the file of an upload whose transaction failed. Never throws, so
   * the caller rethrows the original error; a failed cleanup is logged and
   * leaves an orphan for the sweep.
   */
  async discard(key: string): Promise<void> {
    try {
      await this.delete(key);
    } catch (error) {
      this.logger.warn(
        `Could not remove ${key} after a failed upload: ${String(error)}`,
      );
    }
  }

  // `size` is the whole file's; with a range the stream holds only that part.
  // The runtime layer first, then (website media only) the bundled one.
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
  // Runtime layer only: the bundled files are never orphans.
  async list(prefix: string): Promise<StoredKey[]> {
    const dir = resolve(this.root, prefix);
    if (!dir.startsWith(this.root + sep)) {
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
        key: relative(this.root, path).split(sep).join('/'),
        modifiedAt: mtime,
      });
    }
    return keys;
  }

  // In the runtime layer: the only one written to or deleted from.
  private pathFor(key: string): string {
    return this.pathIn(this.root, key);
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
