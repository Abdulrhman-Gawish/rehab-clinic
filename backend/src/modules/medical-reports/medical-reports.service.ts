import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull } from 'typeorm';
import {
  toPaginated,
  type Paginated,
  type PaginationQueryDto,
} from '../../common/dto/pagination.dto.js';
import { UserRole } from '../../common/enums/user-role.enum.js';
import type {
  Actor,
  AuthenticatedUser,
} from '../../common/interfaces/authenticated-request.interface.js';
import { ClinicTimeService } from '../../common/time/clinic-time.service.js';
import { diffValues, pickValues } from '../audit/audit-diff.util.js';
import { AuditAction, AuditEntityType } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { ClinicalAccessService } from '../clinical/clinical-access.service.js';
import type {
  MedicalReportDetailDto,
  MedicalReportInputDto,
  MedicalReportResponseDto,
} from './dto/medical-report.dto.js';
import { MedicalReport } from './entities/medical-report.entity.js';
import { TreatmentMethod } from './medical-reports.enums.js';
import {
  toMedicalReport,
  toMedicalReportDetail,
} from './medical-reports.mapper.js';

// What the form writes; audited with old and new values.
const REPORT_FIELDS = [
  'reportDate',
  'medicalDiagnosis',
  'physiotherapyDiagnosis',
  'problems',
  'shortTermGoals',
  'longTermGoal',
  'treatmentMethods',
  'frequency',
  'duration',
  'improvements',
  'recommendations',
  'specialConsiderations',
  'clinicalNotes',
  'supervisorName',
] as const satisfies readonly (keyof MedicalReport)[];

type ReportFields = Pick<MedicalReport, (typeof REPORT_FIELDS)[number]>;

const METHOD_ORDER = Object.values(TreatmentMethod);

// The whole report from the form: left out = null (a list: empty); the
// ticked methods in the printed order.
function fieldsFrom(dto: MedicalReportInputDto): ReportFields {
  const methods = new Set(dto.treatmentMethods ?? []);
  return {
    reportDate: dto.reportDate,
    medicalDiagnosis: dto.medicalDiagnosis ?? null,
    physiotherapyDiagnosis: dto.physiotherapyDiagnosis ?? null,
    problems: dto.problems ?? [],
    shortTermGoals: dto.shortTermGoals ?? [],
    longTermGoal: dto.longTermGoal ?? null,
    treatmentMethods: METHOD_ORDER.filter((method) => methods.has(method)),
    frequency: dto.frequency ?? null,
    duration: dto.duration ?? null,
    improvements: dto.improvements ?? [],
    recommendations: dto.recommendations ?? [],
    specialConsiderations: dto.specialConsiderations ?? null,
    clinicalNotes: dto.clinicalNotes ?? null,
    supervisorName: dto.supervisorName,
  };
}

/**
 * Patients' medical reports (the printed A4 report). Same access as the
 * clinical records: the OWNER for every patient, a DOCTOR for the patients
 * they have an appointment or visit with (otherwise 404). Either may write
 * and edit any report of such a patient; deleting is for the OWNER and the
 * report's author. Every change is audited (entity MEDICAL_REPORT, shown in
 * the patient's audit history).
 */
