import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UserRole } from '../src/common/enums/user-role.enum.js';
import {
  AppointmentStatus,
  AppointmentType,
} from '../src/modules/appointments/appointment.enums.js';
import { AuditLog } from '../src/modules/audit/entities/audit-log.entity.js';
import { FileStorage } from '../src/common/storage/file-storage.service.js';
import { findOrphans } from '../src/common/storage/orphan-sweep.js';
import { ClinicalNote } from '../src/modules/clinical/entities/clinical-note.entity.js';
import { PatientAttachment } from '../src/modules/clinical/entities/patient-attachment.entity.js';
import type { Patient } from '../src/modules/patients/entities/patient.entity.js';
import type { Visit } from '../src/modules/visits/entities/visit.entity.js';
import { VisitStatus } from '../src/modules/visits/visit.enums.js';
import {
  bearer,
  createLoggedInUser,
  type TestUser,
} from './utils/auth-helpers.js';
import {
  createLoggedInDoctor,
  insertAppointment,
  insertPatient,
  insertService,
  insertVisit,
} from './utils/factories.js';
import { withFailingInserts } from './utils/db-failure.js';
import {
  createTestApp,
  resetDatabase,
  type TestApp,
} from './utils/test-app.js';

// Uploaded files go to a throw-away folder (git-ignored).
vi.hoisted(() => {
  process.env.STORAGE_LOCAL_PATH = '.tmp/e2e-storage';
});

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake x-ray'),
]);
const PDF = Buffer.from('%PDF-1.4\nlab report', 'ascii');

type DoctorUser = TestUser & { doctorId: string };

