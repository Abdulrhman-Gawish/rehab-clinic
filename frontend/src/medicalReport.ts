// The medical report (the clinic's printed A4 "MEDICAL REPORT"): its data, the form state and the fixed text of the
// sheet. The sheet is always printed in English with the Arabic letterhead, as on the clinic's own report, whatever
// the UI language; only the form around it is translated. Limits mirror backend/src/modules/medical-reports.
import { ageOn } from './patientIdentity';
import { todayCairo } from './time';

export const TREATMENT_METHODS = [
  'THERMAL_MODALITY', 'MANUAL_THERAPY', 'THERAPEUTIC_EXERCISE', 'MOTOR_LEARNING', 'PROPRIOCEPTION_ENDURANCE',
  'PATIENT_EDUCATION',
] as const;
export type TreatmentMethod = (typeof TREATMENT_METHODS)[number];

/** The printed text of each method (fixed, in this order). */
export const METHOD_TEXT: Record<TreatmentMethod, string> = {
  THERMAL_MODALITY: 'Thermal modality as preparation for flexibility exercise.',
  MANUAL_THERAPY: 'Manual therapy to improve the recommended mobility.',
  THERAPEUTIC_EXERCISE: 'Therapeutic exercises to maintain the acquired ROM and improve the target muscle performance.',
  MOTOR_LEARNING: 'Motor learning for Postural correction.',
  PROPRIOCEPTION_ENDURANCE: 'Proprioception and endurance exercise.',
  PATIENT_EDUCATION: 'Patient education.',
};

export const LIMITS = { text: 2000, shortText: 100, items: 10, item: 500, supervisor: 120 } as const;

/** Lines each section shows even when empty, to be filled in by hand on paper. */
export const MIN_LINES = { problems: 3, shortTermGoals: 2, improvements: 2, recommendations: 2 } as const;
export type ListField = keyof typeof MIN_LINES;

export const DEFAULT_SUPERVISOR = 'Prof. DR. Mohamed Y Gamal El-Din';

/** The letterhead and footer of the sheet. */
export const LETTERHEAD = {
  nameAr: { before: 'مركز', brand: 'ريهاب', after: 'للعلاج الطبيعي', line2: 'والتأهيل' },
  doctorAr: 'أ.د. محمد يحيى جمال الدين',
  address: 'مركز ريهاب للعلاج الطبيعي والتأهيل — مدينة السادس من أكتوبر - المحور المركزي - جولدن مول - شقة (21) الدور الثالث إداري - عمارة (2) - واجهة خلفية.',
  phones: ['01125902099', '01070454391', '01204515349', '01507110041'],
} as const;

export interface ReportPatient {
  id: string; name: string; patientCode: string | null; dateOfBirth: string | null; gender: 'MALE' | 'FEMALE' | null;
}

export interface MedicalReport {
  id: string; patientId: string; reportDate: string;
  medicalDiagnosis: string | null; physiotherapyDiagnosis: string | null;
  problems: string[]; shortTermGoals: string[]; longTermGoal: string | null; treatmentMethods: TreatmentMethod[];
  frequency: string | null; duration: string | null; improvements: string[]; recommendations: string[];
  specialConsiderations: string | null; clinicalNotes: string | null; supervisorName: string;
  createdBy: { id: string; name: string }; updatedBy: { id: string; name: string };
  createdAt: string; updatedAt: string;
}
export interface MedicalReportDetail extends MedicalReport { patient: ReportPatient }

/** What the form edits (and the preview prints): text fields as strings, lists with their empty lines. */
export interface ReportForm {
  reportDate: string;
  medicalDiagnosis: string;
  physiotherapyDiagnosis: string;
  problems: string[];
  shortTermGoals: string[];
  longTermGoal: string;
  treatmentMethods: TreatmentMethod[];
  frequency: string;
  duration: string;
  improvements: string[];
  recommendations: string[];
  specialConsiderations: string;
  clinicalNotes: string;
  supervisorName: string;
}

/** A list with at least `min` lines (blank ones added at the end). */
export const padLines = (lines: string[], min: number) =>
  lines.length >= min ? lines : [...lines, ...Array<string>(min - lines.length).fill('')];

export function emptyForm(): ReportForm {
  return {
    reportDate: todayCairo(),
    medicalDiagnosis: '',
    physiotherapyDiagnosis: '',
    problems: padLines([], MIN_LINES.problems),
    shortTermGoals: padLines([], MIN_LINES.shortTermGoals),
    longTermGoal: '',
    treatmentMethods: [],
    frequency: '',
    duration: '',
    improvements: padLines([], MIN_LINES.improvements),
    recommendations: padLines([], MIN_LINES.recommendations),
    specialConsiderations: '',
    clinicalNotes: '',
    supervisorName: DEFAULT_SUPERVISOR,
  };
}

export function formFromReport(r: MedicalReport): ReportForm {
  return {
    reportDate: r.reportDate,
    medicalDiagnosis: r.medicalDiagnosis ?? '',
    physiotherapyDiagnosis: r.physiotherapyDiagnosis ?? '',
    problems: padLines(r.problems, MIN_LINES.problems),
    shortTermGoals: padLines(r.shortTermGoals, MIN_LINES.shortTermGoals),
    longTermGoal: r.longTermGoal ?? '',
    treatmentMethods: r.treatmentMethods,
    frequency: r.frequency ?? '',
    duration: r.duration ?? '',
    improvements: padLines(r.improvements, MIN_LINES.improvements),
    recommendations: padLines(r.recommendations, MIN_LINES.recommendations),
    specialConsiderations: r.specialConsiderations ?? '',
    clinicalNotes: r.clinicalNotes ?? '',
    supervisorName: r.supervisorName,
  };
}

/** The body of POST /patients/:id/medical-reports and PUT /medical-reports/:id (the server trims and drops blanks). */
export function payloadFromForm(f: ReportForm) {
  const lines = (list: string[]) => list.map((s) => s.trim()).filter(Boolean);
  const text = (s: string) => s.trim() || null;
  return {
    reportDate: f.reportDate,
    medicalDiagnosis: text(f.medicalDiagnosis),
    physiotherapyDiagnosis: text(f.physiotherapyDiagnosis),
    problems: lines(f.problems),
    shortTermGoals: lines(f.shortTermGoals),
    longTermGoal: text(f.longTermGoal),
    treatmentMethods: TREATMENT_METHODS.filter((m) => f.treatmentMethods.includes(m)),
    frequency: text(f.frequency),
    duration: text(f.duration),
    improvements: lines(f.improvements),
    recommendations: lines(f.recommendations),
    specialConsiderations: text(f.specialConsiderations),
    clinicalNotes: text(f.clinicalNotes),
    supervisorName: f.supervisorName.trim().replace(/\s+/g, ' '),
  };
}

/** "38 yrs / Male" as of the report date; the parts that are known (empty when neither is). */
export function ageSexText(patient: Pick<ReportPatient, 'dateOfBirth' | 'gender'>, reportDate: string): string {
  const age = ageOn(patient.dateOfBirth, reportDate);
  const ageText = !age ? '' : age.years > 0 ? `${age.years} yrs` : `${age.months} mos`;
  const sex = patient.gender === 'MALE' ? 'Male' : patient.gender === 'FEMALE' ? 'Female' : '';
  return [ageText, sex].filter(Boolean).join(' / ');
}

/** 'YYYY-MM-DD' as DD/MM/YYYY (the printed date). */
export const printedDate = (ymd: string) => (/^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd.split('-').reverse().join('/') : '');
