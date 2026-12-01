import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClinicalModule } from '../clinical/clinical.module.js';
import { MedicalReport } from './entities/medical-report.entity.js';
import {
  MedicalReportsController,
  PatientMedicalReportsController,
} from './medical-reports.controller.js';
import { MedicalReportsService } from './medical-reports.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([MedicalReport]), ClinicalModule],
  controllers: [PatientMedicalReportsController, MedicalReportsController],
  providers: [MedicalReportsService],
})
export class MedicalReportsModule {}
