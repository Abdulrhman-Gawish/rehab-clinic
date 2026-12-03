import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * bundled_content: which items of the website content that ships with the
 * project (seed-data/) were applied to this database, so the seed never
 * applies one twice and never brings back what the OWNER changed or deleted.
 * Adds no content itself: the seed (docker-entrypoint.sh) does, after the
 * migrations. On a database that already has the content (the legacy import)
 * the seed only records it here, as adopted.
 */
export class BundledContent1796304741189 implements MigrationInterface {
  name = 'BundledContent1796304741189';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "bundled_content" ("id" uuid NOT NULL, "kind" character varying(20) NOT NULL, "outcome" character varying(10) NOT NULL, "row_id" uuid NOT NULL, "applied_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_bundled_content_outcome" CHECK ("outcome" IN ('INSERTED', 'ADOPTED')), CONSTRAINT "chk_bundled_content_kind" CHECK ("kind" IN ('BLOG_POST', 'PREVIOUS_WORK', 'CLIENT_REVIEW')), CONSTRAINT "PK_e043c46150499fb1974f0a8bbf6" PRIMARY KEY ("id"))`,
    );
  }

  // Only the record of what was applied goes: the content stays. A later
  // seed then adopts what is still there, but would add back an item whose
  // row was removed from the table by hand.
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "bundled_content"`);
  }
}
