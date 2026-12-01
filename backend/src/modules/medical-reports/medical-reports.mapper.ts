import { UserRefDto } from '../../common/dto/user-ref.dto.js';
import type {
  MedicalReportDetailDto,
  MedicalReportResponseDto,
} from './dto/medical-report.dto.js';
import type { MedicalReport } from './entities/medical-report.entity.js';

type ToIso = (instant: Date) => string;

// Requires `createdBy` and `updatedBy` loaded.
export function toMedicalReport(
  report: MedicalReport,
  toIso: ToIso,
): MedicalReportResponseDto {
  return {
    id: report.id,
    patientId: report.patientId,
    reportDate: report.reportDate,
    medicalDiagnosis: report.medicalDiagnosis,
    physiotherapyDiagnosis: report.physiotherapyDiagnosis,
    problems: report.problems,
    shortTermGoals: report.shortTermGoals,
    longTermGoal: report.longTermGoal,
    treatmentMethods: report.treatmentMethods,
    frequency: report.frequency,
    duration: report.duration,
    improvements: report.improvements,
    recommendations: report.recommendations,
    specialConsiderations: report.specialConsiderations,
    clinicalNotes: report.clinicalNotes,
    supervisorName: report.supervisorName,
    createdBy: UserRefDto.fromEntity(report.createdBy),
    updatedBy: UserRefDto.fromEntity(report.updatedBy),
    createdAt: toIso(report.createdAt),
    updatedAt: toIso(report.updatedAt),
  };
}

// Also requires `patient` loaded.
export function toMedicalReportDetail(
  report: MedicalReport,
  toIso: ToIso,
): MedicalReportDetailDto {
  const { patient } = report;
  if (!patient) throw new Error('Patient relation is not loaded');
  return {
    ...toMedicalReport(report, toIso),
    patient: {
      id: patient.id,
      name: patient.name,
      patientCode: patient.patientCode,
      dateOfBirth: patient.dateOfBirth,
      gender: patient.gender,
    },
  };
}
