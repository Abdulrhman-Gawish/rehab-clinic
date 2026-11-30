import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Patient codes take the National ID's first 6 digits (000000 for a
 * passport): RH + 6 digits + 4-digit sequence. Codes already given keep
 * their first form (RH + 4 + 4); both are allowed. The counters' prefix
 * grows to 6 characters; the 4-digit counters stay as they are.
 */
export class PatientCodeSixDigits1796061639016 implements MigrationInterface {
  name = 'PatientCodeSixDigits1796061639016';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Hand written: the columns are widened in place (keeping every code).
    await queryRunner.query(
      `ALTER TABLE "patients" DROP CONSTRAINT "chk_patients_patient_code"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patients" ALTER COLUMN "patient_code" TYPE character varying(12)`,
    );
    await queryRunner.query(
      `ALTER TABLE "patients" ADD CONSTRAINT "chk_patients_patient_code" CHECK (patient_code IS NULL OR patient_code ~ '^RH([0-9]{8}|[0-9]{10})$')`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_code_counters" ALTER COLUMN "prefix" TYPE character varying(6)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Hand written: a code in the 6-digit form never changes, so going back
    // is refused once one has been given.
    const [{ count }]: { count: number }[] = await queryRunner.query(
      `SELECT count(*)::int AS count FROM "patients" WHERE length("patient_code") = 12`,
    );
    if (count > 0) {
      throw new Error(
        `${count} patient code(s) use the 6-digit form; they can't go back to RH + 4 + 4`,
      );
    }
    await queryRunner.query(
      `DELETE FROM "patient_code_counters" WHERE length("prefix") = 6`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_code_counters" ALTER COLUMN "prefix" TYPE character varying(4)`,
    );
    await queryRunner.query(
      `ALTER TABLE "patients" DROP CONSTRAINT "chk_patients_patient_code"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patients" ALTER COLUMN "patient_code" TYPE character varying(10)`,
    );
    await queryRunner.query(
      `ALTER TABLE "patients" ADD CONSTRAINT "chk_patients_patient_code" CHECK (patient_code IS NULL OR patient_code ~ '^RH[0-9]{8}$')`,
    );
  }
}