@Injectable()
export class MedicalReportsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: ClinicalAccessService,
    private readonly auditService: AuditService,
    private readonly time: ClinicTimeService,
  ) {}

  // Newest report date first (then the newest written).
  async list(
    patientId: string,
    query: PaginationQueryDto,
    user: AuthenticatedUser,
  ): Promise<Paginated<MedicalReportResponseDto>> {
    await this.access.assertCanAccessPatient(user, patientId);
    const [reports, total] = await this.dataSource
      .getRepository(MedicalReport)
      .findAndCount({
        where: { patientId, deletedAt: IsNull() },
        relations: { createdBy: true, updatedBy: true },
        order: { reportDate: 'DESC', createdAt: 'DESC', id: 'DESC' },
        skip: query.skip,
        take: query.limit,
      });
    return toPaginated(
      reports.map((report) => toMedicalReport(report, (d) => this.toIso(d))),
      total,
      query,
    );
  }

  async create(
    patientId: string,
    dto: MedicalReportInputDto,
    user: AuthenticatedUser,
    actor: Actor,
  ): Promise<MedicalReportDetailDto> {
    await this.access.assertCanAccessPatient(user, patientId);
    const id = await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(MedicalReport);
      const report = await repository.save(
        repository.create({
          patientId,
          ...fieldsFrom(dto),
          createdById: actor.userId as string,
          updatedById: actor.userId as string,
          deletedAt: null,
        }),
      );
      await this.auditService.logAction(
        actor,
        AuditAction.MEDICAL_REPORT_CREATED,
        AuditEntityType.MEDICAL_REPORT,
        report.id,
        { newValues: pickValues(report, REPORT_FIELDS) },
        manager,
      );
      return report.id;
    });
    return this.load(id);
  }

  async findOne(
    id: string,
    user: AuthenticatedUser,
  ): Promise<MedicalReportDetailDto> {
    await this.accessible(id, user);
    return this.load(id);
  }

  async replace(
    id: string,
    dto: MedicalReportInputDto,
    user: AuthenticatedUser,
    actor: Actor,
  ): Promise<MedicalReportDetailDto> {
    await this.accessible(id, user);
    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(MedicalReport);
      const report = await repository.findOne({
        where: { id, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!report) throw notFound();
      const before = { ...report };
      Object.assign(report, fieldsFrom(dto));
      const changes = diffValues(before, report, REPORT_FIELDS);
      if (!changes) return;
      report.updatedById = actor.userId as string;
      await repository.save(report);
      await this.auditService.logAction(
        actor,
        AuditAction.MEDICAL_REPORT_UPDATED,
        AuditEntityType.MEDICAL_REPORT,
        id,
        changes,
        manager,
      );
    });
    return this.load(id);
  }

  // For good: out of the list, 404 afterwards. The row stays.
  async remove(
    id: string,
    user: AuthenticatedUser,
    actor: Actor,
  ): Promise<void> {
    await this.accessible(id, user);
    await this.dataSource.transaction(async (manager) => {
      const report = await manager.findOne(MedicalReport, {
        where: { id, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!report) throw notFound();
      if (user.role !== UserRole.OWNER && report.createdById !== user.id) {
        throw new ForbiddenException(
          'Only the owner or the author can delete this report',
        );
      }
      report.deletedAt = this.time.now();
      await manager.getRepository(MedicalReport).save(report);
      await this.auditService.logAction(
        actor,
        AuditAction.MEDICAL_REPORT_DELETED,
        AuditEntityType.MEDICAL_REPORT,
        id,
        {
          oldValues: { reportDate: report.reportDate },
          newValues: { deleted: true },
        },
        manager,
      );
    });
  }

  // A live report of a patient the caller may see; anything else is a 404.
  private async accessible(id: string, user: AuthenticatedUser) {
    const report = await this.dataSource.getRepository(MedicalReport).findOne({
      where: { id, deletedAt: IsNull() },
      select: { id: true, patientId: true },
    });
    if (!report) throw notFound();
    try {
      await this.access.assertCanAccessPatient(user, report.patientId);
    } catch (error) {
      throw error instanceof NotFoundException ? notFound() : error;
    }
  }

  private async load(id: string): Promise<MedicalReportDetailDto> {
    const report = await this.dataSource.getRepository(MedicalReport).findOne({
      where: { id, deletedAt: IsNull() },
      relations: { createdBy: true, updatedBy: true, patient: true },
    });
    if (!report) throw notFound();
    return toMedicalReportDetail(report, (d) => this.toIso(d));
  }

  private toIso(instant: Date): string {
    return this.time.toIso(instant);
  }
}

const notFound = () => new NotFoundException('Medical report not found');
