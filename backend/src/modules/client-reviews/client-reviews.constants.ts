import { WEBSITE_UPLOAD_PREFIXES } from '../../common/storage/file-storage.service.js';
import { ClientReviewSection } from './client-reviews.enums.js';

// Limits of a client review (DTO validation; the keyword count is also a CHECK).
export const REVIEW_CONTENT_MAX = 5_000;
export const REVIEW_KEYWORDS_MAX = 20;
export const REVIEW_KEYWORD_MAX = 50;
// Active attachments per review, the video included. Pictures and PDFs: JPG,
// PNG, WEBP or PDF, at most MAX_UPLOAD_BYTES each (the shared upload rule).
export const REVIEW_ATTACHMENTS_MAX = 10;
// A VIDEO review has exactly one video (MP4, MOV or WEBM); other types none.
// Also a partial unique index on the attachments.
export const REVIEW_VIDEOS_MAX = 1;
export const REVIEW_VIDEO_MAX_BYTES = 200 * 1024 * 1024;
// The multipart file field (repeat it once per file).
export const REVIEW_ATTACHMENTS_FIELD = 'attachments';
// Where each section's uploaded files are stored (FileStorage prefixes, also
// swept for orphans). The legacy website's files keep their older
// 'client-reviews/' keys.
export const REVIEW_STORAGE_PREFIXES: Record<ClientReviewSection, string> = {
  [ClientReviewSection.CLIENT_REVIEW]: WEBSITE_UPLOAD_PREFIXES.review,
  [ClientReviewSection.PREVIOUS_WORK]: WEBSITE_UPLOAD_PREFIXES.work,
};
// A stored display name, after cleaning.
export const REVIEW_FILE_NAME_MAX = 200;
