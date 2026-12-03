import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import {
  toPaginated,
  type Paginated,
} from '../../common/dto/pagination.dto.js';
import type { Actor } from '../../common/interfaces/authenticated-request.interface.js';
import {
  FileStorage,
  type StoredFile,
} from '../../common/storage/file-storage.service.js';
import type { DetectedType } from '../../common/storage/file-type.util.js';
import type { RangeableFile } from '../../common/storage/ranged-file.js';
import { ClinicTimeService } from '../../common/time/clinic-time.service.js';
import { escapeLike } from '../../common/utils/sql.util.js';
import type { AuditValues } from '../audit/entities/audit-log.entity.js';
import { diffValues, pickValues } from '../audit/audit-diff.util.js';
import { AuditAction, AuditEntityType } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import type { BlogCategory } from '../blog/blog.enums.js';
import { PATIENT_NAME_SEARCH_KEY } from '../patients/entities/patient.entity.js';
import {
  cleanAttachmentName,
  contentDisposition,
} from './attachment-file-name.js';
import {
  REVIEW_ATTACHMENTS_MAX,
  REVIEW_VIDEOS_MAX,
} from './client-reviews.constants.js';
import {
  ClientReviewSection,
  ClientReviewType,
} from './client-reviews.enums.js';
import {
  contentRequired,
  tooManyAttachments,
  tooManyVideos,
  videoNotAllowed,
  videoRequired,
} from './client-reviews.errors.js';
import {
  toClientReview,
  toClientReviewSummary,
  toPublicClientReview,
} from './client-reviews.mapper.js';
import type {
  ClientReviewResponseDto,
  ClientReviewSummaryDto,
  CreateClientReviewDto,
  ListClientReviewsQueryDto,
  ListPublicPreviousWorksQueryDto,
  PublicClientReviewDto,
  UpdateClientReviewDto,
} from './dto/client-review.dto.js';
import { ClientReviewAttachment } from './entities/client-review-attachment.entity.js';
import { ClientReview } from './entities/client-review.entity.js';
import type { ReviewUploadFile } from './review-upload.storage.js';

// Audited with their old and new values (like blog posts); attachments by
// file name (attachmentsAdded / attachmentsRemoved).
const REVIEW_AUDIT_FIELDS = [
  'reviewType',
  'clientName',
  'content',
  'keywords',
  'isPublished',
] as const satisfies readonly (keyof ClientReview)[];

// What differs between the two sections: the audit entries, the 404 message
// and the category (previous works only).
const SECTIONS = {
  [ClientReviewSection.CLIENT_REVIEW]: {
    notFound: 'Client review not found',
    entityType: AuditEntityType.CLIENT_REVIEW,
    created: AuditAction.CLIENT_REVIEW_CREATED,
    updated: AuditAction.CLIENT_REVIEW_UPDATED,
    deleted: AuditAction.CLIENT_REVIEW_DELETED,
    auditFields: REVIEW_AUDIT_FIELDS,
  },
  [ClientReviewSection.PREVIOUS_WORK]: {
    notFound: 'Previous work not found',
    entityType: AuditEntityType.PREVIOUS_WORK,
    created: AuditAction.PREVIOUS_WORK_CREATED,
    updated: AuditAction.PREVIOUS_WORK_UPDATED,
    deleted: AuditAction.PREVIOUS_WORK_DELETED,
    auditFields: [...REVIEW_AUDIT_FIELDS, 'category'],
  },
} satisfies Record<
  ClientReviewSection,
  {
    notFound: string;
    entityType: AuditEntityType;
    created: AuditAction;
    updated: AuditAction;
    deleted: AuditAction;
    auditFields: readonly (keyof ClientReview)[];
  }
>;

// A previous work's input also has its category.
type CreateInput = CreateClientReviewDto & { category?: BlogCategory };
type UpdateInput = UpdateClientReviewDto & { category?: BlogCategory };

export interface ReviewAttachmentFile extends StoredFile {
  mimeType: string;
  disposition: string;
}

interface StoredUpload {
  key: string;
  type: DetectedType;
  fileName: string;
  sizeBytes: number;
}

const isVideoMime = (mimeType: string) => mimeType.startsWith('video/');
// What the website may stream: pictures and the video, never a PDF.
const isPublicMime = (mimeType: string) =>
  isVideoMime(mimeType) || mimeType.startsWith('image/');

