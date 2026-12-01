import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { IsLocalDate } from '../../../common/decorators/date-time.decorators.js';
import {
  TrimAndCollapse,
  TrimOrNull,
} from '../../../common/decorators/transform.decorators.js';
import { UserRefDto } from '../../../common/dto/user-ref.dto.js';
import { Gender } from '../../../common/enums/gender.enum.js';
import {
  REPORT_ITEM_MAX,
  REPORT_ITEMS_MAX,
  REPORT_SHORT_TEXT_MAX,
  REPORT_TEXT_MAX,
  SUPERVISOR_NAME_MAX,
} from '../medical-reports.constants.js';
import { TreatmentMethod } from '../medical-reports.enums.js';

// Optional text: a field left out, null or blank becomes null.
const ReportText = (max: number, description?: string) =>
  applyDecorators(
    ApiPropertyOptional({ nullable: true, maxLength: max, description }),
    IsOptional(),
    TrimOrNull(),
    IsString(),
    Length(1, max),
  );

// The lines of a section, in order: each item trimmed, blank items dropped.
// A list left out (or null) is empty.
const ReportList = (description: string) =>
  applyDecorators(
    ApiPropertyOptional({
      type: [String],
      maxItems: REPORT_ITEMS_MAX,
      description: `${description}. At most ${REPORT_ITEMS_MAX} items of ${REPORT_ITEM_MAX} characters; blank items are dropped.`,
    }),
    IsOptional(),
    Transform(({ value }: { value: unknown }) =>
      Array.isArray(value)
        ? value
            .map((item: unknown) =>
              typeof item === 'string' ? item.trim() : item,
            )
            .filter((item) => item !== '')
        : value,
    ),
    IsArray(),
    ArrayMaxSize(REPORT_ITEMS_MAX),
    IsString({ each: true }),
    MaxLength(REPORT_ITEM_MAX, { each: true }),
  );

// ---------- Inputs ----------

// POST creates, PUT replaces the whole report: a field left out becomes null
// (a list: empty). reportDate and supervisorName are required.
export class MedicalReportInputDto {
  @ApiProperty({ example: '2026-12-01', description: 'Date of report' })
  @IsLocalDate()
  reportDate: string;

  @ReportText(REPORT_TEXT_MAX, 'As per MRI or the referring physician')
  medicalDiagnosis?: string | null;

  @ReportText(REPORT_TEXT_MAX)
  physiotherapyDiagnosis?: string | null;

  @ReportList('Problem list')
  problems?: string[] | null;

  @ReportList('Physiotherapy goals: short-term')
  shortTermGoals?: string[] | null;

  @ReportText(REPORT_TEXT_MAX, 'Physiotherapy goals: long-term')
  longTermGoal?: string | null;

  @ApiPropertyOptional({
    enum: TreatmentMethod,
    isArray: true,
    description:
      'The methods ticked, each at most once (stored in the printed order). The report prints all six.',
  })
  @IsOptional()
  @IsArray()
  @IsEnum(TreatmentMethod, { each: true })
  @ArrayUnique()
  treatmentMethods?: TreatmentMethod[] | null;

  @ReportText(REPORT_SHORT_TEXT_MAX, 'e.g. 3 sessions / week')
  frequency?: string | null;

  @ReportText(REPORT_SHORT_TEXT_MAX, 'e.g. 4 weeks (12 sessions)')
  duration?: string | null;

  @ReportList('Progress / response to treatment: improvement observed in')
  improvements?: string[] | null;

  @ReportList('Recommendations')
  recommendations?: string[] | null;

  @ReportText(REPORT_TEXT_MAX)
  specialConsiderations?: string | null;

  @ReportText(REPORT_TEXT_MAX, 'Limitations and clinical notes')
  clinicalNotes?: string | null;

  @ApiProperty({
    maxLength: SUPERVISOR_NAME_MAX,
    example: 'Prof. DR. Mohamed Y Gamal El-Din',
    description: '"Under supervision of", printed above the signature',
  })
  @TrimAndCollapse()
  @IsString()
  @Length(1, SUPERVISOR_NAME_MAX)
  supervisorName: string;
}

// ---------- Outputs ----------

export class MedicalReportResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ example: '2026-12-01' })
  reportDate: string;

  @ApiProperty({ nullable: true, type: String })
  medicalDiagnosis: string | null;

  @ApiProperty({ nullable: true, type: String })
  physiotherapyDiagnosis: string | null;

  @ApiProperty({ type: [String] })
  problems: string[];

  @ApiProperty({ type: [String] })
  shortTermGoals: string[];

  @ApiProperty({ nullable: true, type: String })
  longTermGoal: string | null;

  @ApiProperty({
    enum: TreatmentMethod,
    isArray: true,
    description: 'Ticked methods, in the printed order',
  })
  treatmentMethods: TreatmentMethod[];

  @ApiProperty({ nullable: true, type: String })
  frequency: string | null;

  @ApiProperty({ nullable: true, type: String })
  duration: string | null;

  @ApiProperty({ type: [String] })
  improvements: string[];

  @ApiProperty({ type: [String] })
  recommendations: string[];

  @ApiProperty({ nullable: true, type: String })
  specialConsiderations: string | null;

  @ApiProperty({ nullable: true, type: String })
  clinicalNotes: string | null;

  @ApiProperty()
  supervisorName: string;

  @ApiProperty({ type: UserRefDto })
  createdBy: UserRefDto;

  @ApiProperty({ type: UserRefDto, description: 'Who saved it last' })
  updatedBy: UserRefDto;

  @ApiProperty({ example: '2026-12-01T12:00:00+02:00' })
  createdAt: string;

  @ApiProperty({ example: '2026-12-01T12:00:00+02:00' })
  updatedAt: string;
}

// What the report prints from the patient record (as it is now).
export class MedicalReportPatientDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Mona Adel' })
  name: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'RH2900101001',
    description: 'Printed as the file number',
  })
  patientCode: string | null;

  @ApiProperty({ nullable: true, type: String, example: '1990-01-01' })
  dateOfBirth: string | null;

  @ApiProperty({ nullable: true, enum: Gender })
  gender: Gender | null;
}

export class MedicalReportDetailDto extends MedicalReportResponseDto {
  @ApiProperty({ type: MedicalReportPatientDto })
  patient: MedicalReportPatientDto;
}
