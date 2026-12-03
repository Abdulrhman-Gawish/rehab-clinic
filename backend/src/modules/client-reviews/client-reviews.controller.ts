import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Auth } from '../../common/decorators/api-auth.decorator.js';
import { CurrentActor } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ThrottlePublic } from '../../common/decorators/throttle.decorators.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import {
  PaginatedResponse,
  type Paginated,
} from '../../common/dto/pagination.dto.js';
import { UserRole } from '../../common/enums/user-role.enum.js';
import type { Actor } from '../../common/interfaces/authenticated-request.interface.js';
import { rangedFileResponse } from '../../common/storage/ranged-file.js';
import { BlogCategory } from '../blog/blog.enums.js';
import {
  REVIEW_ATTACHMENTS_FIELD,
  REVIEW_ATTACHMENTS_MAX,
  REVIEW_CONTENT_MAX,
  REVIEW_KEYWORDS_MAX,
} from './client-reviews.constants.js';
import {
  ClientReviewSection,
  ClientReviewType,
} from './client-reviews.enums.js';
import { ClientReviewsService } from './client-reviews.service.js';
import {
  ClientReviewResponseDto,
  ClientReviewSummaryDto,
  CreateClientReviewDto,
  CreatePreviousWorkDto,
  ListClientReviewsQueryDto,
  ListPreviousWorksQueryDto,
  ListPublicClientReviewsQueryDto,
  ListPublicPreviousWorksQueryDto,
  PublicClientReviewDto,
  UpdateClientReviewDto,
  UpdatePreviousWorkDto,
} from './dto/client-review.dto.js';
import {
  UploadSection,
  type ReviewUploadFile,
} from './review-upload.storage.js';

// Guards run before interceptors: a non-OWNER gets 403 before any file is
// read. The files stream to disk through the module's ReviewUploadStorage,
// which also enforces the per-file size limits (5 MB, a video 200 MB), into
// the section's folder (reviews/ or works/).
// Browsers send UTF-8 file names (Arabic ones too); busboy would read them
// as latin1 by default.
const AttachmentsUpload = (section: ClientReviewSection) =>
  UseInterceptors(
    new UploadSection(section),
    FilesInterceptor(REVIEW_ATTACHMENTS_FIELD, REVIEW_ATTACHMENTS_MAX, {
      limits: { files: REVIEW_ATTACHMENTS_MAX },
      defParamCharset: 'utf8',
    }),
  );

// The multipart body for Swagger ("Try it out" can send the files).
const multipartSchema = (
  required: string[],
  { update = false, category = false } = {},
) => ({
  schema: {
    type: 'object',
    required,
    properties: {
      [REVIEW_ATTACHMENTS_FIELD]: {
        type: 'array',
        items: { type: 'string', format: 'binary' },
        maxItems: REVIEW_ATTACHMENTS_MAX,
        description: `JPG, PNG, WEBP or PDF (5 MB each), and for a VIDEO entry its one MP4, MOV or WEBM video (200 MB); at most ${REVIEW_ATTACHMENTS_MAX} per entry`,
      },
      reviewType: { type: 'string', enum: Object.values(ClientReviewType) },
      clientName: {
        type: 'string',
        minLength: 2,
        maxLength: 120,
        ...(category && { description: "The work's title" }),
      },
      ...(category && {
        category: { type: 'string', enum: Object.values(BlogCategory) },
      }),
      content: {
        type: 'string',
        maxLength: REVIEW_CONTENT_MAX,
        description: 'Required unless reviewType is VIDEO',
      },
      keywords: {
        type: 'array',
        items: { type: 'string' },
        maxItems: REVIEW_KEYWORDS_MAX,
      },
      isPublished: { type: 'boolean' },
      ...(update && {
        removeAttachmentIds: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
        },
      }),
    },
  },
});

const ATTACHMENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'video/mp4',
  'video/quicktime',
  'video/webm',
];

// Client reviews (testimonials): the OWNER only, on every route (attachment
// files included). RECEPTIONIST and DOCTOR get 403, no token 401.
@ApiTags('Client reviews')
@Controller('client-reviews')
@Auth(UserRole.OWNER)
@ApiBadRequestResponse({ type: ErrorResponseDto })
export class ClientReviewsController {
  private readonly section = ClientReviewSection.CLIENT_REVIEW;

  constructor(private readonly reviews: ClientReviewsService) {}

