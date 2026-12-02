import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Previous works ("سابقة أعمالنا") share the client reviews' table: a
 * `section` says which website page an entry belongs to, and a previous work
 * has a category (the blog's categories). The existing rows are reviews.
 */
export class PreviousWorks1796203914655 implements MigrationInterface {
  name = 'PreviousWorks1796203914655';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."client_review_section" AS ENUM('CLIENT_REVIEW', 'PREVIOUS_WORK')`,
    );
    // Hand written: the default only fills the existing rows; the API always
    // sets the section.
    await queryRunner.query(
      `ALTER TABLE "client_reviews" ADD "section" "public"."client_review_section" NOT NULL DEFAULT 'CLIENT_REVIEW'`,
    );
    await queryRunner.query(
      `ALTER TABLE "client_reviews" ALTER COLUMN "section" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "client_reviews" ADD "category" "public"."blog_category"`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_client_reviews_section_created" ON "client_reviews" ("section", "created_at")`,
    );
    await queryRunner.query(
      `ALTER TABLE "client_reviews" ADD CONSTRAINT "chk_client_reviews_category" CHECK (("section" = 'PREVIOUS_WORK') = ("category" IS NOT NULL))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Hand written: without the section a previous work would turn into a
    // client review, so going back is refused while one exists (deleted ones
    // included: their rows stay).
    const [{ count }]: { count: number }[] = await queryRunner.query(
      `SELECT count(*)::int AS count FROM "client_reviews" WHERE "section" = 'PREVIOUS_WORK'`,
    );
    if (count > 0) {
      throw new Error(
        `${count} previous work(s) exist; remove them before reverting this migration`,
      );
    }
    await queryRunner.query(
      `ALTER TABLE "client_reviews" DROP CONSTRAINT "chk_client_reviews_category"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_client_reviews_section_created"`,
    );
    await queryRunner.query(
      `ALTER TABLE "client_reviews" DROP COLUMN "category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "client_reviews" DROP COLUMN "section"`,
    );
    await queryRunner.query(`DROP TYPE "public"."client_review_section"`);
  }
}
