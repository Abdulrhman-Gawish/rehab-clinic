import request from 'supertest';
import type { App } from 'supertest/types.js';
import { Gender } from '../src/common/enums/gender.enum.js';
import { UserRole } from '../src/common/enums/user-role.enum.js';
import { AuditLog } from '../src/modules/audit/entities/audit-log.entity.js';
import { Patient } from '../src/modules/patients/entities/patient.entity.js';
import {
  bearer,
  createLoggedInUser,
  type TestUser,
} from './utils/auth-helpers.js';
import {
  createLoggedInDoctor,
  insertPatient,
  insertService,
  insertVisit,
} from './utils/factories.js';
import {
  createTestApp,
  resetDatabase,
  type TestApp,
} from './utils/test-app.js';

type DoctorUser = TestUser & { doctorId: string };

const REPORT = {
  reportDate: '2026-12-01',
  medicalDiagnosis: '  L4-L5 disc bulge (MRI)  ',
  physiotherapyDiagnosis: 'Lumbar segmental hypomobility',
  problems: ['Low back pain', '  ', 'Limited lumbar flexion'],
  shortTermGoals: ['Reduce pain to 3/10'],
  longTermGoal: 'Return to work',
  treatmentMethods: ['PATIENT_EDUCATION', 'THERMAL_MODALITY'],
  frequency: '3 sessions / week',
  duration: '4 weeks',
  improvements: [],
  recommendations: ['Home core exercises'],
  specialConsiderations: '',
  clinicalNotes: 'Good adherence',
  supervisorName: '  Prof. DR.   Mohamed Y Gamal El-Din ',
};