describe('Clinical records (e2e)', () => {
  let ctx: TestApp;
  let server: App;
  let owner: TestUser;
  // doctorA treats the patient (ACTIVE visit); doctorB only had a
  // cancelled appointment with them; doctorC has never met them.
  let doctorA: DoctorUser;
  let doctorB: DoctorUser;
  let doctorC: DoctorUser;
  let serviceId: string;
  let patient: Patient;
  let visit: Visit;

  const as = (user: TestUser) => ({ Authorization: bearer(user) });
  const api = (path: string) => `/api/v1${path}`;

  beforeAll(async () => {
    ctx = await createTestApp();
    server = ctx.app.getHttpServer();
  });

  beforeEach(async () => {
    await resetDatabase(ctx.dataSource);
    owner = await createLoggedInUser(ctx.app, ctx.dataSource, UserRole.OWNER);
    doctorA = await createLoggedInDoctor(ctx.app, ctx.dataSource);
    doctorB = await createLoggedInDoctor(ctx.app, ctx.dataSource);
    doctorC = await createLoggedInDoctor(ctx.app, ctx.dataSource);
    serviceId = (await insertService(ctx.dataSource, { name: 'Physio' })).id;
    patient = await insertPatient(ctx.dataSource, 'Mona Adel', '+201000000001');
    visit = await newVisit(doctorA, VisitStatus.ACTIVE);
    await insertAppointment(ctx.dataSource, {
      patientId: patient.id,
      doctorId: doctorB.doctorId,
      serviceId,
      startAt: new Date('2026-10-01T10:00:00Z'),
      status: AppointmentStatus.CANCELLED,
    });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  // ---------- helpers ----------

  function newVisit(
    doctor: DoctorUser,
    status: VisitStatus,
    attendedAt?: Date,
    patientId = patient.id,
  ): Promise<Visit> {
    return insertVisit(ctx.dataSource, {
      patientId,
      doctorId: doctor.doctorId,
      serviceId,
      attendedById: owner.id,
      status,
      attendedAt,
    });
  }

  // PUT saves the draft: created on the first save, replaced after.
  const writeNote = (visitId: string, by: TestUser, body: object = {}) =>
    request(server)
      .put(api(`/visits/${visitId}/note`))
      .set(as(by))
      .send(body);

  const sign = (visitId: string, by: TestUser, body?: object) => {
    const req = request(server)
      .post(api(`/visits/${visitId}/note/sign`))
      .set(as(by));
    return body ? req.send(body) : req;
  };

  const readNote = (visitId: string, by: TestUser) =>
    request(server)
      .get(api(`/visits/${visitId}/note`))
      .set(as(by));

  const addAddendum = (noteId: string, by: TestUser, content: string) =>
    request(server)
      .post(api(`/clinical-notes/${noteId}/addenda`))
      .set(as(by))
      .send({ content });

  async function signedNote(visitId: string, by: DoctorUser, text: string) {
    await writeNote(visitId, by, { assessment: text }).expect(200);
    return (await sign(visitId, by).expect(200)).body as {
      id: string;
      status: string;
    };
  }

  const upload = (
    by: TestUser,
    content: Buffer,
    name: string,
    fields: Record<string, string> = { title: 'Knee X-ray' },
    patientId = patient.id,
  ) => {
    const req = request(server)
      .post(api(`/patients/${patientId}/attachments`))
      .set(as(by));
    for (const [key, value] of Object.entries(fields)) req.field(key, value);
    return req.attach('file', content, name);
  };

  const download = (attachmentId: string, by: TestUser) =>
    request(server)
      .get(api(`/attachments/${attachmentId}/file`))
      .set(as(by))
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  // ---------- notes ----------

  describe('notes', () => {
    it("the visit's doctor writes a draft, edits it and signs it (audited)", async () => {
      const created = await writeNote(visit.id, doctorA, {
        chiefComplaint: 'Knee pain',
        painScore: 7,
      }).expect(200);
      expect(created.body).toMatchObject({
        patientId: patient.id,
        visit: { id: visit.id, service: { id: serviceId, name: 'Physio' } },
        doctor: { id: doctorA.doctorId },
        chiefComplaint: 'Knee pain',
        painScore: 7,
        assessment: null,
        status: 'DRAFT',
        signedAt: null,
        addenda: [],
      });

      // The whole draft is sent each time; painScore left out -> null.
      const edited = await writeNote(visit.id, doctorA, {
        chiefComplaint: 'Knee pain',
        assessment: 'Patellar tendinopathy',
        treatmentDone: 'Ultrasound, 10 min',
        plan: 'Eccentric squats daily',
      }).expect(200);
      expect(edited.body.id).toBe(created.body.id);
      const signed = await sign(visit.id, doctorA).expect(200);
      expect(signed.body).toMatchObject({
        chiefComplaint: 'Knee pain',
        assessment: 'Patellar tendinopathy',
        painScore: null,
        status: 'SIGNED',
        signedAt: expect.any(String),
      });

      const actions = (
        await ctx.dataSource.getRepository(AuditLog).find({
          where: { entityId: created.body.id },
          order: { createdAt: 'ASC' },
        })
      ).map((log) => log.action);
      expect(actions).toEqual([
        'CLINICAL_NOTE_CREATED',
        'CLINICAL_NOTE_UPDATED',
        'CLINICAL_NOTE_SIGNED',
      ]);
    });

    it('only on ACTIVE visits, any day after the visit', async () => {
      const other = await insertPatient(ctx.dataSource, 'Ali', '+201000000002');
      const voided = await newVisit(
        doctorC,
        VisitStatus.VOIDED,
        undefined,
        other.id,
      );
      const res = await writeNote(voided.id, doctorC).expect(422);
      expect(res.body.code).toBe('NOTE_NOT_ALLOWED');

      const lastWeek = await newVisit(
        doctorC,
        VisitStatus.ACTIVE,
        new Date(Date.now() - 7 * 24 * 3600_000),
        other.id,
      );
      await writeNote(lastWeek.id, doctorC).expect(200);
    });

    it("only the visit's doctor writes its note (others get 404)", async () => {
      await writeNote(visit.id, doctorB).expect(404);
      await writeNote(visit.id, doctorA, { assessment: 'x' }).expect(200);
      await writeNote(visit.id, doctorB, { assessment: 'hacked' }).expect(404);
      await sign(visit.id, doctorB).expect(404);
    });

    it('one note per visit: parallel first saves create exactly one', async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          writeNote(visit.id, doctorA, { assessment: `Version ${i}` }),
        ),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      expect(
        await ctx.dataSource
          .getRepository(ClinicalNote)
          .countBy({ visitId: visit.id }),
      ).toBe(1);
    });

    it('blank text clears a field (cleared textarea -> null)', async () => {
      await writeNote(visit.id, doctorA, {
        assessment: 'Sprain',
        plan: 'Rest',
      }).expect(200);
      const cleared = await writeNote(visit.id, doctorA, {
        assessment: '  Sprain  ',
        plan: '   ',
        progress: '',
      }).expect(200);
      expect(cleared.body).toMatchObject({
        assessment: 'Sprain',
        plan: null,
        progress: null,
      });
    });

    it('sign can save the final fields in the same call', async () => {
      const signed = await sign(visit.id, doctorA, {
        assessment: 'Final assessment',
        painScore: 3,
      }).expect(200);
      expect(signed.body).toMatchObject({
        assessment: 'Final assessment',
        painScore: 3,
        status: 'SIGNED',
      });
      const actions = (
        await ctx.dataSource.getRepository(AuditLog).find({
          where: { entityId: signed.body.id },
          order: { createdAt: 'ASC' },
        })
      ).map((log) => log.action);
      expect(actions).toEqual([
        'CLINICAL_NOTE_CREATED',
        'CLINICAL_NOTE_SIGNED',
      ]);
      // Signing again is refused, and saves nothing it was sent.
      const again = await sign(visit.id, doctorA, {
        assessment: 'Changed',
      }).expect(422);
      expect(again.body.code).toBe('NOTE_SIGNED');
      expect((await readNote(visit.id, doctorA)).body.assessment).toBe(
        'Final assessment',
      );
    });

    it('no field is required to sign: a note with any fields, or none yet, can be signed', async () => {
      await writeNote(visit.id, doctorA, {
        chiefComplaint: 'Back pain',
      }).expect(200);
      await sign(visit.id, doctorA).expect(200);

      // No note yet: an empty note is created and signed.
      const other = await newVisit(doctorA, VisitStatus.ACTIVE);
      const empty = await sign(other.id, doctorA).expect(200);
      expect(empty.body).toMatchObject({
        status: 'SIGNED',
        chiefComplaint: null,
        assessment: null,
        treatmentDone: null,
        painScore: null,
      });
    });

    it('a signed note stays editable by its doctor (still SIGNED, every change audited); addenda by any doctor with access', async () => {
      const note = await signedNote(visit.id, doctorA, 'Sprain');
      const signedAt = (await readNote(visit.id, doctorA)).body.signedAt;

      const edited = await writeNote(visit.id, doctorA, {
        assessment: 'Grade 2 sprain',
        plan: 'Rest',
      }).expect(200);
      expect(edited.body).toMatchObject({
        id: note.id,
        status: 'SIGNED',
        signedAt,
        assessment: 'Grade 2 sprain',
        plan: 'Rest',
      });
      // Only the visit's doctor edits it, signed or not.
      await writeNote(visit.id, doctorB, { assessment: 'x' }).expect(404);
      await writeNote(visit.id, owner, { assessment: 'x' }).expect(403);

      const logs = await ctx.dataSource.getRepository(AuditLog).find({
        where: { entityId: note.id },
        order: { createdAt: 'ASC' },
      });
      expect(logs.map((log) => log.action)).toEqual([
        'CLINICAL_NOTE_CREATED',
        'CLINICAL_NOTE_SIGNED',
        'CLINICAL_NOTE_UPDATED',
      ]);
      expect(logs[2]).toMatchObject({
        userId: doctorA.id,
        oldValues: { assessment: 'Sprain', plan: null },
        newValues: { assessment: 'Grade 2 sprain', plan: 'Rest' },
        createdAt: expect.any(Date),
      });

      await addAddendum(note.id, doctorA, 'Swelling down on day 3').expect(201);
      const res = await addAddendum(
        note.id,
        doctorB,
        'Seen for follow-up',
      ).expect(201);
      expect(res.body.assessment).toBe('Grade 2 sprain');
      expect(res.body.addenda).toMatchObject([
        { doctor: { id: doctorA.doctorId }, content: 'Swelling down on day 3' },
        { doctor: { id: doctorB.doctorId }, content: 'Seen for follow-up' },
      ]);
    });

    it('no note yet is 200 null; a draft is visible to its author and the owner only (NOTE_NOT_VISIBLE)', async () => {
      const none = await readNote(visit.id, doctorA).expect(200);
      expect(none.body).toBeNull();
      const draft = (
        await writeNote(visit.id, doctorA, { assessment: 'Unsure yet' }).expect(
          200,
        )
      ).body;
      await readNote(visit.id, doctorA).expect(200);
      const hidden = await readNote(visit.id, doctorB).expect(404);
      expect(hidden.body.code).toBe('NOTE_NOT_VISIBLE');
      const ownerView = await readNote(visit.id, owner).expect(200);
      expect(ownerView.body).toMatchObject({
        id: draft.id,
        status: 'DRAFT',
        assessment: 'Unsure yet',
        doctor: { id: doctorA.doctorId },
        visit: { id: visit.id },
      });
      await addAddendum(draft.id, doctorB, 'Nope').expect(404);
      const own = await addAddendum(draft.id, doctorA, 'Too early').expect(422);
      expect(own.body.code).toBe('NOTE_NOT_SIGNED');

      // Clinical history and the notes list: doctors get signed notes only;
      // the owner also the drafts.
      const history = (by: TestUser) =>
        request(server)
          .get(api(`/patients/${patient.id}/clinical-history`))
          .set(as(by))
          .expect(200);
      const notes = (by: TestUser) =>
        request(server)
          .get(api(`/patients/${patient.id}/clinical-notes`))
          .set(as(by))
          .expect(200);
      expect((await history(doctorA)).body.notes.items).toEqual([]);
      expect((await history(doctorB)).body.notes.items).toEqual([]);
      expect((await history(owner)).body.notes.items).toMatchObject([
        { id: draft.id, status: 'DRAFT', assessment: 'Unsure yet' },
      ]);
      expect((await notes(doctorA)).body.meta.total).toBe(0);
      expect((await notes(owner)).body.items).toMatchObject([
        { id: draft.id, status: 'DRAFT' },
      ]);

      await sign(visit.id, doctorA).expect(200);
      await readNote(visit.id, doctorB).expect(200);
      await readNote(visit.id, owner).expect(200);
    });

    it("the owner reads drafts but can't write, save, sign or add addenda", async () => {
      const draft = (
        await writeNote(visit.id, doctorA, { assessment: 'Draft text' }).expect(
          200,
        )
      ).body;
      await writeNote(visit.id, owner, { assessment: 'Edited' }).expect(403);
      await sign(visit.id, owner, { assessment: 'Edited' }).expect(403);
      await addAddendum(draft.id, owner, 'Owner remark').expect(403);
      // Nor create a note on a visit that has none.
      const empty = await newVisit(doctorA, VisitStatus.ACTIVE);
      await writeNote(empty.id, owner, { assessment: 'x' }).expect(403);
      expect(
        await ctx.dataSource
          .getRepository(ClinicalNote)
          .countBy({ visitId: empty.id }),
      ).toBe(0);

      const note = await ctx.dataSource
        .getRepository(ClinicalNote)
        .findOneByOrFail({ id: draft.id });
      expect(note).toMatchObject({ status: 'DRAFT', assessment: 'Draft text' });

      // Once signed, the owner still can't edit it or add addenda.
      await sign(visit.id, doctorA).expect(200);
      await writeNote(visit.id, owner, { assessment: 'Edited' }).expect(403);
      await addAddendum(draft.id, owner, 'Owner remark').expect(403);
    });

    it('the queue shows whether each visit has a note, and its status', async () => {
      const queue = async () =>
        (
          await request(server)
            .get(api('/visits/queue'))
            .set(as(doctorA))
            .expect(200)
        ).body as { visitId: string; hasNote: boolean; noteStatus: string }[];

      expect(await queue()).toMatchObject([
        { visitId: visit.id, hasNote: false, noteStatus: null },
      ]);
      await writeNote(visit.id, doctorA, { assessment: 'x' }).expect(200);
      expect(await queue()).toMatchObject([
        { hasNote: true, noteStatus: 'DRAFT' },
      ]);
      await sign(visit.id, doctorA).expect(200);
      expect(await queue()).toMatchObject([{ noteStatus: 'SIGNED' }]);
    });

    it('database CHECKs reject invalid notes', async () => {
      const base = {
        visitId: visit.id,
        patientId: patient.id,
        doctorId: doctorA.doctorId,
        status: 'DRAFT' as never,
        signedAt: null,
      };
      for (const bad of [
        { painScore: 11 },
        { painScore: -1 },
        { status: 'SIGNED' as never },
      ]) {
        await expect(
          ctx.dataSource
            .getRepository(ClinicalNote)
            .insert({ ...base, ...bad }),
        ).rejects.toMatchObject({ driverError: { code: '23514' } });
      }
    });
  });

  // ---------- notes by appointment type ----------

  describe('notes by appointment type', () => {
    let receptionist: TestUser;
    let day = 0;

    beforeEach(async () => {
      receptionist = await createLoggedInUser(
        ctx.app,
        ctx.dataSource,
        UserRole.RECEPTIONIST,
      );
    });

    // An attended appointment of this type and its visit (the visit takes
    // the appointment's type). Each on its own day, so they never overlap.
    async function typedVisit(type: AppointmentType | null) {
      day += 1;
      const appointment = await insertAppointment(ctx.dataSource, {
        patientId: patient.id,
        doctorId: doctorA.doctorId,
        serviceId,
        startAt: new Date(Date.UTC(2026, 8, day, 8)),
        status: AppointmentStatus.ATTENDED,
        type,
      });
      const typed = await insertVisit(ctx.dataSource, {
        patientId: patient.id,
        doctorId: doctorA.doctorId,
        serviceId,
        attendedById: owner.id,
        appointmentId: appointment.id,
      });
      return { appointment, visit: typed };
    }

    const changeType = (appointmentId: string, type: AppointmentType) =>
      request(server)
        .patch(api(`/appointments/${appointmentId}/type`))
        .set(as(receptionist))
        .send({ type })
        .expect(200);

    it("each type has its own fields; other types' fields are refused (NOTE_FIELDS_NOT_IN_TYPE) and nothing is saved", async () => {
      const exam = await typedVisit(AppointmentType.EXAMINATION);
      const saved = await writeNote(exam.visit.id, doctorA, {
        chiefComplaint: 'Knee pain',
        assessment: 'Swollen, limited flexion',
        diagnosis: 'Meniscus tear',
        plan: 'MRI, then physiotherapy',
        painScore: 6,
      }).expect(200);
      expect(saved.body).toMatchObject({
        type: 'EXAMINATION',
        chiefComplaint: 'Knee pain',
        diagnosis: 'Meniscus tear',
        plan: 'MRI, then physiotherapy',
        painScore: 6,
        treatmentDone: null,
        progress: null,
      });
      const refused = await writeNote(exam.visit.id, doctorA, {
        diagnosis: 'Changed',
        treatmentDone: 'Massage',
      }).expect(422);
      expect(refused.body).toMatchObject({
        code: 'NOTE_FIELDS_NOT_IN_TYPE',
        details: { type: 'EXAMINATION', fields: ['treatmentDone'] },
      });
      expect((await readNote(exam.visit.id, doctorA)).body.diagnosis).toBe(
        'Meniscus tear',
      );

      const session = await typedVisit(AppointmentType.SESSION);
      await writeNote(session.visit.id, doctorA, {
        treatmentDone: 'Manual therapy',
        progress: 'Walks without a limp',
        painScore: 3,
      }).expect(200);
      const nullToo = await writeNote(session.visit.id, doctorA, {
        assessment: 'x',
        diagnosis: null,
      }).expect(422);
      expect(nullToo.body.details.fields).toEqual(['assessment', 'diagnosis']);

      const followUp = await typedVisit(AppointmentType.FOLLOW_UP);
      const fu = await writeNote(followUp.visit.id, doctorA, {
        assessment: 'Improving',
        progress: 'Half the pain',
        plan: 'Continue exercises',
        painScore: 2,
      }).expect(200);
      expect(fu.body.type).toBe('FOLLOW_UP');
      await writeNote(followUp.visit.id, doctorA, {
        chiefComplaint: 'x',
      }).expect(422);

      // Sign refuses them too, before anything is saved.
      const fresh = await typedVisit(AppointmentType.SESSION);
      await sign(fresh.visit.id, doctorA, { diagnosis: 'x' }).expect(422);
      await readNote(fresh.visit.id, doctorA)
        .expect(200)
        .expect(({ body }) => expect(body).toBeNull());
    });

    it('a walk-in uses its own type; a visit whose type is not set has every field', async () => {
      const walkIn = await insertVisit(ctx.dataSource, {
        patientId: patient.id,
        doctorId: doctorA.doctorId,
        serviceId,
        attendedById: owner.id,
        type: AppointmentType.SESSION,
      });
      await writeNote(walkIn.id, doctorA, { diagnosis: 'x' }).expect(422);
      const session = await writeNote(walkIn.id, doctorA, {
        treatmentDone: 'TENS',
      }).expect(200);
      expect(session.body.type).toBe('SESSION');

      // `visit` is a walk-in from before types (not set).
      const all = await writeNote(visit.id, doctorA, {
        chiefComplaint: 'a',
        assessment: 'b',
        diagnosis: 'c',
        treatmentDone: 'd',
        progress: 'e',
        plan: 'f',
        painScore: 1,
      }).expect(200);
      expect(all.body).toMatchObject({
        type: null,
        diagnosis: 'c',
        treatmentDone: 'd',
        painScore: 1,
      });
      // So is an appointment from before types.
      const legacy = await typedVisit(null);
      await writeNote(legacy.visit.id, doctorA, {
        diagnosis: 'x',
        treatmentDone: 'y',
      }).expect(200);
    });

    it("a type change keeps every value: the new type's fields become editable, the others stay read-only", async () => {
      const { appointment, visit: typed } = await typedVisit(
        AppointmentType.EXAMINATION,
      );
      await writeNote(typed.id, doctorA, {
        chiefComplaint: 'Back pain',
        diagnosis: 'Disc herniation',
        plan: 'Core exercises',
        painScore: 7,
      }).expect(200);
      await sign(typed.id, doctorA).expect(200);

      await changeType(appointment.id, AppointmentType.SESSION);
      expect((await readNote(typed.id, doctorA)).body).toMatchObject({
        type: 'SESSION',
        status: 'SIGNED',
        chiefComplaint: 'Back pain',
        diagnosis: 'Disc herniation',
        plan: 'Core exercises',
        painScore: 7,
      });
      // Saving the session's fields leaves the examination's as they were.
      const edited = await writeNote(typed.id, doctorA, {
        treatmentDone: 'Traction',
        progress: 'Less pain',
        painScore: 5,
      }).expect(200);
      expect(edited.body).toMatchObject({
        status: 'SIGNED',
        treatmentDone: 'Traction',
        progress: 'Less pain',
        painScore: 5,
        chiefComplaint: 'Back pain',
        diagnosis: 'Disc herniation',
        plan: 'Core exercises',
      });
      await writeNote(typed.id, doctorA, { diagnosis: 'Changed' }).expect(422);

      // Back to an examination: its fields are editable again (replaced as
      // a whole), the session's are kept.
      await changeType(appointment.id, AppointmentType.EXAMINATION);
      const back = await writeNote(typed.id, doctorA, {
        chiefComplaint: 'Back pain',
        diagnosis: 'L5 disc herniation',
        painScore: 5,
      }).expect(200);
      expect(back.body).toMatchObject({
        type: 'EXAMINATION',
        diagnosis: 'L5 disc herniation',
        plan: null,
        treatmentDone: 'Traction',
        progress: 'Less pain',
      });

      // The medical history shows the current type with every value.
      const list = await request(server)
        .get(api(`/patients/${patient.id}/clinical-notes`))
        .set(as(doctorB))
        .expect(200);
      expect(list.body.items).toMatchObject([
        { id: back.body.id, type: 'EXAMINATION', treatmentDone: 'Traction' },
      ]);
    });

    it("notes carry their visit's attachments; the attachment list filters by visit", async () => {
      const { visit: exam } = await typedVisit(AppointmentType.EXAMINATION);
      await writeNote(exam.id, doctorA, { diagnosis: 'Fracture' }).expect(200);
      const linked = await upload(doctorA, PNG, 'xray.png', {
        title: 'Wrist X-ray',
        visitId: exam.id,
      }).expect(201);
      await upload(doctorA, PDF, 'lab.pdf', { title: 'Lab report' }).expect(
        201,
      );

      const note = (await readNote(exam.id, doctorA).expect(200)).body;
      expect(note.attachments).toMatchObject([
        {
          id: linked.body.id,
          title: 'Wrist X-ray',
          visitId: exam.id,
          mimeType: 'image/png',
          uploadedBy: { id: doctorA.id },
        },
      ]);
      const ofVisit = await request(server)
        .get(api(`/patients/${patient.id}/attachments?visitId=${exam.id}`))
        .set(as(doctorA))
        .expect(200);
      expect(ofVisit.body.meta.total).toBe(1);
      expect(ofVisit.body.items[0].id).toBe(linked.body.id);
      const all = await request(server)
        .get(api(`/patients/${patient.id}/attachments`))
        .set(as(doctorA))
        .expect(200);
      expect(all.body.meta.total).toBe(2);
    });

    it("notes and attachments filter by their visit's type (an appointment's or a walk-in's own, NONE = not set); the counts match", async () => {
      const { visit: exam } = await typedVisit(AppointmentType.EXAMINATION);
      const { appointment: followUpAppointment, visit: followUp } =
        await typedVisit(AppointmentType.FOLLOW_UP);
      const { visit: session } = await typedVisit(AppointmentType.SESSION);
      const { visit: legacy } = await typedVisit(null);
      const walkIn = await insertVisit(ctx.dataSource, {
        patientId: patient.id,
        doctorId: doctorA.doctorId,
        serviceId,
        attendedById: owner.id,
        type: AppointmentType.SESSION,
        attendedAt: new Date(Date.UTC(2026, 9, 1, 8)),
      });
      for (const v of [exam, followUp, session, walkIn]) {
        await writeNote(v.id, doctorA, { painScore: 3 }).expect(200);
        await sign(v.id, doctorA).expect(200);
      }
      // A draft: the OWNER reads it, doctors don't.
      await writeNote(legacy.id, doctorA, { painScore: 5 }).expect(200);
      const files = [
        await upload(doctorA, PNG, 'a.png', {
          title: 'X-ray',
          visitId: exam.id,
        }),
        await upload(doctorA, PDF, 'b.pdf', {
          title: 'Report',
          visitId: exam.id,
        }),
        await upload(doctorA, PDF, 'c.pdf', {
          title: 'Plan',
          visitId: walkIn.id,
        }),
        await upload(doctorA, PDF, 'd.pdf', { title: 'Old labs' }),
      ];
      for (const file of files) expect(file.status).toBe(201);
      expect(files.map((f) => f.body.visitType)).toEqual([
        'EXAMINATION',
        'EXAMINATION',
        'SESSION',
        null,
      ]);

      const notesOf = async (query: string, by: TestUser = doctorA) =>
        (
          await request(server)
            .get(api(`/patients/${patient.id}/clinical-notes${query}`))
            .set(as(by))
            .expect(200)
        ).body as {
          items: { visit: { id: string } }[];
          meta: { total: number };
        };
      const ids = async (query: string, by?: TestUser) =>
        (await notesOf(query, by)).items.map((n) => n.visit.id);

      expect(await ids('?type=EXAMINATION')).toEqual([exam.id]);
      // Newest visit first: typedVisit's visits are attended now, the walk-in
      // on 1 October.
      expect(await ids('?type=SESSION')).toEqual([session.id, walkIn.id]);
      expect(await ids('?type=EXAMINATION&type=FOLLOW_UP')).toEqual([
        followUp.id,
        exam.id,
      ]);
      expect(await ids('?type=EXAMINATION,FOLLOW_UP')).toHaveLength(2);
      expect(await ids('?type=NONE')).toEqual([]);
      expect(await ids('?type=NONE', owner)).toEqual([legacy.id]);
      expect((await notesOf('')).meta.total).toBe(4);
      const paged = await notesOf('?type=SESSION&limit=1&page=2');
      expect(paged.meta.total).toBe(2);
      expect(paged.items.map((n) => n.visit.id)).toEqual([walkIn.id]);

      const filesOf = async (query: string) =>
        (
          await request(server)
            .get(api(`/patients/${patient.id}/attachments${query}`))
            .set(as(doctorA))
            .expect(200)
        ).body as { items: { title: string; visitType: string | null }[] };
      expect((await filesOf('?type=EXAMINATION')).items).toMatchObject([
        { title: 'Report', visitType: 'EXAMINATION' },
        { title: 'X-ray', visitType: 'EXAMINATION' },
      ]);
      expect(
        (await filesOf('?type=SESSION')).items.map((f) => f.title),
      ).toEqual(['Plan']);
      // A file not linked to a visit has no type: only the unfiltered list.
      expect((await filesOf('?type=NONE')).items).toEqual([]);
      expect((await filesOf('')).items.map((f) => f.visitType)).toEqual([
        null,
        'SESSION',
        'EXAMINATION',
        'EXAMINATION',
      ]);

      const counts = async (by: TestUser) =>
        (
          await request(server)
            .get(api(`/patients/${patient.id}/clinical-type-counts`))
            .set(as(by))
            .expect(200)
        ).body;
      expect(await counts(doctorA)).toEqual({
        notes: { EXAMINATION: 1, FOLLOW_UP: 1, SESSION: 2, NONE: 0 },
        attachments: { EXAMINATION: 2, FOLLOW_UP: 0, SESSION: 1, NONE: 0 },
        unlinkedAttachments: 1,
      });
      expect((await counts(owner)).notes.NONE).toBe(1);

      // The filter follows a type change at reception.
      await changeType(followUpAppointment.id, AppointmentType.EXAMINATION);
      expect(await ids('?type=EXAMINATION')).toEqual([followUp.id, exam.id]);
      expect((await counts(doctorA)).notes).toMatchObject({
        EXAMINATION: 2,
        FOLLOW_UP: 0,
      });

      // Unknown types are 400; the usual access rules apply.
      for (const path of ['clinical-notes', 'attachments']) {
        await request(server)
          .get(api(`/patients/${patient.id}/${path}?type=CONSULTATION`))
          .set(as(doctorA))
          .expect(400);
      }
      await request(server)
        .get(api(`/patients/${patient.id}/clinical-type-counts`))
        .set(as(receptionist))
        .expect(403);
      await request(server)
        .get(api(`/patients/${patient.id}/clinical-type-counts`))
        .set(as(doctorC))
        .expect(404);
    });

    it('reception never reads notes, before or after changing the type', async () => {
      const { appointment, visit: typed } = await typedVisit(
        AppointmentType.FOLLOW_UP,
      );
      await signedNote(typed.id, doctorA, 'Seen'); // an assessment
      await changeType(appointment.id, AppointmentType.SESSION);
      await readNote(typed.id, receptionist).expect(403);
      await request(server)
        .get(api(`/patients/${patient.id}/clinical-notes`))
        .set(as(receptionist))
        .expect(403);
      // The appointment it reads has no clinical data.
      const res = await request(server)
        .get(api(`/appointments/${appointment.id}`))
        .set(as(receptionist))
        .expect(200);
      expect(res.body.type).toBe('SESSION');
      expect(JSON.stringify(res.body)).not.toContain('Seen');
    });
  });

  // ---------- needs attention ----------

  describe('needs-attention', () => {
    const needsAttention = (by: TestUser, query = '') =>
      request(server)
        .get(api(`/clinical-notes/needs-attention${query}`))
        .set(as(by))
        .expect(200);

    it('ACTIVE visits without a signed note, oldest first: doctor own, owner all', async () => {
      const other = await insertPatient(ctx.dataSource, 'Ali', '+201000000002');
      const old = await newVisit(
        doctorA,
        VisitStatus.ACTIVE,
        new Date('2026-10-01T08:00:00Z'),
        other.id,
      );
      const signed = await newVisit(doctorA, VisitStatus.ACTIVE, undefined);
      await signedNote(signed.id, doctorA, 'Done');
      await newVisit(doctorA, VisitStatus.VOIDED);
      const ofB = await newVisit(
        doctorB,
        VisitStatus.ACTIVE,
        new Date('2026-10-02T08:00:00Z'),
      );
      await writeNote(visit.id, doctorA, { assessment: 'Draft' }).expect(200);

      const own = await needsAttention(doctorA);
      expect(own.body.meta.total).toBe(2);
      expect(own.body.items).toMatchObject([
        {
          visitId: old.id,
          visitDate: expect.stringMatching(/^2026-10-01T11:00:00\+03:00$/),
          patient: { id: other.id, name: 'Ali' },
          service: { id: serviceId, name: 'Physio' },
          doctor: { id: doctorA.doctorId },
          noteStatus: null,
        },
        { visitId: visit.id, noteStatus: 'DRAFT' },
      ]);

      const all = await needsAttention(owner);
      expect(all.body.items.map((e: { visitId: string }) => e.visitId)).toEqual(
        [old.id, ofB.id, visit.id],
      );
      const onlyB = await needsAttention(
        owner,
        `?doctorId=${doctorB.doctorId}`,
      );
      expect(onlyB.body.items).toMatchObject([{ visitId: ofB.id }]);
      // A doctor's filter is always their own.
      const ignored = await needsAttention(
        doctorB,
        `?doctorId=${doctorA.doctorId}`,
      );
      expect(ignored.body.items).toMatchObject([{ visitId: ofB.id }]);
    });

    it('pages after the doctor filter and the doctor scope, oldest first, each visit once', async () => {
      const first = await newVisit(
        doctorA,
        VisitStatus.ACTIVE,
        new Date('2026-10-01T08:00:00Z'),
      );
      const second = await newVisit(
        doctorA,
        VisitStatus.ACTIVE,
        new Date('2026-10-03T08:00:00Z'),
      );
      await newVisit(
        doctorB,
        VisitStatus.ACTIVE,
        new Date('2026-10-02T08:00:00Z'),
      );
      const expected = [first.id, second.id, visit.id];

      // The owner filtering on doctorA and doctorA themselves see the same pages.
      for (const [by, filter] of [
        [owner, `&doctorId=${doctorA.doctorId}`],
        [doctorA, ''],
      ] as const) {
        const seen: string[] = [];
        for (const n of [1, 2, 3]) {
          const res = await needsAttention(by, `?limit=1&page=${n}${filter}`);
          expect(res.body.meta).toEqual({
            page: n,
            limit: 1,
            total: 3,
            totalPages: 3,
          });
          seen.push(
            ...res.body.items.map((e: { visitId: string }) => e.visitId),
          );
        }
        expect(seen).toEqual(expected);
        const past = await needsAttention(by, `?limit=1&page=4${filter}`);
        expect(past.body.items).toEqual([]);
      }
    });
  });

  // ---------- access ----------

  it('a doctor with no appointment or visit with the patient gets 404 everywhere', async () => {
    const note = await signedNote(visit.id, doctorA, 'Sprain');
    const attachment = (await upload(doctorA, PNG, 'xray.png').expect(201))
      .body;

    const p = `/patients/${patient.id}`;
    await request(server)
      .get(api(`${p}/medical-info`))
      .set(as(doctorC))
      .expect(404);
    await request(server)
      .put(api(`${p}/medical-info`))
      .set(as(doctorC))
      .send({ allergies: 'None' })
      .expect(404);
    await request(server)
      .get(api(`${p}/clinical-history`))
      .set(as(doctorC))
      .expect(404);
    await request(server)
      .get(api(`${p}/clinical-notes`))
      .set(as(doctorC))
      .expect(404);
    await request(server)
      .get(api(`${p}/attachments`))
      .set(as(doctorC))
      .expect(404);
    await upload(doctorC, PNG, 'xray.png').expect(404);
    await download(attachment.id, doctorC).expect(404);
    await readNote(visit.id, doctorC).expect(404);
    await addAddendum(note.id, doctorC, 'Hi').expect(404);

    // Any relationship counts, even a cancelled appointment (doctorB).
    await request(server)
      .get(api(`${p}/clinical-history`))
      .set(as(doctorB))
      .expect(200);
  });

  // ---------- medical info ----------

  it('medical info: empty until the first save, replaced by any doctor with access, audited', async () => {
    const path = api(`/patients/${patient.id}/medical-info`);
    const empty = await request(server).get(path).set(as(owner)).expect(200);
    expect(empty.body).toMatchObject({
      patientId: patient.id,
      allergies: null,
      updatedBy: null,
      updatedAt: null,
    });

    await request(server)
      .put(path)
      .set(as(doctorA))
      .send({ allergies: 'Penicillin', currentMedications: 'Ibuprofen' })
      .expect(200);
    const replaced = await request(server)
      .put(path)
      .set(as(doctorB))
      .send({
        allergies: 'Penicillin',
        chronicConditions: 'Diabetes',
        notes: '   ',
      })
      .expect(200);
    expect(replaced.body).toMatchObject({
      allergies: 'Penicillin',
      chronicConditions: 'Diabetes',
      currentMedications: null, // left out -> cleared
      notes: null, // blank -> cleared
      updatedBy: { id: doctorB.id, name: expect.any(String) },
      updatedAt: expect.any(String),
    });

    const logs = await ctx.dataSource.getRepository(AuditLog).find({
      where: { action: 'PATIENT_MEDICAL_INFO_UPDATED', entityId: patient.id },
      order: { createdAt: 'ASC' },
    });
    expect(logs.map((l) => l.userId)).toEqual([doctorA.id, doctorB.id]);
    expect(logs[1]).toMatchObject({
      oldValues: { chronicConditions: null, currentMedications: 'Ibuprofen' },
      newValues: { chronicConditions: 'Diabetes', currentMedications: null },
    });
  });

  // ---------- history ----------

  it("clinical history: medical info, every doctor's signed notes (newest first) with addenda, and attachments", async () => {
    const older = await newVisit(
      doctorB,
      VisitStatus.ACTIVE,
      new Date('2026-10-20T08:00:00Z'),
    );
    const first = await signedNote(older.id, doctorB, 'Initial assessment');
    await addAddendum(first.id, doctorA, 'Reviewed').expect(201);
    await signedNote(visit.id, doctorA, 'Second session');
    await request(server)
      .put(api(`/patients/${patient.id}/medical-info`))
      .set(as(doctorA))
      .send({ allergies: 'Latex' })
      .expect(200);
    await upload(doctorA, PNG, 'xray.png', {
      title: 'X-ray',
      visitId: visit.id,
    }).expect(201);

    const res = await request(server)
      .get(api(`/patients/${patient.id}/clinical-history?limit=1`))
      .set(as(owner))
      .expect(200);
    expect(res.body.medicalInfo.allergies).toBe('Latex');
    expect(res.body.attachments).toMatchObject([
      { title: 'X-ray', visitId: visit.id, mimeType: 'image/png' },
    ]);
    expect(res.body.notes.meta).toMatchObject({ total: 2, totalPages: 2 });
    expect(res.body.notes.items).toMatchObject([
      { assessment: 'Second session', doctor: { id: doctorA.doctorId } },
    ]);

    const page2 = await request(server)
      .get(api(`/patients/${patient.id}/clinical-history?limit=1&page=2`))
      .set(as(doctorA))
      .expect(200);
    expect(page2.body.notes.items).toMatchObject([
      {
        assessment: 'Initial assessment',
        doctor: { id: doctorB.doctorId },
        visit: {
          id: older.id,
          date: expect.stringMatching(/^2026-10-20T/),
          service: { name: 'Physio' },
        },
        addenda: [{ doctor: { id: doctorA.doctorId }, content: 'Reviewed' }],
      },
    ]);
  });

  it("clinical notes: every doctor's notes on their own, newest visit first, one page at a time", async () => {
    const older = await newVisit(
      doctorB,
      VisitStatus.ACTIVE,
      new Date('2026-10-20T08:00:00Z'),
    );
    const first = await signedNote(older.id, doctorB, 'Initial assessment');
    await addAddendum(first.id, doctorA, 'Reviewed').expect(201);
    const second = await signedNote(visit.id, doctorA, 'Second session');

    const page = (n: number) =>
      request(server)
        .get(api(`/patients/${patient.id}/clinical-notes?limit=1&page=${n}`))
        .set(as(doctorA))
        .expect(200);
    const page1 = await page(1);
    expect(page1.body).toMatchObject({
      items: [{ id: second.id, assessment: 'Second session' }],
      meta: { page: 1, limit: 1, total: 2, totalPages: 2 },
    });
    const page2 = await page(2);
    expect(page2.body.items).toMatchObject([
      {
        id: first.id,
        doctor: { id: doctorB.doctorId },
        visit: { id: older.id, service: { name: 'Physio' } },
        addenda: [{ doctor: { id: doctorA.doctorId }, content: 'Reviewed' }],
      },
    ]);
    expect((await page(3)).body.items).toEqual([]);
  });

  // ---------- attachments ----------

  it('attachments: uploaded by doctors with access and the owner, private, type-checked', async () => {
    const xray = await upload(doctorA, PNG, 'xray.png', {
      title: 'Knee X-ray',
      visitId: visit.id,
    }).expect(201);
    expect(xray.body).toMatchObject({
      patientId: patient.id,
      visitId: visit.id,
      title: 'Knee X-ray',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
      uploadedBy: { id: doctorA.id, name: expect.any(String) },
    });
    await upload(owner, PDF, 'labs.pdf', { title: 'Blood test' }).expect(201);

    // Paginated, newest first: the two pages hold each file exactly once.
    const list = (n: number) =>
      request(server)
        .get(api(`/patients/${patient.id}/attachments?limit=1&page=${n}`))
        .set(as(doctorB))
        .expect(200);
    const page1 = (await list(1)).body;
    const page2 = (await list(2)).body;
    expect(page1.meta).toMatchObject({ total: 2, totalPages: 2 });
    expect(
      [...page1.items, ...page2.items].map((a: { title: string }) => a.title),
    ).toEqual(['Blood test', 'Knee X-ray']);

    const file = await download(xray.body.id, doctorB).expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(file.body as Buffer, PNG)).toBe(0);
    await download(xray.body.id, owner).expect(200);

    const fake = await upload(
      doctorA,
      Buffer.from('not an image'),
      'x.png',
    ).expect(422);
    expect(fake.body.code).toBe('UNSUPPORTED_FILE_TYPE');
    await upload(doctorA, PNG, 'x.png', {}).expect(400); // title required

    const stranger = await insertPatient(
      ctx.dataSource,
      'Other',
      '+201000000009',
    );
    const foreignVisit = await newVisit(
      doctorA,
      VisitStatus.ACTIVE,
      undefined,
      stranger.id,
    );
    const mismatch = await upload(doctorA, PNG, 'x.png', {
      title: 'Wrong visit',
      visitId: foreignVisit.id,
    }).expect(422);
    expect(mismatch.body.code).toBe('ATTACHMENT_VISIT_MISMATCH');
  });

  it('a failed database write removes the uploaded file; recorded files stay', async () => {
    const storage = ctx.app.get(FileStorage, { strict: false });
    const folder = `patients/${patient.id}/`;
    const kept = await upload(doctorA, PNG, 'xray.png').expect(201);
    const before = await storage.list(folder);
    expect(before).toHaveLength(1);

    // The row insert fails after the file was written: 500, and no file
    // is left behind.
    await withFailingInserts(ctx.dataSource, 'patient_attachments', () =>
      upload(doctorA, PDF, 'labs.pdf', { title: 'Labs' }).expect(500),
    );
    // Same when the audit entry (same transaction) fails.
    await withFailingInserts(ctx.dataSource, 'audit_logs', () =>
      upload(owner, PDF, 'labs.pdf', { title: 'Labs' }).expect(500),
    );
    expect(await storage.list(folder)).toEqual(before);
    expect(
      await ctx.dataSource
        .getRepository(PatientAttachment)
        .countBy({ patientId: patient.id }),
    ).toBe(1);
    const file = await download(kept.body.id, owner).expect(200);
    expect(Buffer.compare(file.body as Buffer, PNG)).toBe(0);
  });

  it('the orphan sweep finds only old files no attachment row points to', async () => {
    const storage = ctx.app.get(FileStorage, { strict: false });
    const kept = await upload(doctorA, PNG, 'xray.png').expect(201);
    // Left by a crash between writing the file and committing its row.
    const orphan = `patients/${patient.id}/orphan.png`;
    await storage.put(orphan, PNG);

    const sweep = (minutesLater: number) =>
      findOrphans(
        storage,
        ctx.dataSource,
        new Date(Date.now() + minutesLater * 60_000),
        60,
      ).then((files) =>
        files
          .map((f) => f.key)
          .filter((key) => key.startsWith(`patients/${patient.id}/`)),
      );
    // Too recent: its upload may still be running.
    expect(await sweep(0)).toEqual([]);
    expect(await sweep(61)).toEqual([orphan]);

    const row = await ctx.dataSource
      .getRepository(PatientAttachment)
      .findOneByOrFail({ id: kept.body.id });
    await storage.delete(orphan);
    expect(await sweep(61)).toEqual([]);
    await storage.get(row.fileKey); // the recorded file is untouched
  });
});
