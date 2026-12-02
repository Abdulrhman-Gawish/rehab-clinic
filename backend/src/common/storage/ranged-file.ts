import type { Readable } from 'node:stream';
import { HttpException, HttpStatus, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { parseByteRange, UNSATISFIABLE, type ByteRange } from './byte-range.js';

// A stored file the website may read in parts (videos, pictures).
export interface RangeableFile {
  size: number;
  mimeType: string;
  // Shown in Content-Disposition; never a path.
  fileName: string;
  open(range?: ByteRange): Promise<Readable>;
}

// Public files change only with their entry (a new upload gets a new id).
const PUBLIC_CACHE = 'public, max-age=3600';

/**
 * Answers GET (and HEAD) for a public file: the whole file (200), the part a
 * Range header asks for (206 Partial Content), or 416 when the range starts
 * past the end. Use it with `@Res({ passthrough: true })`.
 */
export async function rangedFileResponse(
  res: Response,
  rangeHeader: string | undefined,
  file: RangeableFile,
): Promise<StreamableFile> {
  res.setHeader('Accept-Ranges', 'bytes');
  const range = parseByteRange(rangeHeader, file.size);
  if (range === UNSATISFIABLE) {
    res.setHeader('Content-Range', `bytes */${file.size}`);
    throw new HttpException(
      'Range not satisfiable',
      HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
    );
  }
  const stream = await file.open(range);
  res.setHeader('Cache-Control', PUBLIC_CACHE);
  if (range) {
    res.status(HttpStatus.PARTIAL_CONTENT);
    res.setHeader(
      'Content-Range',
      `bytes ${range.start}-${range.end}/${file.size}`,
    );
  }
  return new StreamableFile(stream, {
    type: file.mimeType,
    length: range ? range.end - range.start + 1 : file.size,
    disposition: `inline; filename="${file.fileName}"`,
  });
}
