import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { ToArray } from '../../common/decorators/transform.decorators.js';
import { AppointmentType } from '../appointments/appointment.enums.js';

// A patient's clinical records filtered by the type of their visit
// (examination, follow-up, session). NONE = a visit whose type is not set
// (only visits from before types existed).
export const NO_VISIT_TYPE = 'NONE';
export type VisitTypeFilter = AppointmentType | typeof NO_VISIT_TYPE;
export const VISIT_TYPE_FILTERS: readonly VisitTypeFilter[] = [
  ...Object.values(AppointmentType),
  NO_VISIT_TYPE,
];

// `?type=` (repeat it or comma-separate); none = every type.
export const VisitTypeFilterField = (description: string) =>
  applyDecorators(
    ApiPropertyOptional({
      enum: VISIT_TYPE_FILTERS,
      isArray: true,
      description: `${description} Repeat the parameter or comma-separate; ${NO_VISIT_TYPE} = type not set.`,
    }),
    IsOptional(),
    ToArray(),
    IsIn(VISIT_TYPE_FILTERS, { each: true }),
  );

/**
 * A visit's type in SQL: its appointment's, or a walk-in's own (a visit of
 * an appointment never has one; both columns are the appointment_type enum).
 */
export const visitTypeSql = (visitAlias: string, appointmentAlias: string) =>
  `COALESCE("${appointmentAlias}"."type", "${visitAlias}"."type")`;

/** Narrows `qb` to visits of the given types (nothing when `types` is empty). */
export function whereVisitType<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  types: readonly VisitTypeFilter[] | undefined,
  visitAlias: string,
  appointmentAlias: string,
): void {
  if (!types?.length) return;
  const type = visitTypeSql(visitAlias, appointmentAlias);
  const named = types.filter((t) => t !== NO_VISIT_TYPE);
  const parts: string[] = [];
  if (named.length) parts.push(`${type} IN (:...visitTypes)`);
  if (types.includes(NO_VISIT_TYPE)) parts.push(`${type} IS NULL`);
  qb.andWhere(`(${parts.join(' OR ')})`, { visitTypes: named });
}
