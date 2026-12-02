// HTTP range requests (RFC 9110 section 14) for files streamed to the public:
// browsers fetch videos in parts to seek, and Safari plays a video only from
// a server that answers them with 206 Partial Content.

// Inclusive, as in Content-Range and fs.createReadStream.
export interface ByteRange {
  start: number;
  end: number;
}

/** "Not satisfiable": the range starts past the end of the file (416). */
export const UNSATISFIABLE = 'unsatisfiable';

const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/;

/**
 * The part of a `size`-byte file a Range header asks for. undefined: send the
 * whole file, which RFC 9110 allows for anything we don't serve in parts (no
 * header, another unit, several ranges, a malformed value).
 */
export function parseByteRange(
  header: string | undefined,
  size: number,
): ByteRange | typeof UNSATISFIABLE | undefined {
  const match = header?.trim().match(SINGLE_RANGE);
  if (!match) return undefined;
  const [, first, last] = match;
  if (first === '' && last === '') return undefined;

  // "bytes=-500": the last 500 bytes.
  if (first === '') {
    const suffix = Number(last);
    if (suffix === 0 || size === 0) return UNSATISFIABLE;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(first);
  // "bytes=10-5" is malformed; "bytes=1000-" on a shorter file is not.
  if (last !== '' && Number(last) < start) return undefined;
  if (start >= size) return UNSATISFIABLE;
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  return { start, end };
}