  @Post()
  @AttachmentsUpload(ClientReviewSection.CLIENT_REVIEW)
  @ApiOperation({
    summary: 'Add a review (multipart: fields + `attachments` files)',
    description:
      'Every file is checked from its content (magic bytes) as it arrives; a refused one stops the upload and nothing is kept. A VIDEO review needs exactly one video; other types take none.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(multipartSchema(['reviewType', 'clientName', 'content']))
  @ApiCreatedResponse({ type: ClientReviewResponseDto })
  @ApiPayloadTooLargeResponse({
    type: ErrorResponseDto,
    description: 'A picture or PDF above 5 MB; VIDEO_TOO_LARGE above 200 MB',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'UNSUPPORTED_FILE_TYPE, UNSUPPORTED_VIDEO_TYPE',
  })
  create(
    @Body() dto: CreateClientReviewDto,
    @UploadedFiles() files: ReviewUploadFile[] | undefined,
    @CurrentActor() actor: Actor,
  ): Promise<ClientReviewResponseDto> {
    return this.reviews.create(this.section, dto, files ?? [], actor);
  }

  @Get()
  @ApiOperation({
    summary: 'Reviews, newest first (search, type and published filters)',
  })
  @ApiOkResponse({ type: PaginatedResponse(ClientReviewSummaryDto) })
  findAll(
    @Query() query: ListClientReviewsQueryDto,
  ): Promise<Paginated<ClientReviewSummaryDto>> {
    return this.reviews.findAll(this.section, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: ClientReviewResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientReviewResponseDto> {
    return this.reviews.findOne(this.section, id);
  }

  @Patch(':id')
  @AttachmentsUpload(ClientReviewSection.CLIENT_REVIEW)
  @ApiOperation({
    summary: 'Edit a review (multipart or JSON; only the fields sent change)',
    description:
      'New `attachments` files are added; `removeAttachmentIds` takes attachments off the review. One request, one transaction.',
  })
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody(multipartSchema([], { update: true }))
  @ApiOkResponse({ type: ClientReviewResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiPayloadTooLargeResponse({
    type: ErrorResponseDto,
    description: 'A picture or PDF above 5 MB; VIDEO_TOO_LARGE above 200 MB',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'UNSUPPORTED_FILE_TYPE, UNSUPPORTED_VIDEO_TYPE',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClientReviewDto,
    @UploadedFiles() files: ReviewUploadFile[] | undefined,
    @CurrentActor() actor: Actor,
  ): Promise<ClientReviewResponseDto> {
    return this.reviews.update(this.section, id, dto, files ?? [], actor);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete for good (404 afterwards)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    return this.reviews.remove(this.section, id, actor);
  }

  @Get(':id/attachments/:attachmentId')
  @ApiOperation({ summary: 'An attachment file (any of them, PDFs too)' })
  @ApiProduces(...ATTACHMENT_TYPES)
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  async attachment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ): Promise<StreamableFile> {
    const file = await this.reviews.attachmentFile(
      this.section,
      id,
      attachmentId,
    );
    return new StreamableFile(file.stream, {
      type: file.mimeType,
      length: file.size,
      disposition: file.disposition,
    });
  }
}

// Previous works ("سابقة أعمالنا"): the same rules and files as client
// reviews, plus a category. The OWNER only, on every route.
@ApiTags('Previous works')
@Controller('previous-works')
@Auth(UserRole.OWNER)
@ApiBadRequestResponse({ type: ErrorResponseDto })
export class PreviousWorksController {
  private readonly section = ClientReviewSection.PREVIOUS_WORK;

  constructor(private readonly reviews: ClientReviewsService) {}

  @Post()
  @AttachmentsUpload(ClientReviewSection.PREVIOUS_WORK)
  @ApiOperation({
    summary: 'Add a previous work (multipart: fields + `attachments` files)',
    description:
      '`clientName` is the title. Files are checked as for client reviews; a VIDEO work needs exactly one video.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(
    multipartSchema(['reviewType', 'clientName', 'category', 'content'], {
      category: true,
    }),
  )
  @ApiCreatedResponse({ type: ClientReviewResponseDto })
  @ApiPayloadTooLargeResponse({ type: ErrorResponseDto })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'UNSUPPORTED_FILE_TYPE, UNSUPPORTED_VIDEO_TYPE',
  })
  create(
    @Body() dto: CreatePreviousWorkDto,
    @UploadedFiles() files: ReviewUploadFile[] | undefined,
    @CurrentActor() actor: Actor,
  ): Promise<ClientReviewResponseDto> {
    return this.reviews.create(this.section, dto, files ?? [], actor);
  }

  @Get()
  @ApiOperation({
    summary: 'Previous works, newest first (search and filters)',
  })
  @ApiOkResponse({ type: PaginatedResponse(ClientReviewSummaryDto) })
  findAll(
    @Query() query: ListPreviousWorksQueryDto,
  ): Promise<Paginated<ClientReviewSummaryDto>> {
    return this.reviews.findAll(this.section, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: ClientReviewResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientReviewResponseDto> {
    return this.reviews.findOne(this.section, id);
  }

  @Patch(':id')
  @AttachmentsUpload(ClientReviewSection.PREVIOUS_WORK)
  @ApiOperation({
    summary: 'Edit a previous work (multipart or JSON; only the fields sent)',
  })
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody(multipartSchema([], { update: true, category: true }))
  @ApiOkResponse({ type: ClientReviewResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiPayloadTooLargeResponse({ type: ErrorResponseDto })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'UNSUPPORTED_FILE_TYPE, UNSUPPORTED_VIDEO_TYPE',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePreviousWorkDto,
    @UploadedFiles() files: ReviewUploadFile[] | undefined,
    @CurrentActor() actor: Actor,
  ): Promise<ClientReviewResponseDto> {
    return this.reviews.update(this.section, id, dto, files ?? [], actor);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete for good (404 afterwards)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    return this.reviews.remove(this.section, id, actor);
  }

  @Get(':id/attachments/:attachmentId')
  @ApiOperation({ summary: 'An attachment file (any of them, PDFs too)' })
  @ApiProduces(...ATTACHMENT_TYPES)
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  async attachment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ): Promise<StreamableFile> {
    const file = await this.reviews.attachmentFile(
      this.section,
      id,
      attachmentId,
    );
    return new StreamableFile(file.stream, {
      type: file.mimeType,
      length: file.size,
      disposition: file.disposition,
    });
  }
}

const PUBLIC_MEDIA_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/quicktime',
  'video/webm',
];

// Media is fetched with the default rate limit (not the stricter public
// one): a list page loads one picture per card, and a video player asks for
// the file in several parts.
const PublicFileDocs = () =>
  applyDecorators(
    ApiOperation({
      summary: 'A picture or the video (Range requests answered with 206)',
    }),
    ApiProduces(...PUBLIC_MEDIA_TYPES),
    ApiOkResponse({ schema: { type: 'string', format: 'binary' } }),
    ApiResponse({
      status: HttpStatus.PARTIAL_CONTENT,
      description: 'The part a Range header asked for',
    }),
    ApiNotFoundResponse({ type: ErrorResponseDto }),
  );

// The website: published client reviews, no login.
@ApiTags('Public')
@Controller('public/client-reviews')
@Public()
export class PublicClientReviewsController {
  private readonly section = ClientReviewSection.CLIENT_REVIEW;

  constructor(private readonly reviews: ClientReviewsService) {}

  @Get()
  @ThrottlePublic()
  @ApiOperation({ summary: 'Published client reviews, newest first' })
  @ApiOkResponse({ type: PaginatedResponse(PublicClientReviewDto) })
  findAll(
    @Query() query: ListPublicClientReviewsQueryDto,
  ): Promise<Paginated<PublicClientReviewDto>> {
    return this.reviews.findPublic(this.section, query);
  }

  @Get(':id')
  @ThrottlePublic()
  @ApiOkResponse({ type: PublicClientReviewDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PublicClientReviewDto> {
    return this.reviews.findPublicOne(this.section, id);
  }

  @Get(':id/files/:fileId')
  @PublicFileDocs()
  async file(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Headers('range') range: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.reviews.publicFile(this.section, id, fileId);
    return rangedFileResponse(res, range, file);
  }
}

// The website: published previous works, no login.
@ApiTags('Public')
@Controller('public/previous-works')
@Public()
export class PublicPreviousWorksController {
  private readonly section = ClientReviewSection.PREVIOUS_WORK;

  constructor(private readonly reviews: ClientReviewsService) {}

  @Get()
  @ThrottlePublic()
  @ApiOperation({ summary: 'Published previous works, newest first' })
  @ApiOkResponse({ type: PaginatedResponse(PublicClientReviewDto) })
  findAll(
    @Query() query: ListPublicPreviousWorksQueryDto,
  ): Promise<Paginated<PublicClientReviewDto>> {
    return this.reviews.findPublic(this.section, query);
  }

  @Get(':id')
  @ThrottlePublic()
  @ApiOkResponse({ type: PublicClientReviewDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PublicClientReviewDto> {
    return this.reviews.findPublicOne(this.section, id);
  }

  @Get(':id/files/:fileId')
  @PublicFileDocs()
  async file(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Headers('range') range: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.reviews.publicFile(this.section, id, fileId);
    return rangedFileResponse(res, range, file);
  }
}
