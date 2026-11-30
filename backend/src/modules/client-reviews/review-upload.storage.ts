import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { HttpStatus, PayloadTooLargeException } from '@nestjs/common';
import type { Request } from 'express';
import type { StorageEngine } from 'multer';
import {
  AppException,
  ErrorCode,
  unprocessable,
} from '../../common/errors/app.exception.js';
import type { FileStorage } from '../../common/storage/file-storage.service.js';
import {
  checkFileType,
  claimsVideo,
  DOCUMENT_AND_VIDEO_TYPES,
  FILE_SIGNATURE_BYTES,
  isVideo,
  MAX_UPLOAD_BYTES,
  type DetectedType,
} from '../../common/storage/file-type.util.js';
import {
  REVIEW_STORAGE_PREFIX,
  REVIEW_VIDEO_MAX_BYTES,
  REVIEW_VIDEOS_MAX,
} from './client-reviews.constants.js';
import { tooManyVideos } from './client-reviews.errors.js';

// What the engine adds to each multer file of a review upload.
export interface StoredReviewUpload {
  key: string;
  type: DetectedType;
  size: number;
}

// A received file as the route sees it (multer's fields plus the above).
export interface ReviewUploadFile extends StoredReviewUpload {
  originalname: string;
}

interface IncomingFile {
  originalname: string;
  mimetype: string;
  stream: Readable;
}

type HandleFileCallback = (
  error?: unknown,
  info?: Partial<StoredReviewUpload>,
) => void;

const videoTooLarge = () =>
  new AppException(
    HttpStatus.PAYLOAD_TOO_LARGE,
    ErrorCode.VIDEO_TOO_LARGE,
    `A video is at most ${REVIEW_VIDEO_MAX_BYTES / (1024 * 1024)} MB`,
  );

// Same answer as the other upload endpoints give above MAX_UPLOAD_BYTES.
const fileTooLarge = () => new PayloadTooLargeException('File too large');

/**
 * Multer storage for client review uploads: each file is streamed straight
 * to FileStorage, so a 200 MB video never sits in memory. The first bytes
 * decide what the file is (magic bytes, as everywhere): a JPG, PNG, WEBP or
 * PDF of at most MAX_UPLOAD_BYTES, or an MP4, MOV or WEBM video of at most
 * REVIEW_VIDEO_MAX_BYTES (one per request). A refused file stops the upload
 * at once (422, 413 or 400) and leaves nothing behind; multer then removes
 * the files already written for the request through `_removeFile`.
 */
export class ReviewUploadStorage implements StorageEngine {
  private readonly videos = new WeakMap<Request, number>();

  constructor(private readonly storage: FileStorage) {}

  _handleFile(
    req: Request,
    file: IncomingFile,
    callback: HandleFileCallback,
  ): void {
    this.store(req, file).then(
      (info) => callback(null, info),
      (error: unknown) => callback(error),
    );
  }

  _removeFile(
    _req: Request,
    file: Partial<StoredReviewUpload>,
    callback: (error: Error | null) => void,
  ): void {
    // A file whose write failed was removed by `store` and has no key.
    if (!file.key) return callback(null);
    void this.storage.discard(file.key).then(() => callback(null));
  }

  private async store(
    req: Request,
    file: IncomingFile,
  ): Promise<StoredReviewUpload> {
    const chunks = file.stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
    const head: Buffer[] = [];
    let headLength = 0;
    while (headLength < FILE_SIGNATURE_BYTES) {
      const next = await chunks.next();
      if (next.done) break;
      head.push(next.value);
      headLength += next.value.length;
    }

    const type = this.typeOf(Buffer.concat(head), file);
    const video = isVideo(type);
    if (video) {
      const count = (this.videos.get(req) ?? 0) + 1;
      if (count > REVIEW_VIDEOS_MAX) throw tooManyVideos();
      this.videos.set(req, count);
    }
    const limit = video ? REVIEW_VIDEO_MAX_BYTES : MAX_UPLOAD_BYTES;

    let size = 0;
    const counted = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) throw video ? videoTooLarge() : fileTooLarge();
      return chunk;
    };
    async function* everything(): AsyncGenerator<Buffer> {
      for (const chunk of head) yield counted(chunk);
      for (
        let next = await chunks.next();
        !next.done;
        next = await chunks.next()
      ) {
        yield counted(next.value);
      }
    }

    const key = `${REVIEW_STORAGE_PREFIX}${randomUUID()}.${type.extension}`;
    await this.storage.putStream(key, everything());
    return { key, type, size };
  }

  // A file sent as a video that isn't one browsers play gets its own code,
  // so the UI can say which videos are accepted.
  private typeOf(head: Buffer, file: IncomingFile): DetectedType {
    try {
      return checkFileType(head, file.originalname, DOCUMENT_AND_VIDEO_TYPES);
    } catch (error) {
      if (claimsVideo(file.originalname, file.mimetype)) {
        throw unprocessable(
          ErrorCode.UNSUPPORTED_VIDEO_TYPE,
          'Only MP4, MOV or WEBM videos are accepted',
        );
      }
      throw error;
    }
  }
}
