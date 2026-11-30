import { BadRequestException } from '@nestjs/common';
import { ErrorCode, unprocessable } from '../errors/app.exception.js';

// Detects an uploaded file's real type from its first bytes ("magic bytes"):
// the client's file name and Content-Type are not trusted.

// Upload limit for every picture or PDF (FileInterceptor answers 413 above
// it). Videos have their own, larger limit where they are accepted.
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

// The parts of a multer memory-storage file we use.
export interface UploadedFileData {
  originalname: string;
  size: number;
  buffer: Buffer;
}

const TYPES = {
  jpg: { mimeType: 'image/jpeg', names: ['jpg', 'jpeg'] },
  png: { mimeType: 'image/png', names: ['png'] },
  webp: { mimeType: 'image/webp', names: ['webp'] },
  pdf: { mimeType: 'application/pdf', names: ['pdf'] },
  mp4: { mimeType: 'video/mp4', names: ['mp4', 'm4v'] },
  mov: { mimeType: 'video/quicktime', names: ['mov', 'qt'] },
  webm: { mimeType: 'video/webm', names: ['webm'] },
} as const;

export type FileExtension = keyof typeof TYPES;

// Pictures and PDFs: what an upload accepts unless the endpoint says otherwise.
const DOCUMENT_TYPES: readonly FileExtension[] = ['jpg', 'png', 'webp', 'pdf'];
// Pictures shown on the website (blog covers): no PDF.
export const IMAGE_TYPES: readonly FileExtension[] = ['jpg', 'png', 'webp'];
// Videos browsers can play (client reviews only).
export const VIDEO_TYPES: readonly FileExtension[] = ['mp4', 'mov', 'webm'];
export const DOCUMENT_AND_VIDEO_TYPES: readonly FileExtension[] = [
  ...DOCUMENT_TYPES,
  ...VIDEO_TYPES,
];

// How many leading bytes detectFileType needs to recognize every type.
export const FILE_SIGNATURE_BYTES = 64;

// ['jpg', 'png', 'pdf'] -> "JPG, PNG or PDF"
const typeList = (types: readonly FileExtension[]) =>
  types
    .map((type) => type.toUpperCase())
    .join(', ')
    .replace(/, ([^,]+)$/, ' or $1');

export interface DetectedType {
  extension: FileExtension;
  mimeType: string;
}

export const isVideo = (type: DetectedType): boolean =>
  VIDEO_TYPES.includes(type.extension);

const startsWith = (buffer: Buffer, bytes: number[], offset = 0) =>
  buffer.length >= offset + bytes.length &&
  bytes.every((byte, i) => buffer[offset + i] === byte);

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

// Major brands of the ISO media files phones, cameras and messaging apps
// record (an "ftyp" box at offset 4). Image (HEIC, AVIF) and audio-only (M4A)
// brands are not videos.
const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'M4VH',
  'M4VP',
  'dash',
  'mmp4',
  'MSNV',
  'XAVC',
]);
const QUICKTIME_BRAND = 'qt  ';

function detectExtension(buffer: Buffer): FileExtension | null {
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'png';
  }
  if (
    startsWith(buffer, ascii('RIFF')) &&
    startsWith(buffer, ascii('WEBP'), 8)
  ) {
    return 'webp';
  }
  if (startsWith(buffer, ascii('%PDF-'))) return 'pdf';
  if (startsWith(buffer, ascii('ftyp'), 4) && buffer.length >= 12) {
    const brand = buffer.toString('latin1', 8, 12);
    if (brand === QUICKTIME_BRAND) return 'mov';
    if (MP4_BRANDS.has(brand)) return 'mp4';
    return null;
  }
  // EBML (Matroska); only its WebM profile, which browsers play.
  if (
    startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3]) &&
    buffer.subarray(0, FILE_SIGNATURE_BYTES).includes('webm', 0, 'latin1')
  ) {
    return 'webm';
  }
  return null;
}

export function detectFileType(buffer: Buffer): DetectedType | null {
  const extension = detectExtension(buffer);
  return extension && { extension, mimeType: TYPES[extension].mimeType };
}

// The name's extension (if any) must agree with the detected content.
export function extensionMatches(
  fileName: string,
  detected: DetectedType,
): boolean {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return true;
  const name = fileName.slice(dot + 1).toLowerCase();
  return (TYPES[detected.extension].names as readonly string[]).includes(name);
}

// A file that says it is a video (by its name or its declared type).
export function claimsVideo(fileName: string, declaredType?: string): boolean {
  if (declaredType?.toLowerCase().startsWith('video/')) return true;
  const dot = fileName.lastIndexOf('.');
  const name = dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
  return VIDEO_TYPES.some((type) =>
    (TYPES[type].names as readonly string[]).includes(name),
  );
}

/**
 * The type of a file from its first bytes (at least FILE_SIGNATURE_BYTES when
 * the file is that long): it must be one of the `accepted` types and its name
 * must agree with its content, else 422 UNSUPPORTED_FILE_TYPE.
 */
export function checkFileType(
  head: Buffer,
  fileName: string,
  accepted: readonly FileExtension[] = DOCUMENT_TYPES,
): DetectedType {
  const detected = detectFileType(head);
  if (
    !detected ||
    !accepted.includes(detected.extension) ||
    !extensionMatches(fileName, detected)
  ) {
    throw unprocessable(
      ErrorCode.UNSUPPORTED_FILE_TYPE,
      `Only ${typeList(accepted)} files are accepted`,
    );
  }
  return detected;
}

/**
 * The upload rule shared by every endpoint: a file must be present (400) and
 * be a real JPG, PNG, WEBP or PDF (or only the `accepted` types) whose name
 * agrees with its content (422).
 */
export function checkUpload(
  file: UploadedFileData | undefined,
  accepted: readonly FileExtension[] = DOCUMENT_TYPES,
): {
  file: UploadedFileData;
  type: DetectedType;
} {
  if (!file) throw new BadRequestException('A file is required (field "file")');
  return {
    file,
    type: checkFileType(file.buffer, file.originalname, accepted),
  };
}

// Mime type of a stored file, from the extension we gave its key.
export function mimeTypeOf(extension: string): string {
  return (
    TYPES[extension as FileExtension]?.mimeType ?? 'application/octet-stream'
  );
}
