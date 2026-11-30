import { BadRequestException } from '@nestjs/common';
import {
  REVIEW_ATTACHMENTS_FIELD,
  REVIEW_ATTACHMENTS_MAX,
  REVIEW_VIDEOS_MAX,
} from './client-reviews.constants.js';

// A 400 in the shape of the validation pipe's errors, for the rules that
// depend on more than one field (or on the review as stored).
const invalid = (field: string, error: string, constraint: string) =>
  new BadRequestException({
    message: 'Validation failed',
    details: [{ field, errors: [error], constraints: [constraint] }],
  });

export const tooManyAttachments = () =>
  invalid(
    REVIEW_ATTACHMENTS_FIELD,
    `a review has at most ${REVIEW_ATTACHMENTS_MAX} attachments`,
    'arrayMaxSize',
  );

export const tooManyVideos = () =>
  invalid(
    REVIEW_ATTACHMENTS_FIELD,
    `a review has at most ${REVIEW_VIDEOS_MAX} video`,
    'videoMaxCount',
  );

export const videoRequired = () =>
  invalid(
    REVIEW_ATTACHMENTS_FIELD,
    'a VIDEO review needs its video (MP4, MOV or WEBM)',
    'videoRequired',
  );

export const videoNotAllowed = () =>
  invalid(
    REVIEW_ATTACHMENTS_FIELD,
    'only a VIDEO review can have a video',
    'videoNotAllowed',
  );

export const contentRequired = () =>
  invalid(
    'content',
    'content should not be empty unless reviewType is VIDEO',
    'isNotEmpty',
  );
