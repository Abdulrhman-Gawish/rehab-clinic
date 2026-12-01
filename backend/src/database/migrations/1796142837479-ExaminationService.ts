import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The built-in examination service (is_examination): a patient's first
 * visit. Online, a patient who has never attended can book only this
 * service. One only, never deleted. It is created here (also on an existing
 * database) with no doctors and a 0.00 price, so nothing changes on the
 * website until the OWNER sets its price, duration and doctors.
 */
export class ExaminationService1796142837479 implements MigrationInterface {
  name = 'ExaminationService1796142837479';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "clinic_services" ADD "is_examination" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_services" ADD CONSTRAINT "chk_clinic_services_examination_kept" CHECK (NOT "is_examination" OR "deleted_at" IS NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_clinic_services_examination" ON "clinic_services" ("is_examination") WHERE "is_examination"`,
    );
    // Hand written: the service itself (the OWNER can rename it).
    await queryRunner.query(
      `INSERT INTO "clinic_services" ("name", "duration_minutes", "base_price", "is_active", "is_examination")
       VALUES ('كشف', 30, 0, true, true)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Hand written: the service is removed while nothing was booked or sold
    // with it (so running up again doesn't make a second one); otherwise it
    // stays as an ordinary service.
    const unused = `NOT EXISTS (SELECT 1 FROM "appointments" WHERE "service_id" = s."id")
      AND NOT EXISTS (SELECT 1 FROM "visits" WHERE "service_id" = s."id")
      AND NOT EXISTS (SELECT 1 FROM "invoice_items" WHERE "service_id" = s."id")
      AND NOT EXISTS (SELECT 1 FROM "packages" WHERE "service_id" = s."id")
      AND NOT EXISTS (SELECT 1 FROM "patient_packages" WHERE "service_id" = s."id")
      AND NOT EXISTS (SELECT 1 FROM "doctor_salary_service_rates" WHERE "service_id" = s."id")`;
    await queryRunner.query(
      `DELETE FROM "doctor_services" ds USING "clinic_services" s
        WHERE ds."service_id" = s."id" AND s."is_examination" AND ${unused}`,
    );
    await queryRunner.query(
      `DELETE FROM "clinic_services" s WHERE s."is_examination" AND ${unused}`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."uq_clinic_services_examination"`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_services" DROP CONSTRAINT "chk_clinic_services_examination_kept"`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_services" DROP COLUMN "is_examination"`,
    );
  }
}
