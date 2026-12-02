import { applyDecorators } from '@nestjs/common';
import {
  ApiProperty,
  ApiPropertyOptional,
  type ApiPropertyOptions,
} from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateBy,
  ValidateIf,
} from 'class-validator';
import {
  OptionalNotNull,
  ToBoolean,
  ToTrimmedList,
  Trim,
} from '../../../common/decorators/transform.decorators.js';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto.js';
import { UserRefDto } from '../../../common/dto/user-ref.dto.js';
import { BlogCategory } from '../../blog/blog.enums.js';
import { PersonNameField } from '../../users/dto/user.dto.js';
import {
  REVIEW_ATTACHMENTS_MAX,
  REVIEW_CONTENT_MAX,
  REVIEW_KEYWORD_MAX,
  REVIEW_KEYWORDS_MAX,
} from '../client-reviews.constants.js';
import { ClientReviewType } from '../client-reviews.enums.js';

const caseInsensitive = (keyword: unknown) =>
  typeof keyword === 'string' ? keyword.toLocaleLowerCase() : keyword;

const KEYWORDS_DOC: ApiPropertyOptions = {
  type: [String],
  maxItems: REVIEW_KEYWORDS_MAX,
  example: ['تأهيل', 'خشونة الركبة'],
  description: `0-${REVIEW_KEYWORDS_MAX} keywords, each at most ${REVIEW_KEYWORD_MAX} characters, unique ignoring case. Multipart: repeat the \`keywords\` field; one empty \`keywords\` field sends no keywords (clears them on PATCH).`,
};

// Each keyword trimmed; blank ones are dropped.
const KeywordsField = () =>
  applyDecorators(
    ApiPropertyOptional(KEYWORDS_DOC),
    OptionalNotNull(),
    ToTrimmedList({ dropEmpty: true }),
    IsArray(),
    ArrayMaxSize(REVIEW_KEYWORDS_MAX),
    IsString({ each: true }),
    IsNotEmpty({ each: true }),
    MaxLength(REVIEW_KEYWORD_MAX, { each: true }),
    ArrayUnique(caseInsensitive),
  );

// The text of a review: required, except on a VIDEO review (the PATCH rule
// is checked by the service against the review as it will be saved).
const NotEmptyUnlessVideo = () =>
  ValidateBy({
    name: 'isNotEmpty',
    validator: {
      validate: (value: unknown, args) =>
        (args?.object as { reviewType?: unknown } | undefined)?.reviewType ===
          ClientReviewType.VIDEO ||
        (typeof value === 'string' && value !== ''),
      defaultMessage: () =>
        '$property should not be empty unless reviewType is VIDEO',
    },
  });

// ---------- Inputs ----------

// Multipart form fields; the files are the repeated `attachments` field.
export class CreateClientReviewDto {
  @ApiProperty({ enum: ClientReviewType })
  @IsEnum(ClientReviewType)
  reviewType: ClientReviewType;

  @PersonNameField()
  clientName: string;

  // A video speaks for itself: its text is optional (a caption or summary).
  @ApiPropertyOptional({
    maxLength: REVIEW_CONTENT_MAX,
    description: 'Required unless reviewType is VIDEO',
  })
  @ValidateIf(
    (dto: CreateClientReviewDto) =>
      dto.reviewType !== ClientReviewType.VIDEO || dto.content !== undefined,
  )
  @Trim()
  @IsString()
  @MaxLength(REVIEW_CONTENT_MAX)
  @NotEmptyUnlessVideo()
  content?: string;

  @KeywordsField()
  keywords?: string[];

  @ApiPropertyOptional({
    default: false,
    description: 'Shown on the website (text, pictures and video)',
  })
  @OptionalNotNull()
  @ToBoolean()
  @IsBoolean()
  isPublished?: boolean;
}

// Only the fields sent change. New `attachments` files are added;
// `removeAttachmentIds` takes attachments off the review.
export class UpdateClientReviewDto {
  @ApiPropertyOptional({ enum: ClientReviewType })
  @OptionalNotNull()
  @IsEnum(ClientReviewType)
  reviewType?: ClientReviewType;

  @PersonNameField({ required: false })
  clientName?: string;

  @ApiPropertyOptional({
    maxLength: REVIEW_CONTENT_MAX,
    description:
      'Empty only on a VIDEO review (also after a reviewType change in this request)',
  })
  @OptionalNotNull()
  @Trim()
  @IsString()
  @MaxLength(REVIEW_CONTENT_MAX)
  content?: string;

  @KeywordsField()
  keywords?: string[];

