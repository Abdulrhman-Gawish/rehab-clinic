import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import {
  ThrottlePublic,
  ThrottlePublicBooking,
  ThrottlePublicFirstVisit,
} from '../../common/decorators/throttle.decorators.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { AvailabilityService } from './availability/availability.service.js';
import {
  PublicBookingDto,
  PublicBookingResponseDto,
  PublicFirstVisitDto,
  PublicFirstVisitResponseDto,
} from './dto/appointment.dto.js';
import { PublicSlotsQueryDto, SlotDto } from './dto/availability.dto.js';
import { PublicBookingService } from './public-booking.service.js';

@ApiTags('Public')
@Controller('public/doctors')
@Public()
@ThrottlePublic()
@ApiBadRequestResponse({ type: ErrorResponseDto })
export class PublicSlotsController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get(':doctorId/slots')
  @ApiOperation({ summary: 'Free slots for the public booking page' })
  @ApiOkResponse({ type: [SlotDto] })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'SERVICE_NOT_OFFERED or DATE_OUT_OF_RANGE',
  })
  slots(
    @Param('doctorId', ParseUUIDPipe) doctorId: string,
    @Query() query: PublicSlotsQueryDto,
  ): Promise<SlotDto[]> {
    return this.availability.getSlots(doctorId, query.serviceId, query.date, {
      publicOnly: true,
    });
  }
}

// No public cancel/lookup: changes go through reception by phone.
@ApiTags('Public')
@Controller('public/appointments')
@Public()
@ThrottlePublicBooking()
@ApiBadRequestResponse({ type: ErrorResponseDto })
@ApiTooManyRequestsResponse({ type: ErrorResponseDto })
export class PublicBookingController {
  constructor(private readonly booking: PublicBookingService) {}

  @Post('first-visit')
  @HttpCode(HttpStatus.OK)
  @ThrottlePublicFirstVisit()
  @ApiOperation({
    summary:
      'First step of the website booking: is this phone registered, is this a first visit?',
    description:
      "registered: true when the mobile number already belongs to a patient; the booking then goes on that patient record (one number, one patient). firstName: that patient's saved first name, so the visitor recognizes the record (null when not registered). firstVisit: true when the phone has never attended a visit at the clinic; then only the examination service can be booked online. The phone goes in the body (never in a URL), and the answer says nothing else about the patient (never the full name). 10 per 15 minutes per IP.",
  })
  @ApiOkResponse({ type: PublicFirstVisitResponseDto })
  firstVisit(
    @Body() dto: PublicFirstVisitDto,
  ): Promise<PublicFirstVisitResponseDto> {
    return this.booking.phoneStatus(dto.phone);
  }

  @Post()
  @ApiOperation({
    summary: 'Book online (PENDING until reception confirms)',
    description:
      'The response contains only the booking itself, never patient data. A registered phone books on its patient record (never a second patient, never renamed). A phone that has never attended a visit can book the examination service only (422 FIRST_VISIT_EXAMINATION_ONLY; see POST /public/appointments/first-visit). The patient does not choose the appointment type: the examination is booked as EXAMINATION, any other service has none until reception asks for it at check-in.',
  })
  @ApiCreatedResponse({ type: PublicBookingResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'SLOT_UNAVAILABLE, PATIENT_OVERLAP or BOOKING_LIMIT_REACHED',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description:
      'OUTSIDE_SCHEDULE, DATE_OUT_OF_RANGE, SERVICE_NOT_OFFERED or FIRST_VISIT_EXAMINATION_ONLY',
  })
  book(
    @Body() dto: PublicBookingDto,
    @Ip() ip: string,
  ): Promise<PublicBookingResponseDto> {
    return this.booking.book(dto, ip);
  }
}