/**
 * The rules between the type, the text and the files of a review as it will
 * be saved: a VIDEO review has exactly one video and may have no text; the
 * other types need text and take no video. Pictures and PDFs go with any type.
 */
function checkReview(
  reviewType: ClientReviewType,
  content: string,
  attachmentCount: number,
  videoCount: number,
): void {
  if (attachmentCount > REVIEW_ATTACHMENTS_MAX) throw tooManyAttachments();
  if (videoCount > REVIEW_VIDEOS_MAX) throw tooManyVideos();
  if (reviewType === ClientReviewType.VIDEO) {
    if (videoCount === 0) throw videoRequired();
  } else {
    if (videoCount > 0) throw videoNotAllowed();
    if (!content) throw contentRequired();
  }
}

/**
 * Client reviews (testimonials) and previous works: written by the OWNER
 * only; the website reads the published ones (GET only). Every method works
 * within one section: an entry of the other section is a 404. An entry is
 * written with its attachments in one request; PATCH changes the fields
 * sent, adds new files and removes attachments by id. DELETE and removed
 * attachments are soft (deleted_at): the rows stay, the API answers 404 for
 * them, and their files are deleted from disk once the change is committed.
 * Files arrive already stored (ReviewUploadStorage checked
 * their content and size): JPG, PNG, WEBP or PDF of 5 MB, or one MP4, MOV or
 * WEBM video of 200 MB; at most 10 per entry. Whatever fails after that
 * discards the request's files, so a refused request leaves nothing behind.
 */
