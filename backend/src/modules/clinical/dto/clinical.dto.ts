import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import {
  Trim,
  TrimOrNull,
} from '../../../common/decorators/transform.decorators.js';
import { UserRefDto } from '../../../common/dto/user-ref.dto.js';
import {
  PaginatedResponse,
  PaginationQueryDto,
  type Paginated,
} from '../../../common/dto/pagination.dto.js';
import { AppointmentType } from '../../appointments/appointment.enums.js';
import { NoteStatus } from '../clinical.enums.js';
import {
  VisitTypeFilterField,
  type VisitTypeFilter,
} from '../visit-type-filter.js';

const MAX_TEXT = 5000;

// Optional clinical text. The PUT endpoints replace the record: a field
// left out, null or blank (a cleared textarea) becomes null.
const ClinicalText = (description?: string) =>
  applyDecorators(
    ApiPropertyOptional({ nullable: true, maxLength: MAX_TEXT, description }),
    IsOptional(),
    TrimOrNull(),
    IsString(),
    Length(1, MAX_TEXT),
  );

// ---------- Inputs ----------

// PUT replaces the whole record: a field left out becomes null.
export class MedicalInfoDto {
  @ClinicalText()
  allergies?: string | null;

  @ClinicalText()
  chronicConditions?: string | null;

  @ClinicalText()
  pastSurgeries?: string | null;

  @ClinicalText()
  currentMedications?: string | null;

  @ClinicalText()
  notes?: string | null;
}

// Every field is optional, also when signing. Only the fields of the visit's
// appointment type may be sent (see note-fields.ts); the others are read-only
// (NOTE_FIELDS_NOT_IN_TYPE). The type's fields are replaced: one left out,
// null or blank becomes null.
export class ClinicalNoteInputDto {
  @ClinicalText('Types: EXAMINATION')
  chiefComplaint?: string | null;

  @ClinicalText('Types: EXAMINATION, FOLLOW_UP')
  assessment?: string | null;

  @ClinicalText('Types: EXAMINATION')
  diagnosis?: string | null;

  @ClinicalText('Treatment provided. Types: SESSION')
  treatmentDone?: string | null;

  @ClinicalText('Types: SESSION, FOLLOW_UP')
  progress?: string | null;

  @ClinicalText(
    'Treatment plan (next steps and home exercises). Types: EXAMINATION, FOLLOW_UP',
  )
  plan?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    maximum: 10,
    description: 'Pain level. Every type',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  painScore?: number | null;
}

export class AddendumInputDto {
  @ApiProperty({
    maxLength: MAX_TEXT,
    example: 'Patient called: pain is down.',
  })
  @Trim()
  @IsString()
  @Length(1, MAX_TEXT)
  content: string;
}

// Multipart fields sent next to `file`.
export class AttachmentUploadDto {
  @ApiProperty({ maxLength: 200, example: 'Knee X-ray' })
  @Trim()
  @IsString()
  @Length(1, 200)
  title: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: "One of the patient's visits",
  })
  @IsOptional()
  @IsUUID()
  visitId?: string;
}

export class AttachmentListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only the attachments linked to this visit',
  })
  @IsOptional()
  @IsUUID()
  visitId?: string;

  @VisitTypeFilterField(
    'Only the attachments linked to visits of these types (files not linked to a visit never match).',
  )
  type?: VisitTypeFilter[];
}

export class ClinicalNotesQueryDto extends PaginationQueryDto {
  @VisitTypeFilterField('Only the notes of visits of these types.')
  type?: VisitTypeFilter[];
}

export class NeedsAttentionQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'OWNER only; ignored for doctors (always their own)',
  })
  @IsOptional()
  @IsUUID()
  doctorId?: string;
}

// ---------- Outputs ----------

export class ClinicalDoctorDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Dr. Mona Adel' })
  name: string;
}

export class MedicalInfoResponseDto {
  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ nullable: true, type: String })
  allergies: string | null;

  @ApiProperty({ nullable: true, type: String })
  chronicConditions: string | null;

  @ApiProperty({ nullable: true, type: String })
  pastSurgeries: string | null;

  @ApiProperty({ nullable: true, type: String })
  currentMedications: string | null;

  @ApiProperty({ nullable: true, type: String })
  notes: string | null;

  @ApiProperty({
    type: UserRefDto,
    nullable: true,
    description: 'null until the first save',
  })
  updatedBy: UserRefDto | null;

  @ApiProperty({ nullable: true, type: String })
  updatedAt: string | null;
}

export class AddendumResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: ClinicalDoctorDto })
  doctor: ClinicalDoctorDto;

  @ApiProperty()
  content: string;

  @ApiProperty({ example: '2026-11-05T12:00:00+02:00' })
  createdAt: string;
}

