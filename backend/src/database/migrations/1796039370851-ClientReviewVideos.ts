import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Video client reviews: the VIDEO review type, text optional only on a VIDEO
 * review, and at most one active video per review.
 */
export class ClientReviewVideos1796039370851 implements MigrationInterface {
  name = 'ClientReviewVideos1796039370851';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Hand written: the enum is rebuilt (not ADD VALUE) so the new value can
    // be used by the CHECK in this same transaction.
    await queryRunner.query(
      `CREATE TYPE "public"."client_review_type_new" AS ENUM('TEXT', 'IMAGE', 'GALLERY', 'VIDEO')`,
    );
    await queryRunner.query(
      `ALTER TABLE "client_reviews" ALTER COLUMN "review_type" TYPE "public"."client_review_type_new" USING "review_type"::"text"::"public"."client_review_type_new"`,
    );
    await queryRunner.query(`DROP TYPE "public"."client_review_type"`);
    await queryRunner.query(
      `ALTER TYPE "public"."client_review_type_new" RENAME TO "client_review_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "client_reviews" ADD CONSTRAINT "chk_client_reviews_content" CHECK ("review_type" = 'VIDEO' OR "content" <> '')`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_client_review_attachments_video" ON "client_review_attachments" ("review_id") WHERE "deleted_at" IS NULL AND "mime_type" LIKE 'video/%'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Hand written: a video review has no older type to become, so going back
    // is refused while one exists (deleted ones included: their rows stay).
    const [{ count }]: { count: number }[] = await queryRunner.query(
      `SELECT count(*)::int AS count FROM "client_reviews" WHERE "review_type" = 'VIDEO'`,
    );
    if (count > 0) {
      throw new Error(
        `${count} client review(s) are of type VIDEO; change or remove them before reverting this migration`,
      );
    }
    await queryRunner.query(
      `DROP INDEX "public"."uq_client_review_attachments_video"`,
    );
    await queryRunner.query(
      `ALTER TABLE "client_reviews" DROP CONSTRAINT "chk_client_reviews_content"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."client_review_type_old" AS ENUM('TEXT', 'IMAGE', 'GALLERY')`,
    );
    await queryRunner.query(
      `ALTER TABLE "client_reviews" ALTER COLUMN "review_type" TYPE "public"."client_review_type_old" USING "review_type"::"text"::"public"."client_review_type_old"`,
    );
    await queryRunner.query(`DROP TYPE "public"."client_review_type"`);
    await queryRunner.query(
      `ALTER TYPE "public"."client_review_type_old" RENAME TO "client_review_type"`,
    );
  }
}