describe('Medical reports (e2e)', () => {
  let ctx: TestApp;
  let server: App;
  let owner: TestUser;
  let receptionist: TestUser;
  // doctorA and doctorB both treat the patient; doctorC has never met them.
  let doctorA: DoctorUser;
  let doctorB: DoctorUser;
  let doctorC: DoctorUser;
  let patient: Patient;

  const as = (user: TestUser) => ({ Authorization: bearer(user) });
  const api = (path: string) => `/api/v1${path}`;

  const create = (
    by: TestUser,
    body: object = REPORT,
    patientId = patient.id,
  ) =>
    request(server)
      .post(api(`/patients/${patientId}/medical-reports`))
      .set(as(by))
      .send(body);
  const list = (by: TestUser, patientId = patient.id) =>
    request(server)
      .get(api(`/patients/${patientId}/medical-reports`))
      .set(as(by));
  const read = (id: string, by: TestUser) =>
    request(server)
      .get(api(`/medical-reports/${id}`))
      .set(as(by));
  const replace = (id: string, by: TestUser, body: object) =>
    request(server)
      .put(api(`/medical-reports/${id}`))
      .set(as(by))
      .send(body);
  const remove = (id: string, by: TestUser) =>
    request(server)
      .delete(api(`/medical-reports/${id}`))
      .set(as(by));
  const auditActions = async (entityId: string) =>
    (
      await ctx.dataSource.getRepository(AuditLog).find({
        where: { entityId },
        order: { createdAt: 'ASC' },
      })
    ).map((log) => log.action);

  beforeAll(async () => {
    ctx = await createTestApp();
    server = ctx.app.getHttpServer();
  });

  beforeEach(async () => {
    await resetDatabase(ctx.dataSource);
    owner = await createLoggedInUser(ctx.app, ctx.dataSource, UserRole.OWNER);
    receptionist = await createLoggedInUser(
      ctx.app,
      ctx.dataSource,
      UserRole.RECEPTIONIST,
    );
    doctorA = await createLoggedInDoctor(ctx.app, ctx.dataSource);
    doctorB = await createLoggedInDoctor(ctx.app, ctx.dataSource);
    doctorC = await createLoggedInDoctor(ctx.app, ctx.dataSource);
    patient = await insertPatient(ctx.dataSource, 'Mona Adel', '+201000000001');
    await ctx.dataSource.getRepository(Patient).update(patient.id, {
      patientCode: 'RH2900100001',
      dateOfBirth: '1990-01-01',
      gender: Gender.FEMALE,
    });
    const serviceId = (await insertService(ctx.dataSource, { name: 'Physio' }))
      .id;
    for (const doctor of [doctorA, doctorB]) {
      await insertVisit(ctx.dataSource, {
        patientId: patient.id,
        doctorId: doctor.doctorId,
        serviceId,
        attendedById: owner.id,
      });
    }
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('writes a report: trimmed, blank lines dropped, methods in the printed order, the patient attached', async () => {
    const res = await create(doctorA).expect(201);
    expect(res.body).toMatchObject({
      patientId: patient.id,
      reportDate: '2026-12-01',
      medicalDiagnosis: 'L4-L5 disc bulge (MRI)',
      problems: ['Low back pain', 'Limited lumbar flexion'],
      shortTermGoals: ['Reduce pain to 3/10'],
      treatmentMethods: ['THERMAL_MODALITY', 'PATIENT_EDUCATION'],
      improvements: [],
      specialConsiderations: null,
      supervisorName: 'Prof. DR. Mohamed Y Gamal El-Din',
      createdBy: { id: doctorA.id },
      updatedBy: { id: doctorA.id },
      patient: {
        id: patient.id,
        name: 'Mona Adel',
        patientCode: 'RH2900100001',
        dateOfBirth: '1990-01-01',
        gender: 'FEMALE',
      },
    });
    expect(await auditActions(res.body.id)).toEqual(['MEDICAL_REPORT_CREATED']);
    await read(res.body.id, owner).expect(200);
  });

  it('lists the newest report date first and pages', async () => {
    await create(owner, { ...REPORT, reportDate: '2026-10-01' }).expect(201);
    await create(owner, { ...REPORT, reportDate: '2026-12-01' }).expect(201);
    await create(owner, { ...REPORT, reportDate: '2026-11-01' }).expect(201);
    const res = await list(doctorB).expect(200);
    expect(res.body.meta.total).toBe(3);
    expect(
      res.body.items.map((r: { reportDate: string }) => r.reportDate),
    ).toEqual(['2026-12-01', '2026-11-01', '2026-10-01']);
  });

  it('is for the OWNER and the doctors who treat the patient only', async () => {
    const id = (await create(owner).expect(201)).body.id as string;

    await list(receptionist).expect(403);
    await create(receptionist).expect(403);
    await read(id, receptionist).expect(403);
    await request(server)
      .get(api(`/patients/${patient.id}/medical-reports`))
      .expect(401);

    // A doctor who never met the patient: as if neither existed.
    await list(doctorC).expect(404);
    await create(doctorC).expect(404);
    await read(id, doctorC).expect(404);
    await replace(id, doctorC, REPORT).expect(404);
    await remove(id, doctorC).expect(404);
  });

  it('replaces the whole report (fields left out are cleared) and audits only real changes', async () => {
    const id = (await create(doctorA).expect(201)).body.id as string;

    const res = await replace(id, doctorB, {
      reportDate: '2026-12-02',
      problems: ['Neck pain'],
      supervisorName: 'Dr. Mona',
    }).expect(200);
    expect(res.body).toMatchObject({
      reportDate: '2026-12-02',
      medicalDiagnosis: null,
      problems: ['Neck pain'],
      shortTermGoals: [],
      treatmentMethods: [],
      supervisorName: 'Dr. Mona',
      createdBy: { id: doctorA.id },
      updatedBy: { id: doctorB.id },
    });

    // The same content again changes nothing.
    await replace(id, owner, {
      reportDate: '2026-12-02',
      problems: ['Neck pain'],
      supervisorName: 'Dr. Mona',
    }).expect(200);
    expect(await auditActions(id)).toEqual([
      'MEDICAL_REPORT_CREATED',
      'MEDICAL_REPORT_UPDATED',
    ]);
    const update = await ctx.dataSource
      .getRepository(AuditLog)
      .findOneByOrFail({ entityId: id, action: 'MEDICAL_REPORT_UPDATED' });
    expect(update.newValues).toMatchObject({
      reportDate: '2026-12-02',
      problems: ['Neck pain'],
    });
  });

  it('rejects invalid reports', async () => {
    const { supervisorName: _unused, ...noSupervisor } = REPORT;
    await create(owner, noSupervisor).expect(400);
    await create(owner, { ...REPORT, supervisorName: '   ' }).expect(400);
    await create(owner, { ...REPORT, reportDate: '2026-13-01' }).expect(400);
    await create(owner, {
      ...REPORT,
      treatmentMethods: ['MASSAGE'],
    }).expect(400);
    await create(owner, {
      ...REPORT,
      treatmentMethods: ['THERMAL_MODALITY', 'THERMAL_MODALITY'],
    }).expect(400);
    await create(owner, {
      ...REPORT,
      problems: Array.from({ length: 11 }, (_, i) => `Problem ${i}`),
    }).expect(400);
    await create(owner, { ...REPORT, problems: ['x'.repeat(501)] }).expect(400);
    await create(owner, { ...REPORT, problems: 'Low back pain' }).expect(400);
    await create(owner, { ...REPORT, frequency: 'x'.repeat(101) }).expect(400);
  });

  it('is deleted by its author or the OWNER only, then is gone', async () => {
    const byA = (await create(doctorA).expect(201)).body.id as string;
    const byB = (await create(doctorB).expect(201)).body.id as string;

    await remove(byA, doctorB).expect(403);
    await remove(byA, doctorA).expect(204);
    await remove(byB, owner).expect(204);

    await read(byA, doctorA).expect(404);
    await replace(byA, doctorA, REPORT).expect(404);
    await remove(byA, doctorA).expect(404);
    expect((await list(owner).expect(200)).body.meta.total).toBe(0);
    expect(await auditActions(byA)).toEqual([
      'MEDICAL_REPORT_CREATED',
      'MEDICAL_REPORT_DELETED',
    ]);
  });

  it("shows in the patient's audit history", async () => {
    await create(doctorA).expect(201);
    const res = await request(server)
      .get(api(`/audit-logs?patientId=${patient.id}`))
      .set(as(owner))
      .expect(200);
    expect(
      res.body.items.map((log: { action: string }) => log.action),
    ).toContain('MEDICAL_REPORT_CREATED');
  });
});
