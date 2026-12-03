import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  type Relation,
} from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity.js';
import { BlogCategory } from '../../blog/blog.enums.js';
import { User } from '../../users/entities/user.entity.js';
import {
  ClientReviewSection,
  ClientReviewType,
} from '../client-reviews.enums.js';
import { ClientReviewAttachment } from './client-review-attachment.entity.js';

/**
 * A client's review (testimonial) or a previous work of the clinic (see
 * ClientReviewSection), managed by the OWNER only. The published ones are on
 * the website: their text, pictures and video (never their PDFs).
 * deleted_at removes the entry for good (the row stays; its files are
 * deleted from disk).
 * Only a VIDEO entry may have no text ('').
 */
@Entity('client_reviews')
@Check('chk_client_reviews_keywords_count', 'cardinality("keywords") <= 20')
@Check(
  'chk_client_reviews_content',
  `"review_type" = 'VIDEO' OR "content" <> ''`,
)
@Check(
  'chk_client_reviews_category',
  `("section" = 'PREVIOUS_WORK') = ("category" IS NOT NULL)`,
)
@Index('idx_client_reviews_section_created', ['section', 'createdAt'])
export class ClientReview extends BaseEntity {
  @Column({
    type: 'enum',
    enum: ClientReviewSection,
    enumName: 'client_review_section',
  })
  section: ClientReviewSection;

  @Column({
    type: 'enum',
    enum: ClientReviewType,
    enumName: 'client_review_type',
  })
  reviewType: ClientReviewType;

  // The client's name; for a previous work, its title.
  @Column({ type: 'varchar', length: 120 })
  clientName: string;

  // A previous work's category (the blog's categories); NULL on a review.
  @Column({
    type: 'enum',
    enum: BlogCategory,
    enumName: 'blog_category',
    nullable: true,
  })
  category: BlogCategory | null;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  keywords: string[];

  @Column({ type: 'boolean', default: false })
  isPublished: boolean;

  @Column({ type: 'uuid' })
  createdById: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ foreignKeyConstraintName: 'fk_client_reviews_created_by' })
  createdBy?: Relation<User>;

  @OneToMany(() => ClientReviewAttachment, (attachment) => attachment.review)
  attachments?: Relation<ClientReviewAttachment[]>;

  @Column({ type: 'timestamptz', nullable: true })
  deletedAt: Date | null;
}
