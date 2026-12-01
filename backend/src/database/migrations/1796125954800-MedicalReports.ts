import { MigrationInterface, QueryRunner } from 'typeorm';

// Patients' medical reports (the printed A4 report; OWNER and doctors).
// Generated from the entity; nothing hand-written.

export class MedicalReports1796125954800 implements MigrationInterface {
  name = 'MedicalReports1796125954800';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "medical_reports" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "patient_id" uuid NOT NULL, "report_date" date NOT NULL, "medical_diagnosis" text, "physiotherapy_diagnosis" text, "problems" text array NOT NULL DEFAULT '{}', "short_term_goals" text array NOT NULL DEFAULT '{}', "long_term_goal" text, "treatment_methods" text array NOT NULL DEFAULT '{}', "frequency" character varying(100), "duration" character varying(100), "improvements" text array NOT NULL DEFAULT '{}', "recommendations" text array NOT NULL DEFAULT '{}', "special_considerations" text, "clinical_notes" text, "supervisor_name" character varying(120) NOT NULL, "created_by_id" uuid NOT NULL, "updated_by_id" uuid NOT NULL, "deleted_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_medical_reports_list_sizes" CHECK (cardinality("problems") <= 10 AND cardinality("short_term_goals") <= 10 AND cardinality("improvements") <= 10 AND cardinality("recommendations") <= 10 AND cardinality("treatment_methods") <= 10), CONSTRAINT "chk_medical_reports_treatment_methods" CHECK ("treatment_methods" <@ ARRAY['THERMAL_MODALITY', 'MANUAL_THERAPY', 'THERAPEUTIC_EXERCISE', 'MOTOR_LEARNING', 'PROPRIOCEPTION_ENDURANCE', 'PATIENT_EDUCATION']::text[]), CONSTRAINT "PK_d5f4b80d583ee85380b5d4ac826" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_medical_reports_patient" ON "medical_reports"  ("patient_id", "report_date") `,
    );
    await queryRunner.query(
      `ALTER TABLE "medical_reports" ADD CONSTRAINT "fk_medical_reports_patient" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "medical_reports" ADD CONSTRAINT "fk_medical_reports_created_by" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "medical_reports" ADD CONSTRAINT "fk_medical_reports_updated_by" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "medical_reports" DROP CONSTRAINT "fk_medical_reports_updated_by"`,
    );
    await queryRunner.query(
      `ALTER TABLE "medical_reports" DROP CONSTRAINT "fk_medical_reports_created_by"`,
    );
    await queryRunner.query(
      `ALTER TABLE "medical_reports" DROP CONSTRAINT "fk_medical_reports_patient"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_medical_reports_patient"`,
    );
    await queryRunner.query(`DROP TABLE "medical_reports"`);
  }
}
