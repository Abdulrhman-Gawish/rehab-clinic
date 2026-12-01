import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * One mobile number, one patient. uq_patients_phone already makes the phone
 * unique; this makes the database accept only its normalized form
 * (+201XXXXXXXXX, the app has always stored that), so the same number can't
 * get a second patient by being written another way (010..., 0020...).
 */
export class PatientPhoneFormat1796153293141 implements MigrationInterface {
  name = 'PatientPhoneFormat1796153293141';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "patients" ADD CONSTRAINT "chk_patients_phone" CHECK (phone ~ '^\\+201[0125][0-9]{8}$')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "patients" DROP CONSTRAINT "chk_patients_phone"`,
    );
  }
}