export class NoteVisitDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    example: '2026-11-05T09:50:00+02:00',
    description: 'When the patient attended',
  })
  date: string;

  @ApiProperty({ example: { id: '…', name: 'Physiotherapy session' } })
  service: { id: string; name: string };
}

export class ClinicalNoteResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ type: NoteVisitDto })
  visit: NoteVisitDto;

  @ApiProperty({ type: ClinicalDoctorDto, description: 'Author' })
  doctor: ClinicalDoctorDto;

  @ApiProperty({
    enum: AppointmentType,
    enumName: 'AppointmentType',
    nullable: true,
    description:
      "The visit's appointment type now (it can change after the note was written): its fields are the note's editable fields. Values in other fields are kept and shown read-only. null = not set (every field)",
  })
  type: AppointmentType | null;

  @ApiProperty({ nullable: true, type: String })
  chiefComplaint: string | null;

  @ApiProperty({ nullable: true, type: String })
  assessment: string | null;

  @ApiProperty({ nullable: true, type: String })
  diagnosis: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Treatment provided',
  })
  treatmentDone: string | null;

  @ApiProperty({ nullable: true, type: String })
  progress: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'Treatment plan' })
  plan: string | null;

  @ApiProperty({ nullable: true, type: Number, description: 'Pain level' })
  painScore: number | null;

  @ApiProperty({ enum: NoteStatus })
  status: NoteStatus;

  @ApiProperty({ nullable: true, type: String })
  signedAt: string | null;

  @ApiProperty()
  createdAt: string;

  @ApiProperty()
  updatedAt: string;

  @ApiProperty({ type: [AddendumResponseDto], description: 'Oldest first' })
  addenda: AddendumResponseDto[];

  @ApiProperty({
    type: () => [AttachmentResponseDto],
    description:
      "The patient attachments linked to this note's visit, newest first (shown in EXAMINATION notes)",
  })
  attachments: AttachmentResponseDto[];
}

export class AttachmentResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  patientId: string;

  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  visitId: string | null;

  @ApiProperty({
    enum: AppointmentType,
    nullable: true,
    description:
      "The linked visit's type (its appointment's, or a walk-in's own); null when not linked or not set",
  })
  visitType: AppointmentType | null;

  @ApiProperty({ example: 'Knee X-ray' })
  title: string;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType: string;

  @ApiProperty({ example: 182044 })
  sizeBytes: number;

  @ApiProperty({ type: UserRefDto })
  uploadedBy: UserRefDto;

  @ApiProperty()
  createdAt: string;
}

// How many records each visit type has (NONE = type not set).
export class VisitTypeCountsDto {
  @ApiProperty({ example: 2 })
  EXAMINATION: number;

  @ApiProperty({ example: 5 })
  FOLLOW_UP: number;

  @ApiProperty({ example: 12 })
  SESSION: number;

  @ApiProperty({ example: 0 })
  NONE: number;
}

export class ClinicalTypeCountsDto {
  @ApiProperty({
    type: VisitTypeCountsDto,
    description: 'The notes the caller can read (doctors: SIGNED only)',
  })
  notes: VisitTypeCountsDto;

  @ApiProperty({
    type: VisitTypeCountsDto,
    description: 'Attachments linked to a visit, by its type',
  })
  attachments: VisitTypeCountsDto;

  @ApiProperty({
    example: 1,
    description:
      'Attachments not linked to a visit (they match no visit type filter)',
  })
  unlinkedAttachments: number;
}

// One class per item type: Swagger names the schema after it.
export const PaginatedNotes = PaginatedResponse(ClinicalNoteResponseDto);
export const PaginatedAttachments = PaginatedResponse(AttachmentResponseDto);

export class ClinicalHistoryDto {
  @ApiProperty({ type: MedicalInfoResponseDto })
  medicalInfo: MedicalInfoResponseDto;

  @ApiProperty({
    type: PaginatedNotes,
    description: 'SIGNED notes only, newest visit first',
  })
  notes: Paginated<ClinicalNoteResponseDto>;

  @ApiProperty({
    type: [AttachmentResponseDto],
    description: "All of the patient's attachments, newest first",
  })
  attachments: AttachmentResponseDto[];
}

export class NeedsAttentionEntryDto {
  @ApiProperty({ format: 'uuid' })
  visitId: string;

  @ApiProperty({
    example: '2026-11-05T09:50:00+02:00',
    description: 'When the patient attended',
  })
  visitDate: string;

  @ApiProperty({ example: { id: '…', name: 'Ahmed Hassan' } })
  patient: { id: string; name: string };

  @ApiProperty({ example: { id: '…', name: 'Physiotherapy session' } })
  service: { id: string; name: string };

  @ApiProperty({ type: ClinicalDoctorDto })
  doctor: ClinicalDoctorDto;

  @ApiProperty({
    enum: [NoteStatus.DRAFT],
    nullable: true,
    description: 'null = no note yet',
  })
  noteStatus: NoteStatus | null;
}