@Injectable()
export class ClientReviewsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storage: FileStorage,
    private readonly auditService: AuditService,
    private readonly time: ClinicTimeService,
  ) {}

  async create(
    section: ClientReviewSection,
    dto: CreateInput,
    files: ReviewUploadFile[],
    actor: Actor,
  ): Promise<ClientReviewResponseDto> {
    const rules = SECTIONS[section];
    const stored = this.received(files);
    const content = dto.content ?? '';
    const id = await this.dataSource
      .transaction(async (manager) => {
        checkReview(
          dto.reviewType,
          content,
          stored.length,
          stored.filter((file) => isVideoMime(file.type.mimeType)).length,
        );
        const repository = manager.getRepository(ClientReview);
        const review = await repository.save(
          repository.create({
            section,
            reviewType: dto.reviewType,
            clientName: dto.clientName,
            category:
              section === ClientReviewSection.PREVIOUS_WORK
                ? (dto.category ?? null)
                : null,
            content,
            keywords: dto.keywords ?? [],
            isPublished: dto.isPublished ?? false,
            createdById: actor.userId as string,
            deletedAt: null,
          }),
        );
        await this.recordAttachments(manager, review.id, stored, actor);
        await this.auditService.logAction(
          actor,
          rules.created,
          rules.entityType,
          review.id,
          {
            newValues: {
              ...pickValues(review, rules.auditFields),
              ...(stored.length > 0 && {
                attachmentsAdded: stored.map((file) => file.fileName),
              }),
            },
          },
          manager,
        );
        return review.id;
      })
      .catch(async (error: unknown) => {
        await this.discardAll(stored);
        throw error;
      });
    return this.findOne(section, id);
  }

  // Newest first; the id breaks ties so pages never repeat or skip a row.
  async findAll(
    section: ClientReviewSection,
    query: ListClientReviewsQueryDto & { category?: BlogCategory },
  ): Promise<Paginated<ClientReviewSummaryDto>> {
    const qb = this.dataSource
      .getRepository(ClientReview)
      .createQueryBuilder('review')
      .leftJoin('review.createdBy', 'createdBy')
      .addSelect(['createdBy.id', 'createdBy.name'])
      .where('review.section = :section', { section })
      .andWhere('review.deletedAt IS NULL')
      .orderBy('review.createdAt', 'DESC')
      .addOrderBy('review.id', 'DESC')
      .skip(query.skip)
      .take(query.limit);
    if (query.category) {
      qb.andWhere('review.category = :category', { category: query.category });
    }
    if (query.reviewType) {
      qb.andWhere('review.reviewType = :reviewType', {
        reviewType: query.reviewType,
      });
    }
    if (query.isPublished !== undefined) {
      qb.andWhere('review.isPublished = :isPublished', {
        isPublished: query.isPublished,
      });
    }
    if (query.search) {
      // The patients' Arabic-aware search key (diacritics, alef forms, ى/ي,
      // ة/ه, case), on the name, the text and the keywords.
      const key = PATIENT_NAME_SEARCH_KEY;
      qb.andWhere(
        `(${key}(review.clientName) LIKE ${key}(:term)
          OR ${key}(review.content) LIKE ${key}(:term)
          OR ${key}(array_to_string(review.keywords, ' ')) LIKE ${key}(:term))`,
        { term: `%${escapeLike(query.search)}%` },
      );
    }
    const [reviews, total] = await qb.getManyAndCount();
    const counts = await this.attachmentCounts(reviews.map((r) => r.id));
    return toPaginated(
      reviews.map((review) =>
        toClientReviewSummary(review, counts.get(review.id) ?? 0, (d) =>
          this.time.toIso(d),
        ),
      ),
      total,
      query,
    );
  }

  async findOne(
    section: ClientReviewSection,
    id: string,
  ): Promise<ClientReviewResponseDto> {
    const review = await this.dataSource.getRepository(ClientReview).findOne({
      where: { id, section, deletedAt: IsNull() },
      relations: { createdBy: true },
    });
    if (!review) throw new NotFoundException(SECTIONS[section].notFound);
    const attachments = await this.activeAttachments(
      this.dataSource.manager,
      id,
    );
    return toClientReview(review, attachments, (d) => this.time.toIso(d));
  }

  async update(
    section: ClientReviewSection,
    id: string,
    dto: UpdateInput,
    files: ReviewUploadFile[],
    actor: Actor,
  ): Promise<ClientReviewResponseDto> {
    const rules = SECTIONS[section];
    const stored = this.received(files);
    const removedFiles = await this.dataSource
      .transaction(async (manager): Promise<string[]> => {
        const repository = manager.getRepository(ClientReview);
        const review = await repository.findOne({
          where: { id, section, deletedAt: IsNull() },
          lock: { mode: 'pessimistic_write' },
        });
        if (!review) throw new NotFoundException(rules.notFound);

        const active = await this.activeAttachments(manager, id);
        const removeIds = new Set(dto.removeAttachmentIds ?? []);
        const removed = active.filter((a) => removeIds.has(a.id));
        if (removed.length !== removeIds.size) {
          throw new NotFoundException('Attachment not found');
        }

        const before = { ...review };
        if (dto.reviewType !== undefined) review.reviewType = dto.reviewType;
        if (dto.clientName !== undefined) review.clientName = dto.clientName;
        if (dto.content !== undefined) review.content = dto.content;
        if (dto.keywords !== undefined) review.keywords = dto.keywords;
        if (dto.isPublished !== undefined) {
          review.isPublished = dto.isPublished;
        }
        if (
          dto.category !== undefined &&
          section === ClientReviewSection.PREVIOUS_WORK
        ) {
          review.category = dto.category;
        }

        const kept = active.filter((a) => !removeIds.has(a.id));
        checkReview(
          review.reviewType,
          review.content,
          kept.length + stored.length,
          kept.filter((a) => isVideoMime(a.mimeType)).length +
            stored.filter((file) => isVideoMime(file.type.mimeType)).length,
        );

        const changes = diffValues(before, review, rules.auditFields);
        const filesChanged = removed.length > 0 || stored.length > 0;
        if (!changes && !filesChanged) return [];

        if (changes) {
          await repository.save(review);
        } else {
          // Only the attachments changed: still an edit of the review.
          await repository.update(id, { updatedAt: this.time.now() });
        }
        if (removed.length > 0) {
          await manager
            .getRepository(ClientReviewAttachment)
            .update(
              { id: In(removed.map((a) => a.id)) },
              { deletedAt: this.time.now() },
            );
        }
        await this.recordAttachments(manager, id, stored, actor);

        const oldValues: AuditValues = { ...changes?.oldValues };
        const newValues: AuditValues = { ...changes?.newValues };
        if (stored.length > 0) {
          newValues.attachmentsAdded = stored.map((file) => file.fileName);
        }
        if (removed.length > 0) {
          newValues.attachmentsRemoved = removed.map((a) => a.fileName);
        }
        await this.auditService.logAction(
          actor,
          rules.updated,
          rules.entityType,
          id,
          { oldValues, newValues },
          manager,
        );
        return removed.map((a) => a.fileKey);
      })
      .catch(async (error: unknown) => {
        await this.discardAll(stored);
        throw error;
      });
    // The removed attachments' files, once the edit is committed (a bundled
    // file in seed-data/media is never removed: only its copy in the uploads).
    for (const key of removedFiles) await this.storage.discard(key);
    return this.findOne(section, id);
  }

  // For good: out of the list, 404 afterwards. The rows stay (audit, the
  // bundled-content ledger); every file of the entry is deleted from disk
  // once the deletion is committed (removed ones too, in case one was left).
  async remove(
    section: ClientReviewSection,
    id: string,
    actor: Actor,
  ): Promise<void> {
    const rules = SECTIONS[section];
    const files = await this.dataSource.transaction(async (manager) => {
      const review = await manager.findOne(ClientReview, {
        where: { id, section, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!review) throw new NotFoundException(rules.notFound);
      review.deletedAt = this.time.now();
      await manager.getRepository(ClientReview).save(review);
      await this.auditService.logAction(
        actor,
        rules.deleted,
        rules.entityType,
        id,
        {
          oldValues: { clientName: review.clientName },
          newValues: { deleted: true },
        },
        manager,
      );
      return manager.getRepository(ClientReviewAttachment).find({
        select: { fileKey: true },
        where: { reviewId: id },
      });
    });
    // A bundled file (seed-data/media) is never removed: only its copy in
    // the uploads, if any.
    for (const { fileKey } of files) await this.storage.discard(fileKey);
  }

  // An active attachment of an active entry; anything else is a 404.
  async attachmentFile(
    section: ClientReviewSection,
    reviewId: string,
    attachmentId: string,
  ): Promise<ReviewAttachmentFile> {
    const attachment = await this.activeAttachment(
      section,
      reviewId,
      attachmentId,
      false,
    );
    const extension = attachment.fileKey.slice(
      attachment.fileKey.lastIndexOf('.') + 1,
    );
    return {
      ...(await this.storage.get(attachment.fileKey)),
      mimeType: attachment.mimeType,
      disposition: contentDisposition(
        `${attachment.id}.${extension}`,
        attachment.fileName,
      ),
    };
  }

  // ---------- website ----------

  // The published entries, newest first, with their pictures and video.
  async findPublic(
    section: ClientReviewSection,
    query: ListPublicPreviousWorksQueryDto,
  ): Promise<Paginated<PublicClientReviewDto>> {
    const qb = this.dataSource
      .getRepository(ClientReview)
      .createQueryBuilder('review')
      .where('review.section = :section', { section })
      .andWhere('review.isPublished')
      .andWhere('review.deletedAt IS NULL')
      .orderBy('review.createdAt', 'DESC')
      .addOrderBy('review.id', 'DESC')
      .skip(query.skip)
      .take(query.limit);
    if (query.category) {
      qb.andWhere('review.category = :category', { category: query.category });
    }
    const [reviews, total] = await qb.getManyAndCount();
    const media = await this.publicAttachments(reviews.map((r) => r.id));
    return toPaginated(
      reviews.map((review) =>
        toPublicClientReview(review, media.get(review.id) ?? [], (d) =>
          this.time.toIso(d),
        ),
      ),
      total,
      query,
    );
  }

  async findPublicOne(
    section: ClientReviewSection,
    id: string,
  ): Promise<PublicClientReviewDto> {
    const review = await this.dataSource.getRepository(ClientReview).findOneBy({
      id,
      section,
      isPublished: true,
      deletedAt: IsNull(),
    });
    if (!review) throw new NotFoundException(SECTIONS[section].notFound);
    const media = await this.publicAttachments([id]);
    return toPublicClientReview(review, media.get(id) ?? [], (d) =>
      this.time.toIso(d),
    );
  }

  // A picture or the video of a published entry, read in parts on request.
  async publicFile(
    section: ClientReviewSection,
    reviewId: string,
    attachmentId: string,
  ): Promise<RangeableFile> {
    const attachment = await this.activeAttachment(
      section,
      reviewId,
      attachmentId,
      true,
    );
    const extension = attachment.fileKey.slice(
      attachment.fileKey.lastIndexOf('.') + 1,
    );
    return {
      size: attachment.sizeBytes,
      mimeType: attachment.mimeType,
      fileName: `${attachment.id}.${extension}`,
      open: async (range) =>
        (await this.storage.get(attachment.fileKey, range)).stream,
    };
  }

  // An active attachment of an active entry of the section; for the website
  // also only a picture or the video of a published entry. Else a 404.
  private async activeAttachment(
    section: ClientReviewSection,
    reviewId: string,
    attachmentId: string,
    website: boolean,
  ): Promise<ClientReviewAttachment> {
    const qb = this.dataSource
      .getRepository(ClientReviewAttachment)
      .createQueryBuilder('attachment')
      .innerJoin('attachment.review', 'review')
      .where('attachment.id = :attachmentId', { attachmentId })
      .andWhere('attachment.reviewId = :reviewId', { reviewId })
      .andWhere('attachment.deletedAt IS NULL')
      .andWhere('review.section = :section', { section })
      .andWhere('review.deletedAt IS NULL');
    if (website) qb.andWhere('review.isPublished');
    const attachment = await qb.getOne();
    if (!attachment || (website && !isPublicMime(attachment.mimeType))) {
      throw new NotFoundException('Attachment not found');
    }
    return attachment;
  }

  // Each entry's pictures and video, oldest first.
  private async publicAttachments(
    reviewIds: string[],
  ): Promise<Map<string, ClientReviewAttachment[]>> {
    const byReview = new Map<string, ClientReviewAttachment[]>();
    if (reviewIds.length === 0) return byReview;
    const attachments = await this.dataSource
      .getRepository(ClientReviewAttachment)
      .find({
        where: { reviewId: In(reviewIds), deletedAt: IsNull() },
        order: { createdAt: 'ASC', id: 'ASC' },
      });
    for (const attachment of attachments) {
      if (!isPublicMime(attachment.mimeType)) continue;
      const list = byReview.get(attachment.reviewId) ?? [];
      list.push(attachment);
      byReview.set(attachment.reviewId, list);
    }
    return byReview;
  }

  private activeAttachments(
    manager: EntityManager,
    reviewId: string,
  ): Promise<ClientReviewAttachment[]> {
    return manager.getRepository(ClientReviewAttachment).find({
      where: { reviewId, deletedAt: IsNull() },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
  }

  private async attachmentCounts(
    reviewIds: string[],
  ): Promise<Map<string, number>> {
    if (reviewIds.length === 0) return new Map();
    const rows: { reviewId: string; count: number }[] = await this.dataSource
      .getRepository(ClientReviewAttachment)
      .createQueryBuilder('attachment')
      .select('attachment.reviewId', 'reviewId')
      .addSelect('count(*)::int', 'count')
      .where('attachment.reviewId IN (:...reviewIds)', { reviewIds })
      .andWhere('attachment.deletedAt IS NULL')
      .groupBy('attachment.reviewId')
      .getRawMany();
    return new Map(rows.map((row) => [row.reviewId, row.count]));
  }

  private async recordAttachments(
    manager: EntityManager,
    reviewId: string,
    stored: StoredUpload[],
    actor: Actor,
  ): Promise<void> {
    const repository = manager.getRepository(ClientReviewAttachment);
    // One INSERT per file, in upload order: created_at is clock_timestamp(),
    // so the review lists its files in the order they were sent.
    for (const file of stored) {
      await repository.save(
        repository.create({
          reviewId,
          fileName: file.fileName,
          fileKey: file.key,
          mimeType: file.type.mimeType,
          sizeBytes: file.sizeBytes,
          uploadedById: actor.userId as string,
          deletedAt: null,
        }),
      );
    }
  }

  // The request's files, already checked and stored by ReviewUploadStorage.
  private received(files: ReviewUploadFile[]): StoredUpload[] {
    return files.map((file) => ({
      key: file.key,
      type: file.type,
      fileName: cleanAttachmentName(file.originalname, file.type.extension),
      sizeBytes: file.size,
    }));
  }

  private async discardAll(stored: StoredUpload[]): Promise<void> {
    for (const file of stored) await this.storage.discard(file.key);
  }
}
