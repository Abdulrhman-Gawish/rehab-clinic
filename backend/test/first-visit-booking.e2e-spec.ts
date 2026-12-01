import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UserRole } from '../src/common/enums/user-role.enum.js';
import { CLOCK } from '../src/common/time/clinic-time.service.js';
import { Appointment } from '../src/modules/appointments/entities/appointment.entity.js';
import { Patient } from '../src/modules/patients/entities/patient.entity.js';
import { VisitStatus } from '../src/modules/visits/visit.enums.js';
import {
  bearer,
  createLoggedInUser,
  type TestUser,
} from './utils/auth-helpers.js';
import {
  assignService,
  createLoggedInDoctor,
  insertAppointment,
  insertPatient,
  insertService,
  insertVisit,
  insertWeeklySchedule,
} from './utils/factories.js';
import {
  createTestApp,
  resetDatabase,
  type TestApp,
} from './utils/test-app.js';

// Frozen clock: Monday 2026-11-02 08:00 Cairo (+02:00); lead time 60 min.
const MONDAY = '2026-11-02';
const TUESDAY = '2026-11-03';
const at = (time: string, date = TUESDAY) => `${date}T${time}:00+02:00`;
const clock = { current: new Date(at('08:00', MONDAY)) };

describe('First visit: the examination is the only service booked online (e2e)', () => {
  let ctx: TestApp;
  let server: App;
  let owner: TestUser;
  let receptionist: TestUser;
  let doctorId: string;
  let examId: string;
  let physioId: string;

  beforeAll(async () => {
    ctx = await createTestApp((builder) =>
      builder.overrideProvider(CLOCK).useValue({ now: () => clock.current }),
    );
    server = ctx.app.getHttpServer();
  });

  beforeEach(async () => {
    clock.current = new Date(at('08:00', MONDAY));
    await resetDatabase(ctx.dataSource);
    owner = await createLoggedInUser(ctx.app, ctx.dataSource, UserRole.OWNER);
    receptionist = await createLoggedInUser(
      ctx.app,
      ctx.dataSource,
      UserRole.RECEPTIONIST,
    );
    doctorId = (await createLoggedInDoctor(ctx.app, ctx.dataSource)).doctorId;
    examId = (
      await insertService(ctx.dataSource, {
        name: 'Examination',
        basePrice: '250.00',
        isExamination: true,
      })
    ).id;
    physioId = (
      await insertService(ctx.dataSource, {
        name: 'Physio',
        basePrice: '300.00',
      })
    ).id;
    await assignService(ctx.dataSource, doctorId, examId);
    await assignService(ctx.dataSource, doctorId, physioId);
    await insertWeeklySchedule(ctx.dataSource, doctorId);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const firstVisit = (phone: string) =>
    request(server)
      .post('/api/v1/public/appointments/first-visit')
      .send({ phone });
  const book = (body: object = {}) =>
    request(server)
      .post('/api/v1/public/appointments')
      .send({
        name: 'Omar Online',
        phone: '01012345678',
        doctorId,
        serviceId: physioId,
        startAt: at('10:00'),
        ...body,
      });
  const visitOf = (patientId: string, status = VisitStatus.ACTIVE) =>
    insertVisit(ctx.dataSource, {
      patientId,
      doctorId,
      serviceId: examId,
      attendedById: receptionist.id,
      attendedAt: new Date(at('10:00', '2026-10-01')),
      status,
    });

  describe('POST /public/appointments/first-visit', () => {
    it('registered once the phone has a patient, a first visit until it attended; nothing else', async () => {
      // Unknown phone.
      const unknown = await firstVisit('01012345678').expect(200);
      expect(unknown.body).toEqual({
        registered: false,
        firstName: null,
        firstVisit: true,
      });

      // Known, but never came (booked only, or an undone attendance).
      const known = await insertPatient(
        ctx.dataSource,
        'Sara Ali Hassan',
        '+201011111111',
      );
      await insertAppointment(ctx.dataSource, {
        patientId: known.id,
        doctorId,
        serviceId: examId,
        startAt: new Date(at('09:00', '2026-10-01')),
      });
      await visitOf(known.id, VisitStatus.VOIDED);
      // Only the saved first name, never the full name.
      expect((await firstVisit('01011111111').expect(200)).body).toEqual({
        registered: true,
        firstName: 'Sara',
        firstVisit: true,
      });

      // Attended once (a walk-in counts): returning. Any common format.
      await visitOf(known.id);
      for (const phone of ['01011111111', '+201011111111', '0101 111 1111']) {
        expect((await firstVisit(phone).expect(200)).body).toEqual({
          registered: true,
          firstName: 'Sara',
          firstVisit: false,
        });
      }
    });

    it('a compound first name is given whole', async () => {
      await insertPatient(
        ctx.dataSource,
        'عبد الرحمن محمد علي',
        '+201022222222',
      );
      expect((await firstVisit('01022222222').expect(200)).body).toMatchObject({
        registered: true,
        firstName: 'عبد الرحمن',
      });
    });

    it('validates the phone', async () => {
      await firstVisit('12345').expect(400);
      await request(server)
        .post('/api/v1/public/appointments/first-visit')
        .send({})
        .expect(400);
    });
  });

  describe('POST /public/appointments', () => {
    it('a first visit books the examination only: anything else is 422 and saves nothing', async () => {
      const refused = await book().expect(422);
      expect(refused.body.code).toBe('FIRST_VISIT_EXAMINATION_ONLY');
      // Not even the patient was created.
      expect(await ctx.dataSource.getRepository(Patient).count()).toBe(0);
      expect(await ctx.dataSource.getRepository(Appointment).count()).toBe(0);

      const exam = await book({ serviceId: examId }).expect(201);
      expect(exam.body).toMatchObject({
        serviceName: 'Examination',
        status: 'PENDING',
      });
      const stored = await ctx.dataSource
        .getRepository(Appointment)
        .findOneByOrFail({ referenceCode: exam.body.referenceCode });
      expect(stored.type).toBe('EXAMINATION');

      // Booked but not attended yet: still a first visit.
      expect((await book({ startAt: at('11:00') }).expect(422)).body.code).toBe(
        'FIRST_VISIT_EXAMINATION_ONLY',
      );
    });

    it('a returning patient books any service; only the examination gets a type', async () => {
      const omar = await insertPatient(
        ctx.dataSource,
        'Omar Online',
        '+201012345678',
      );
      await visitOf(omar.id);

      const physio = await book().expect(201);
      const exam = await book({
        serviceId: examId,
        startAt: at('11:00'),
      }).expect(201);
      const typeOf = async (referenceCode: string) =>
        (
          await ctx.dataSource
            .getRepository(Appointment)
            .findOneByOrFail({ referenceCode })
        ).type;
      expect(await typeOf(physio.body.referenceCode)).toBeNull();
      expect(await typeOf(exam.body.referenceCode)).toBe('EXAMINATION');
    });

    it('a registered phone books on its patient record: no second patient, never renamed', async () => {
      const omar = await insertPatient(
        ctx.dataSource,
        'Omar Online',
        '+201012345678',
      );
      await visitOf(omar.id);

      const res = await book({
        name: 'Someone Else',
        phone: '+20 101 234 5678',
      }).expect(201);

      const patients = await ctx.dataSource.getRepository(Patient).find();
      expect(patients).toHaveLength(1);
      expect(patients[0]).toMatchObject({ id: omar.id, name: 'Omar Online' });
      const stored = await ctx.dataSource
        .getRepository(Appointment)
        .findOneByOrFail({ referenceCode: res.body.referenceCode });
      // Reception sees the typed name as the booked name.
      expect(stored).toMatchObject({
        patientId: omar.id,
        bookedName: 'Someone Else',
      });
    });

    it('parallel bookings of a new phone make one patient', async () => {
      const [a, b] = await Promise.all([
        book({ name: 'Omar Online', serviceId: examId }),
        book({
          name: 'Omar O',
          phone: '0101 234 5678',
          serviceId: examId,
          startAt: at('12:00'),
        }),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);

      const patients = await ctx.dataSource.getRepository(Patient).find();
      expect(patients).toHaveLength(1);
      const appointments = await ctx.dataSource
        .getRepository(Appointment)
        .find();
      expect(appointments.map((x) => x.patientId)).toEqual([
        patients[0].id,
        patients[0].id,
      ]);
    });

    it('reception books any service for anyone (the rule is for the website only)', async () => {
      const sara = await insertPatient(ctx.dataSource, 'Sara', '+201011111111');
      await request(server)
        .post('/api/v1/appointments')
        .set('Authorization', bearer(receptionist))
        .send({
          patientId: sara.id,
          doctorId,
          serviceId: physioId,
          startAt: at('10:00'),
        })
        .expect(201);
    });
  });

  it('GET /public/doctors marks the examination and lists it first', async () => {
    await ctx.dataSource.query(
      `UPDATE doctors SET is_public = true WHERE id = $1`,
      [doctorId],
    );
    const res = await request(server).get('/api/v1/public/doctors').expect(200);
    const [doctor] = res.body;
    expect(
      doctor.services.map((s: { name: string; isExamination: boolean }) => [
        s.name,
        s.isExamination,
      ]),
    ).toEqual([
      ['Examination', true],
      ['Physio', false],
    ]);
  });

  describe('the built-in examination service', () => {
    const asOwner = (method: 'get' | 'patch' | 'delete', path: string) =>
      request(server)
        [method](`/api/v1${path}`)
        .set('Authorization', bearer(owner));

    it('is edited and deactivated like any service, never deleted', async () => {
      const list = await asOwner('get', '/clinic-services').expect(200);
      expect(
        list.body.items.map((s: { name: string; isExamination: boolean }) => [
          s.name,
          s.isExamination,
        ]),
      ).toEqual(
        expect.arrayContaining([
          ['Examination', true],
          ['Physio', false],
        ]),
      );

      const refused = await asOwner(
        'delete',
        `/clinic-services/${examId}`,
      ).expect(422);
      expect(refused.body.code).toBe('SERVICE_IS_EXAMINATION');

      await asOwner('patch', `/clinic-services/${examId}`)
        .send({ name: 'كشف', basePrice: '200.00' })
        .expect(200);
      await asOwner('patch', `/clinic-services/${examId}/deactivate`).expect(
        200,
      );
      await asOwner('patch', `/clinic-services/${examId}/activate`).expect(200);
      await asOwner('delete', `/clinic-services/${physioId}`).expect(204);
    });

    it('the database keeps one, and never a deleted one', async () => {
      await expect(
        insertService(ctx.dataSource, { name: 'Second', isExamination: true }),
      ).rejects.toMatchObject({ driverError: { code: '23505' } });
      await expect(
        ctx.dataSource.query(
          `UPDATE clinic_services SET is_active = false, deleted_at = now() WHERE id = $1`,
          [examId],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });
  });
});
