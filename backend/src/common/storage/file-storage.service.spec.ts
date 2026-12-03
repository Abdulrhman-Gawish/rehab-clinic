import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { FileStorage } from './file-storage.service.js';

async function readAll(storage: FileStorage, key: string): Promise<string> {
  const { stream } = await storage.get(key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString();
}

describe('FileStorage', () => {
  let tmp: string;
  let root: string;
  let bundled: string; // SEED_DATA_PATH/media
  let storage: FileStorage;

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'file-storage-'));
    root = join(tmp, 'storage');
    bundled = join(tmp, 'seed-data', 'media');
    await mkdir(root);
    const settings: Record<string, string> = {
      STORAGE_LOCAL_PATH: root,
      SEED_DATA_PATH: join(tmp, 'seed-data'),
    };
    storage = new FileStorage({
      get: (name: string) => settings[name],
    } as unknown as ConfigService<EnvironmentVariables, true>);
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  const bundle = async (key: string, content: string) => {
    await mkdir(dirname(join(bundled, key)), { recursive: true });
    await writeFile(join(bundled, key), content);
  };

  it('reads website media from the bundled layer when the runtime layer lacks it', async () => {
    await bundle('blog/cover.jpg', 'bundled cover');
    await bundle('client-reviews/v.mp4', 'bundled video');
    expect(await readAll(storage, 'blog/cover.jpg')).toBe('bundled cover');
    expect(await readAll(storage, 'client-reviews/v.mp4')).toBe(
      'bundled video',
    );
    const { stream, size } = await storage.get('client-reviews/v.mp4', {
      start: 8,
      end: 12,
    });
    expect(size).toBe(13);
    stream.destroy();
  });

  it('prefers the runtime layer, and only lists, writes and deletes there', async () => {
    await bundle('blog/cover.jpg', 'bundled');
    await storage.put('blog/cover.jpg', Buffer.from('runtime'));
    expect(await readAll(storage, 'blog/cover.jpg')).toBe('runtime');

    await storage.delete('blog/cover.jpg');
    expect(await readAll(storage, 'blog/cover.jpg')).toBe('bundled');
    await storage.delete('blog/cover.jpg'); // never removes a bundled file
    expect(await readFile(join(bundled, 'blog/cover.jpg'), 'utf8')).toBe(
      'bundled',
    );
    expect(await storage.list('blog/')).toEqual([]);
  });

  it('never reads patient or expense files from the bundled layer', async () => {
    await bundle('patients/p1/a.pdf', 'x');
    await bundle('expenses/e1/r.pdf', 'x');
    await expect(storage.get('patients/p1/a.pdf')).rejects.toThrow(
      'File not found',
    );
    await expect(storage.get('expenses/e1/r.pdf')).rejects.toThrow(
      'File not found',
    );
    await expect(storage.get('blog/../../x')).rejects.toThrow(
      'Unsafe storage key',
    );
  });

  it('builds from the environment for scripts, with both layers', async () => {
    await bundle('blog/cover.jpg', 'bundled');
    const fromEnv = FileStorage.fromEnv({
      STORAGE_LOCAL_PATH: root,
      SEED_DATA_PATH: join(tmp, 'seed-data'),
    });
    await fromEnv.put('expenses/e1/r.png', Buffer.from('runtime'));
    expect(await readAll(storage, 'expenses/e1/r.png')).toBe('runtime');
    expect(await readAll(fromEnv, 'blog/cover.jpg')).toBe('bundled');
  });

  it('keeps website uploads in WEBSITE_UPLOADS_PATH, one folder per section, and the rest in STORAGE_LOCAL_PATH', async () => {
    const website = join(tmp, 'uploads');
    const split = FileStorage.fromEnv({
      STORAGE_LOCAL_PATH: root,
      WEBSITE_UPLOADS_PATH: website,
      SEED_DATA_PATH: join(tmp, 'seed-data'),
    });
    const keys = ['blogs/c.jpg', 'reviews/r.mp4', 'works/w.png'];
    for (const key of keys) await split.put(key, Buffer.from(key));
    await split.put('patients/p1/a.pdf', Buffer.from('private'));
    await split.put('blog/legacy.jpg', Buffer.from('legacy'));

    for (const key of keys) {
      expect(await readFile(join(website, key), 'utf8')).toBe(key);
      expect(await readAll(split, key)).toBe(key);
      expect(
        (await split.list(key.split('/')[0] + '/')).map((f) => f.key),
      ).toEqual([key]);
    }
    // Private files and the legacy website's keys stay in STORAGE_LOCAL_PATH.
    expect(await readFile(join(root, 'patients/p1/a.pdf'), 'utf8')).toBe(
      'private',
    );
    expect(await readFile(join(root, 'blog/legacy.jpg'), 'utf8')).toBe(
      'legacy',
    );
    // Not where the other setting would look.
    await expect(storage.get('blogs/c.jpg')).rejects.toThrow('File not found');

    await split.delete('works/w.png');
    expect(await split.list('works/')).toEqual([]);
    // The bundled layer is only for the legacy keys.
    await bundle('reviews/x.png', 'x');
    await expect(split.get('reviews/x.png')).rejects.toThrow('File not found');
  });

  it('without WEBSITE_UPLOADS_PATH, keeps website uploads under STORAGE_LOCAL_PATH', async () => {
    await storage.put('reviews/r.png', Buffer.from('r'));
    expect(await readFile(join(root, 'reviews/r.png'), 'utf8')).toBe('r');
  });

  it('puts, lists and deletes a file; delete is idempotent', async () => {
    await storage.put('patients/p1/a.png', Buffer.from('x'));
    expect((await storage.list('patients/')).map((f) => f.key)).toEqual([
      'patients/p1/a.png',
    ]);
    await storage.delete('patients/p1/a.png');
    await storage.delete('patients/p1/a.png');
    expect(await storage.list('patients/')).toEqual([]);
    await expect(storage.get('patients/p1/a.png')).rejects.toThrow(
      'File not found',
    );
  });

  it('streams a file in, and removes a partial file when the source fails', async () => {
    async function* chunks() {
      yield Buffer.from('a');
      yield Buffer.from('b');
    }
    await storage.putStream('client-reviews/v.mp4', chunks());
    const { stream, size } = await storage.get('client-reviews/v.mp4');
    expect(size).toBe(2);
    stream.destroy();

    async function* failing() {
      yield Buffer.from('partial');
      throw new Error('too large');
    }
    await expect(
      storage.putStream('client-reviews/w.mp4', failing()),
    ).rejects.toThrow('too large');
    expect((await storage.list('client-reviews/')).map((f) => f.key)).toEqual([
      'client-reviews/v.mp4',
    ]);

    // Never overwrites, and leaves the existing file alone.
    await expect(
      storage.putStream('client-reviews/v.mp4', chunks()),
    ).rejects.toMatchObject({ code: 'EEXIST' });
    expect((await storage.get('client-reviews/v.mp4')).size).toBe(2);
  });

  it('never overwrites an existing file and leaves it intact', async () => {
    await storage.put('expenses/e1/r.png', Buffer.from('original'));
    await expect(
      storage.put('expenses/e1/r.png', Buffer.from('other')),
    ).rejects.toMatchObject({ code: 'EEXIST' });
    const { stream } = await storage.get('expenses/e1/r.png');
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('original');
  });

  it('discard never throws: a failed cleanup is logged so the caller keeps its own error', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    // A non-empty directory where the file should be: rm fails.
    await mkdir(join(root, 'patients/p1/stuck.png'), { recursive: true });
    await writeFile(join(root, 'patients/p1/stuck.png/inner'), 'x');

    await expect(storage.discard('patients/p1/stuck.png')).resolves.toBe(
      undefined,
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('patients/p1/stuck.png'),
    );
    warn.mockRestore();
  });

  it('rejects keys and prefixes outside the root', async () => {
    await expect(storage.put('../x.png', Buffer.from('x'))).rejects.toThrow(
      'Unsafe storage key',
    );
    await expect(storage.list('../')).rejects.toThrow('escapes the root');
    expect(await storage.list('nothing-here/')).toEqual([]);
  });
});
