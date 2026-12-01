import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  type Relation,
} from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity.js';
import { Patient } from '../../patients/entities/patient.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { REPORT_ITEMS_MAX } from '../medical-reports.constants.js';
import { TreatmentMethod } from '../medical-reports.enums.js';

const METHODS = Object.values(TreatmentMethod)
  .map((method) => `'${method}'`)
  .join(', ');

/**
 * A patient's medical report: the clinic's printed A4 "MEDICAL REPORT". The
 * OWNER or a doctor with access to the patient writes it. The patient's
 * name, age, sex and file number are not stored here: the report prints them
 * from the patient record. The lists keep their items in order and never hold
 * a blank one. deleted_at removes a report for good (the row stays, the API
 * answers 404).
 */
@Entity('medical_reports')
@Index('idx_medical_reports_patient', ['patientId', 'reportDate'])
@Check(
  'chk_medical_reports_treatment_methods',
  `"treatment_methods" <@ ARRAY[${METHODS}]::text[]`,
)
@Check(
  'chk_medical_reports_list_sizes',
  [
    'problems',
    'short_term_goals',
    'improvements',
    'recommendations',
    'treatment_methods',
  ]
    .map((column) => `cardinality("${column}") <= ${REPORT_ITEMS_MAX}`)
    .join(' AND '),
)
export class MedicalReport extends BaseEntity {
  @Column({ type: 'uuid' })
  patientId: string;

  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' })
  @JoinColumn({ foreignKeyConstraintName: 'fk_medical_reports_patient' })
  patient?: Relation<Patient>;

  // 'YYYY-MM-DD': the "Date of Report". The age is printed as of this date.
  @Column({ type: 'date' })
  reportDate: string;

  @Column({ type: 'text', nullable: true })
  medicalDiagnosis: string | null;

  @Column({ type: 'text', nullable: true })
  physiotherapyDiagnosis: string | null;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  problems: string[];

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  shortTermGoals: string[];

  @Column({ type: 'text', nullable: true })
  longTermGoal: string | null;

  // The ticked methods, in the printed order.
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  treatmentMethods: TreatmentMethod[];

  @Column({ type: 'varchar', length: 100, nullable: true })
  frequency: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  duration: string | null;

  // Progress / response to treatment: "Improvement observed in".
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  improvements: string[];

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  recommendations: string[];

  @Column({ type: 'text', nullable: true })
  specialConsiderations: string | null;

  // "Limitations & Clinical Notes".
  @Column({ type: 'text', nullable: true })
  clinicalNotes: string | null;

  // "Under supervision of", printed above the signature line.
  @Column({ type: 'varchar', length: 120 })
  supervisorName: string;

  @Column({ type: 'uuid' })
  createdById: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ foreignKeyConstraintName: 'fk_medical_reports_created_by' })
  createdBy?: Relation<User>;

  @Column({ type: 'uuid' })
  updatedById: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ foreignKeyConstraintName: 'fk_medical_reports_updated_by' })
  updatedBy?: Relation<User>;

  @Column({ type: 'timestamptz', nullable: true })
  deletedAt: Date | null;
}
