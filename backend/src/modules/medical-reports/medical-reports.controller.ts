import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Auth } from '../../common/decorators/api-auth.decorator.js';
import {
  CurrentActor,
  CurrentUser,
} from '../../common/decorators/current-user.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import {
  PaginatedResponse,
  PaginationQueryDto,
  type Paginated,
} from '../../common/dto/pagination.dto.js';
import { UserRole } from '../../common/enums/user-role.enum.js';
import type {
  Actor,
  AuthenticatedUser,
} from '../../common/interfaces/authenticated-request.interface.js';
import {
  MedicalReportDetailDto,
  MedicalReportInputDto,
  MedicalReportResponseDto,
} from './dto/medical-report.dto.js';
import { MedicalReportsService } from './medical-reports.service.js';

// Like the clinical records: RECEPTIONIST never (403). The OWNER for every
// patient; a DOCTOR for the patients they have an appointment or visit with
// (otherwise 404).

@ApiTags('Medical reports')
@Controller('patients/:id/medical-reports')
@Auth(UserRole.OWNER, UserRole.DOCTOR)
@ApiBadRequestResponse({ type: ErrorResponseDto })
@ApiNotFoundResponse({
  type: ErrorResponseDto,
  description: 'Unknown patient, or a doctor without a relationship to them',
})
export class PatientMedicalReportsController {
  constructor(private readonly reports: MedicalReportsService) {}

  @Get()
  @ApiOperation({
    summary: "The patient's medical reports, newest report date first",
  })
  @ApiOkResponse({ type: PaginatedResponse(MedicalReportResponseDto) })
  list(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Paginated<MedicalReportResponseDto>> {
    return this.reports.list(id, query, user);
  }

  @Post()
  @ApiOperation({
    summary: 'Write a medical report',
    description:
      "The patient's name, age, sex and file number are printed from the patient record, not sent. Audited.",
  })
  @ApiCreatedResponse({ type: MedicalReportDetailDto })
  create(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MedicalReportInputDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentActor() actor: Actor,
  ): Promise<MedicalReportDetailDto> {
    return this.reports.create(id, dto, user, actor);
  }
}

@ApiTags('Medical reports')
@Controller('medical-reports')
@Auth(UserRole.OWNER, UserRole.DOCTOR)
@ApiBadRequestResponse({ type: ErrorResponseDto })
@ApiNotFoundResponse({
  type: ErrorResponseDto,
  description:
    'Unknown or deleted report, or a doctor without a relationship to its patient',
})
export class MedicalReportsController {
  constructor(private readonly reports: MedicalReportsService) {}

  @Get(':id')
  @ApiOperation({ summary: 'A report with what it prints of the patient' })
  @ApiOkResponse({ type: MedicalReportDetailDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MedicalReportDetailDto> {
    return this.reports.findOne(id, user);
  }

  @Put(':id')
  @ApiOperation({
    summary: 'Replace the report (fields left out become null, lists empty)',
    description: 'The OWNER or any doctor with access to the patient. Audited.',
  })
  @ApiOkResponse({ type: MedicalReportDetailDto })
  replace(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MedicalReportInputDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentActor() actor: Actor,
  ): Promise<MedicalReportDetailDto> {
    return this.reports.replace(id, dto, user, actor);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete for good (404 afterwards)',
    description:
      'The OWNER, or the doctor who wrote it (another doctor: 403). Audited.',
  })
  @ApiNoContentResponse()
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    return this.reports.remove(id, user, actor);
  }
}
