import { UserRefDto } from '../../common/dto/user-ref.dto.js';
import type {
  ClientReviewAttachmentDto,
  ClientReviewResponseDto,
  ClientReviewSummaryDto,
  PublicClientReviewDto,
} from './dto/client-review.dto.js';
import type { ClientReviewAttachment } from './entities/client-review-attachment.entity.js';
import type { ClientReview } from './entities/client-review.entity.js';

type ToIso = (instant: Date) => string;

const isVideoMime = (mimeType: string) => mimeType.startsWith('video/');
const isImageMime = (mimeType: string) => mimeType.startsWith('image/');

export function toClientReviewAttachment(
  attachment: ClientReviewAttachment,
  toIso: ToIso,
): ClientReviewAttachmentDto {
  return {
    id: attachment.id,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    createdAt: toIso(attachment.createdAt),
  };
}

// Requires `createdBy` loaded.
export function toClientReviewSummary(
  review: ClientReview,
  attachmentCount: number,
  toIso: ToIso,
): ClientReviewSummaryDto {
  return {
    id: review.id,
    reviewType: review.reviewType,
    clientName: review.clientName,
    ...(review.category !== null && { category: review.category }),
    content: review.content,
    keywords: review.keywords,
    isPublished: review.isPublished,
    attachmentCount,
    createdBy: UserRefDto.fromEntity(review.createdBy),
    createdAt: toIso(review.createdAt),
    updatedAt: toIso(review.updatedAt),
  };
}

// Requires `createdBy` loaded; `attachments` are the active ones.
export function toClientReview(
  review: ClientReview,
  attachments: ClientReviewAttachment[],
  toIso: ToIso,
): ClientReviewResponseDto {
  return {
    ...toClientReviewSummary(review, attachments.length, toIso),
    attachments: attachments.map((a) => toClientReviewAttachment(a, toIso)),
  };
}

// `attachments` are the active ones, oldest first. Only pictures and the
// video go to the website: PDFs stay with the OWNER.
export function toPublicClientReview(
  review: ClientReview,
  attachments: ClientReviewAttachment[],
  toIso: ToIso,
): PublicClientReviewDto {
  const media = (a: ClientReviewAttachment) => ({
    id: a.id,
    mimeType: a.mimeType,
  });
  const video = attachments.find((a) => isVideoMime(a.mimeType));
  return {
    id: review.id,
    reviewType: review.reviewType,
    clientName: review.clientName,
    ...(review.category !== null && { category: review.category }),
    content: review.content,
    keywords: review.keywords,
    video: video ? media(video) : null,
    images: attachments.filter((a) => isImageMime(a.mimeType)).map(media),
    createdAt: toIso(review.createdAt),
    updatedAt: toIso(review.updatedAt),
  };
}
