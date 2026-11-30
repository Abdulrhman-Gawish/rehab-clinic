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
// Stored files live under this FileStorage prefix (see the orphan sweep).
export const REVIEW_STORAGE_PREFIX = 'client-reviews/';
// A stored display name, after cleaning.
export const REVIEW_FILE_NAME_MAX = 200;
