import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
} from 'typeorm';

export enum BundledContentKind {
  BLOG_POST = 'BLOG_POST',
  PREVIOUS_WORK = 'PREVIOUS_WORK',
  CLIENT_REVIEW = 'CLIENT_REVIEW',
}

export enum BundledContentOutcome {
  // The seed added it, with its bundled id.
  INSERTED = 'INSERTED',
  // It was already there (same id, or the same title in its section, e.g.
  // from the legacy import) and was left as it was.
  ADOPTED = 'ADOPTED',
}

/**
 * One row per bundled website item (seed-data/) ever applied to this
 * database. The seed never applies an item twice, so whatever the OWNER did
 * to it since (edited, unpublished, deleted) stays. `row_id` is the row that
 * holds the item here: its bundled id, unless it was adopted by title. No
 * foreign keys: the record outlives its row.
 */
@Entity('bundled_content')
@Check(
  'chk_bundled_content_kind',
  `"kind" IN ('BLOG_POST', 'PREVIOUS_WORK', 'CLIENT_REVIEW')`,
)
@Check('chk_bundled_content_outcome', `"outcome" IN ('INSERTED', 'ADOPTED')`)
export class BundledContentRecord {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20 })
  kind: BundledContentKind;

  @Column({ type: 'varchar', length: 10 })
  outcome: BundledContentOutcome;

  @Column({ type: 'uuid' })
  rowId: string;

  @CreateDateColumn({ type: 'timestamptz' })
  appliedAt: Date;
}