  @ApiPropertyOptional()
  @OptionalNotNull()
  @ToBoolean()
  @IsBoolean()
  isPublished?: boolean;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    maxItems: REVIEW_ATTACHMENTS_MAX,
    description:
      'Attachments of this review to remove (repeat the field). An unknown id is a 404.',
  })
  @OptionalNotNull()
  @ToTrimmedList({ dropEmpty: true })
  @IsArray()
  @ArrayMaxSize(REVIEW_ATTACHMENTS_MAX)
  @IsUUID(undefined, { each: true })
  @ArrayUnique()
  removeAttachmentIds?: string[];
}

export class ListClientReviewsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    maxLength: 100,
    description:
      'Client name, text or keywords; ignores case and common Arabic spelling variants',
  })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: ClientReviewType })
  @IsOptional()
  @IsEnum(ClientReviewType)
  reviewType?: ClientReviewType;

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  isPublished?: boolean;
}

// A previous work: the same fields (`clientName` is its title) and a category.
export class CreatePreviousWorkDto extends CreateClientReviewDto {
  @ApiProperty({ enum: BlogCategory })
  @IsEnum(BlogCategory)
  category: BlogCategory;
}

export class UpdatePreviousWorkDto extends UpdateClientReviewDto {
  @ApiPropertyOptional({ enum: BlogCategory })
  @OptionalNotNull()
  @IsEnum(BlogCategory)
  category?: BlogCategory;
}

export class ListPreviousWorksQueryDto extends ListClientReviewsQueryDto {
  @ApiPropertyOptional({ enum: BlogCategory })
  @IsOptional()
  @IsEnum(BlogCategory)
  category?: BlogCategory;
}

// The website's lists: published entries only, newest first.
export class ListPublicClientReviewsQueryDto extends PaginationQueryDto {}

export class ListPublicPreviousWorksQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: BlogCategory })
  @IsOptional()
  @IsEnum(BlogCategory)
  category?: BlogCategory;
}

// ---------- Outputs ----------

// The file itself: GET /client-reviews/:id/attachments/:attachmentId. The
// video of a VIDEO review is one of them (mimeType video/...).
export class ClientReviewAttachmentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'رسالة المريض.png' })
  fileName: string;

  @ApiProperty({ example: 'image/png' })
  mimeType: string;

  @ApiProperty({ example: 182044 })
  sizeBytes: number;

  @ApiProperty({ example: '2026-11-23T12:00:00+02:00' })
  createdAt: string;
}

// A row of the list.
export class ClientReviewSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ClientReviewType })
  reviewType: ClientReviewType;

  @ApiProperty({ description: "The client's name; a previous work's title" })
  clientName: string;

  @ApiPropertyOptional({
    enum: BlogCategory,
    description: 'Previous works only',
  })
  category?: BlogCategory;

  @ApiProperty()
  content: string;

  @ApiProperty({ type: [String] })
  keywords: string[];

  @ApiProperty()
  isPublished: boolean;

  @ApiProperty({ example: 2 })
  attachmentCount: number;

  @ApiProperty({ type: UserRefDto })
  createdBy: UserRefDto;

  @ApiProperty({ example: '2026-11-23T12:00:00+02:00' })
  createdAt: string;

  @ApiProperty({ example: '2026-11-23T12:00:00+02:00' })
  updatedAt: string;
}

export class ClientReviewResponseDto extends ClientReviewSummaryDto {
  @ApiProperty({
    type: [ClientReviewAttachmentDto],
    description: 'Oldest first',
  })
  attachments: ClientReviewAttachmentDto[];
}

// ---------- Website ----------

// A picture or the video of a published entry, streamed by
// GET /public/{client-reviews|previous-works}/:id/files/:fileId.
export class PublicMediaDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'video/mp4' })
  mimeType: string;
}

// A published client review or previous work. PDFs stay private.
export class PublicClientReviewDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ClientReviewType })
  reviewType: ClientReviewType;

  @ApiProperty({ description: "The client's name; a previous work's title" })
  clientName: string;

  @ApiPropertyOptional({
    enum: BlogCategory,
    description: 'Previous works only',
  })
  category?: BlogCategory;

  @ApiProperty()
  content: string;

  @ApiProperty({ type: [String] })
  keywords: string[];

  @ApiProperty({
    type: PublicMediaDto,
    nullable: true,
    description: 'The video of a VIDEO entry',
  })
  video: PublicMediaDto | null;

  @ApiProperty({
    type: [PublicMediaDto],
    description:
      "Oldest first; the first is the card's picture (a video's poster)",
  })
  images: PublicMediaDto[];

  @ApiProperty({ example: '2026-11-23T12:00:00+02:00' })
  createdAt: string;

  @ApiProperty({ example: '2026-11-23T12:00:00+02:00' })
  updatedAt: string;
}
