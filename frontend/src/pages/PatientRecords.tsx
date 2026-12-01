// The patient page tabs beyond the overview. Each tab is offered only to the
// roles whose API calls it makes (no buttons or tabs the backend would refuse).
// MedicalInfoView, NoteView and AttachmentList are also used by the visit page; AuditHistory by the referring
// doctor page.
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { act, get, getSession, openFile, patch, qs, type Role } from '../api';
import { CheckInDetailsFields, PatientCode, useCheckInDetails } from '../checkInDetails';
import { ageOn } from '../patientIdentity';
import { todayCairo } from '../time';
import { NO_TYPE, TypeBadge, TypeFilterChips, usePaged } from '../components';
import { APPOINTMENT_TYPES, noteFieldsFor, otherFilledFields, showsAttachments, type NoteField } from '../noteFields';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtPercent } from '../format';
import { label, useI18n } from '../i18n';
import {
  Badge, Button, ButtonLink, Card, CellText, cx, DescriptionList, Dialog, EmptyState, Icon, Loading,
  Stat, Stats, StatusBadge, Table, type IconName,
} from '../ui';
import { Ltr, useLoad, Values } from '../util';
import '../styles/areas/desk.css';

export const MED_FIELDS = ['allergies', 'chronicConditions', 'pastSurgeries', 'currentMedications', 'notes'] as const;

export type Tab =
  | 'overview' | 'personal' | 'appointments' | 'visits' | 'clinical' | 'invoices'
  | 'payments' | 'discounts' | 'packages' | 'acquisition' | 'timeline' | 'audit' | 'reports';

const ALL: Role[] = ['OWNER', 'RECEPTIONIST', 'DOCTOR'];
const DESK: Role[] = ['OWNER', 'RECEPTIONIST'];

// Mirrors the API permissions (backend/README.md, "API overview"), except that the OWNER gets no appointments tab and
// a DOCTOR only the overview, personal info, clinical and medical reports tabs (the clinic's choice; the API still
// allows more). Labels: t.patients.tabs.
export const TABS: { tab: Tab; roles: Role[] }[] = [
  { tab: 'overview', roles: ALL },
  { tab: 'personal', roles: ALL },
  { tab: 'appointments', roles: ['RECEPTIONIST'] },
  { tab: 'visits', roles: DESK },
  { tab: 'clinical', roles: ['OWNER', 'DOCTOR'] },
  { tab: 'reports', roles: ['OWNER', 'DOCTOR'] },
  { tab: 'invoices', roles: DESK },
  { tab: 'payments', roles: DESK },
  { tab: 'discounts', roles: DESK },
  { tab: 'packages', roles: DESK },
  { tab: 'acquisition', roles: DESK },
  { tab: 'timeline', roles: DESK },
  { tab: 'audit', roles: ['OWNER'] },
];

/** The visit page reads clinical data: the OWNER any visit, a doctor their own. */
export function canOpenVisit(visit: { doctor: { id: string } }): boolean {
  const user = getSession()?.user;
  return user?.role === 'OWNER' || (user?.role === 'DOCTOR' && user.doctorId === visit.doctor.id);
}

/** A paginated list endpoint as a table card with pagination. `head` holds the <th> cells. */
function Paged({ path, head, row, empty, emptyIcon = 'list', title, description, icon }: {
  path: string; head: ReactNode; row: (item: any) => ReactNode; empty: string; emptyIcon?: IconName;
  title?: ReactNode; description?: ReactNode; icon?: IconName;
}) {
  const { res, pager } = usePaged(path);
  return (
    <Card flush title={title} description={description} icon={icon}>
      {!res ? <Loading /> : (
        <>
          <Table head={head} isEmpty={res.items.length === 0} empty={<EmptyState compact icon={emptyIcon} title={empty} />}>
            {res.items.map(row)}
          </Table>
          {pager}
        </>
      )}
    </Card>
  );
}

const None = () => {
  const { t } = useI18n();
  return <span className="text-muted">{t.common.none}</span>;
};

export function PersonalInfo({ patientId }: { patientId: string }) {
  const { t } = useI18n();
  const [p, reload] = useLoad(() => get(`/patients/${patientId}`), [patientId]);
  const [editing, setEditing] = useState(false);
  if (!p) return <Loading />;
  const tp = t.records.personal;
  const tc = t.checkIn;
  const age = ageOn(p.dateOfBirth, todayCairo());
  // The identity document is for the desk (a doctor gets null from the API).
  const role = getSession()?.user.role;
  const desk = role === 'OWNER' || role === 'RECEPTIONIST';
  return (
    <Card
      title={t.patients.tabs.personal} icon="user"
      actions={desk && <Button size="sm" icon="pencil" onClick={() => setEditing(true)}>{tc.edit}</Button>}
    >
      <DescriptionList
        columns={2}
        items={[
          [t.fields.name, p.name],
          [t.fields.phone, <Ltr>{p.phone}</Ltr>],
          [tc.code, <PatientCode code={p.patientCode} />],
          desk && [
            p.passportNumber ? tc.passport : tc.nationalId,
            p.passportNumber || p.nationalId ? <Ltr>{p.passportNumber ?? p.nationalId}</Ltr> : <None />,
          ],
          [tp.dob, p.dateOfBirth ? fmtDate(p.dateOfBirth) : <None />],
          // From the date of birth (itself from the National ID), as of today.
          [tc.age, age ? tc.ageText(age.years, age.months) : <None />],
          [tp.gender, p.gender ? label(t.enums.Gender, p.gender) : <None />],
          [tp.source, (
            <span className="cluster">
              <StatusBadge kind="PatientSource" value={p.createdSource} />
              <span className="text-muted text-body-sm">{tp.registered(fmtDateTime(p.createdAt))}{p.createdBy && t.common.by(p.createdBy.name)}</span>
            </span>
          )],
          [tp.notes, p.notes ?? <None />],
        ]}
      />
      {editing && <EditDetails patientId={patientId} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
    </Card>
  );
}

/** Identity document, gender, date of birth and notes (PATCH /patients/:id); the referral source has its own card. */
function EditDetails({ patientId, onClose, onSaved }: { patientId: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const details = useCheckInDetails(patientId, 'edit');
  const save = async () => {
    if (!details.validate()) return;
    if (await act(() => patch(`/patients/${patientId}`, details.payload() ?? {}), t.checkIn.saved)) onSaved();
  };
  return (
    <Dialog
      open onClose={onClose} title={t.checkIn.title} size="lg"
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t.common.cancel}</Button>
        <Button variant="primary" icon="check" disabled={details.loading} onClick={save}>{t.common.save}</Button>
      </>}
    >
      {details.loading ? <Loading /> : <CheckInDetailsFields state={details} />}
    </Dialog>
  );
}

export function Appointments({ patientId }: { patientId: string }) {
  const { t } = useI18n();
  const [history, setHistory] = useState<{ id: string; ref: string; rows: any[] } | null>(null);
  const showHistory = async (a: any) =>
    setHistory({ id: a.id, ref: a.referenceCode, rows: await get<any[]>(`/appointments/${a.id}/history`) });
  const tr = t.records;
  return (
    <>
      <Paged
        path={`/patients/${patientId}/appointments`}
        title={t.patients.tabs.appointments} description={tr.appointmentsHint} icon="calendar"
        emptyIcon="calendar"
        head={<>
          <th>{tr.acol.start}</th><th>{tr.acol.doctor}</th><th>{tr.acol.service}</th><th>{tr.acol.status}</th>
          <th>{tr.acol.source}</th><th>{tr.acol.ref}</th><th className="actions"><span className="visually-hidden">{t.ui.actions}</span></th>
        </>}
        empty={tr.noAppointments}
        row={(a) => (
          <tr key={a.id}>
            <td className="nowrap tabular">{fmtDateTime(a.startAt)}</td>
            <td>{a.doctor.name}</td>
            <td>{a.service.name}</td>
            <td><StatusBadge kind="AppointmentStatus" value={a.status} />{a.rescheduledFromId && <span className="cell-sub">{tr.rescheduledSuffix.trim()}</span>}</td>
            <td>{label(t.enums.AppointmentSource, a.source)}</td>
            <td><Ltr>{a.referenceCode}</Ltr></td>
            <td className="actions"><Button size="sm" variant="ghost" icon="history" onClick={() => showHistory(a)}>{tr.statusHistory}</Button></td>
          </tr>
        )}
      />
      <Dialog
        open={!!history} onClose={() => setHistory(null)} size="lg" title={tr.statusHistoryTitle}
        description={history && <Ltr>{history.ref}</Ltr>}
        footer={<Button onClick={() => setHistory(null)}>{t.common.close}</Button>}
      >
        {history && (
          <Table dense head={<><th>{tr.hcol.when}</th><th>{tr.hcol.change}</th><th>{tr.hcol.by}</th><th>{tr.hcol.reason}</th></>}>
            {history.rows.map((h, i) => (
              <tr key={i}>
                <td className="nowrap tabular">{fmtDateTime(h.changedAt)}</td>
                <td>
                  <span className="cluster">
                    {h.fromStatus ? <StatusBadge kind="AppointmentStatus" value={h.fromStatus} dot={false} /> : <None />}
                    <Icon name="arrow-right" size={16} />
                    <StatusBadge kind="AppointmentStatus" value={h.toStatus} dot={false} />
                  </span>
                </td>
                <td>{h.changedBy?.name ?? <em className="text-muted">{t.common.online}</em>}</td>
                <td>{h.reason ?? <None />}</td>
              </tr>
            ))}
          </Table>
        )}
      </Dialog>
    </>
  );
}

export function Visits({ patientId }: { patientId: string }) {
  const { t } = useI18n();
  const tr = t.records;
  return (
    <Paged
      path={`/patients/${patientId}/visits`}
      title={t.patients.tabs.visits} icon="stethoscope" emptyIcon="stethoscope"
      head={<>
        <th>{tr.vcol.attended}</th><th>{tr.vcol.doctor}</th><th>{tr.vcol.service}</th><th>{tr.vcol.status}</th>
        <th>{tr.vcol.sentInBy}</th><th className="actions"><span className="visually-hidden">{t.ui.actions}</span></th>
      </>}
      empty={tr.noVisits}
      row={(v) => (
        <tr key={v.id} className={v.status === 'VOIDED' ? 'is-muted' : undefined}>
          <td className="nowrap tabular"><CellText sub={v.isWalkIn && t.booking.walkIn}>{fmtDateTime(v.attendedAt)}</CellText></td>
          <td>{v.doctor.name}</td>
          <td>{v.service.name}</td>
          <td><StatusBadge kind="VisitStatus" value={v.status} />{v.voidReason && <span className="cell-sub">{v.voidReason}</span>}</td>
          <td>{v.attendedBy.name}</td>
          <td className="actions">{canOpenVisit(v) && <ButtonLink size="sm" variant="ghost" icon="eye" to={`/visits/${v.id}`}>{t.common.open}</ButtonLink>}</td>
        </tr>
      )}
    />
  );
}

type VisitTypeCounts = Record<string, number>;
interface ClinicalTypeCounts { notes: VisitTypeCounts; attachments: VisitTypeCounts; unlinkedAttachments: number }
const VISIT_TYPES: readonly string[] = [...APPOINTMENT_TYPES, NO_TYPE];

/**
 * Medical info, then the notes (the OWNER also gets drafts, read-only) with addenda and the attachments, each paged
 * on its own by the API. The visit type filter (in the URL, ?type= repeated) narrows the notes and the attachments to
 * visits of the chosen types; the medical info is the patient's, for every visit.
 */
export function Clinical({ patientId }: { patientId: string }) {
  const { t } = useI18n();
  const tr = t.records;
  const [params, setParams] = useSearchParams();
  const types = params.getAll('type').filter((type) => VISIT_TYPES.includes(type));
  const setTypes = (next: string[]) => {
    const p = new URLSearchParams(params);
    p.delete('type');
    VISIT_TYPES.filter((type) => next.includes(type)).forEach((type) => p.append('type', type));
    setParams(p, { replace: true });
  };
  const toggle = (type: string) => setTypes(types.includes(type) ? types.filter((x) => x !== type) : [...types, type]);
  const filter = qs({ type: types });
  const [info] = useLoad(() => get(`/patients/${patientId}/medical-info`), [patientId]);
  const [counts] = useLoad(() => get<ClinicalTypeCounts>(`/patients/${patientId}/clinical-type-counts`), [patientId]);
  const notes = usePaged(`/patients/${patientId}/clinical-notes${filter}`, 10);
  const files = usePaged(`/patients/${patientId}/attachments${filter}`, 10);
  if (!info || !counts || !notes.res || !files.res) return <Loading />;

  const filtered = types.length > 0;
  const typeName = (type: string) => (type === NO_TYPE ? t.apptType.notSet : label(t.enums.AppointmentType, type));
  const chosen = types.map(typeName).join(t.common.listSep);
  const chipCounts = Object.fromEntries(VISIT_TYPES.map((type) => [type, counts.notes[type] + counts.attachments[type]]));
  const chipTitles = Object.fromEntries(VISIT_TYPES.map((type) => [
    type, tr.typeCountTitle(fmtNumber(counts.notes[type]), fmtNumber(counts.attachments[type])),
  ]));
  const showAll = <Button variant="outline" size="sm" icon="x" onClick={() => setTypes([])}>{tr.showAllTypes}</Button>;
  return (
    <div className="stack-lg">
      <MedicalInfoView info={info} />
      <Card className="clinical-filter">
        <div className="clinical-filter__head">
          <h3 className="clinical-filter__title" id="clinical-type-filter"><Icon name="filter" />{tr.typeFilter}</h3>
          {filtered && <Button variant="ghost" size="sm" icon="x" onClick={() => setTypes([])}>{t.ui.clearFilters}</Button>}
        </div>
        <TypeFilterChips value={types} onToggle={toggle} counts={chipCounts} titles={chipTitles} label={tr.typeFilter} />
        <p className="field__help">{tr.typeFilterHint}</p>
      </Card>
      <Card
        title={tr.notesCount(fmtNumber(notes.res.meta.total))} icon="clipboard-check" footer={notes.pager}
        description={filtered ? tr.filteredBy(chosen) : undefined}
      >
        {notes.res.items.length === 0
          ? <EmptyState compact icon="clipboard" title={filtered ? tr.noNotesOfType : tr.noNotes} action={filtered ? showAll : undefined} />
          : (
            <div className={cx('note-list', notes.loading && 'is-busy')} aria-busy={notes.loading}>
              {notes.res.items.map((n: any) => <NoteView key={n.id} note={n} />)}
            </div>
          )}
      </Card>
      <Card
        title={tr.attachmentsCount(fmtNumber(files.res.meta.total))} icon="paperclip" footer={files.pager}
        description={filtered
          ? <>{tr.filteredBy(chosen)}{counts.unlinkedAttachments > 0 && <> · {tr.unlinkedHidden(fmtNumber(counts.unlinkedAttachments))}</>}</>
          : undefined}
      >
        <div className={cx(files.loading && 'is-busy')} aria-busy={files.loading}>
          {files.res.items.length === 0 && filtered
            ? <EmptyState compact icon="paperclip" title={tr.noAttachmentsOfType} action={showAll} />
            : <AttachmentList attachments={files.res.items} showType />}
        </div>
      </Card>
    </div>
  );
}

export function MedicalInfoView({ info }: { info: any }) {
  const { t } = useI18n();
  const tr = t.records;
  return (
    <Card
      title={tr.medicalInfo} icon="heart-pulse"
      description={info.updatedAt ? tr.updated(fmtDateTime(info.updatedAt), info.updatedBy?.name ?? '') : tr.neverSaved}
    >
      <DescriptionList columns={2} items={MED_FIELDS.map((f) => [label(t.fields, f), info[f] ?? <None />])} />
    </Card>
  );
}

/**
 * Files of the patient; each opens in a new tab (the request needs the session cookie). `showType`: a file linked to a
 * visit shows that visit's type.
 */
export function AttachmentList({ attachments, showType }: { attachments: any[]; showType?: boolean }) {
  const { t } = useI18n();
  if (attachments.length === 0) return <EmptyState compact icon="paperclip" title={t.records.noAttachments} />;
  return (
    <ul className="file-list" role="list">
      {attachments.map((a) => (
        <li key={a.id} className="file-row">
          <span className="file-row__icon"><Icon name={a.mimeType?.startsWith('image/') ? 'image' : 'file-text'} /></span>
          <span className="file-row__text">
            <span className="file-row__title-line">
              <span className="file-row__title">{a.title}</span>
              {showType && a.visitId && <TypeBadge type={a.visitType} />}
            </span>
            <span className="file-row__meta">
              {t.records.attachmentMeta(a.mimeType, fmtNumber(Math.round(a.sizeBytes / 1024)), fmtDateTime(a.createdAt), a.uploadedBy.name)}
              {a.visitId ? t.records.linkedToVisit : showType && t.records.notLinked}
            </span>
          </span>
          <Button size="sm" variant="ghost" icon="external-link" onClick={() => openFile(`/attachments/${a.id}/file`)}>{t.common.open}</Button>
        </li>
      ))}
    </ul>
  );
}

/**
 * A note as read-only text (signed, or a draft shown to the OWNER). The visit's appointment type decides the fields
 * shown; values written under another type (before reception changed it) follow, apart, so nothing is hidden. An
 * examination note (or one whose type is not set) also lists the visit's attachments.
 */
export function NoteView({ note }: { note: any }) {
  const { t } = useI18n();
  const tr = t.records;
  const draft = note.status === 'DRAFT';
  const filled = (f: NoteField) => note[f] !== null && note[f] !== undefined && note[f] !== '';
  const item = (f: NoteField): [ReactNode, ReactNode] =>
    [label(t.fields, f), f === 'painScore' ? tr.pain(fmtNumber(note.painScore)) : note[f]];
  const own = noteFieldsFor(note.type).filter(filled);
  const other = otherFilledFields(note.type, note);
  const files: any[] = showsAttachments(note.type) ? note.attachments ?? [] : [];
  return (
    <article className={cx('note-card', draft && 'note-card--draft')}>
      <header className="note-card__head">
        <div>
          <span className="note-card__when tabular">{fmtDateTime(note.visit.date)}</span>
          <span className="text-muted text-body-sm"> · {note.visit.service.name} · {note.doctor.name}</span>
        </div>
        <span className="note-card__badges">
          <TypeBadge type={note.type} />
          {draft ? <Badge tone="warning" dot>{tr.draft}</Badge> : <Badge tone="success" icon="check">{tr.signedAt(fmtDateTime(note.signedAt))}</Badge>}
        </span>
      </header>
      {own.length > 0 && <DescriptionList items={own.map(item)} />}
      {other.length > 0 && (
        <section className="note-card__part note-card__part--other">
          <h4 className="note-card__subtitle">{tr.otherFields}</h4>
          <DescriptionList items={other.map(item)} />
        </section>
      )}
      {files.length > 0 && (
        <section className="note-card__part">
          <h4 className="note-card__subtitle">{tr.noteAttachments}</h4>
          <AttachmentList attachments={files} />
        </section>
      )}
      {note.addenda.map((a: any) => (
        <blockquote key={a.id} className="addendum">
          <span className="addendum__by">{tr.addendumBy(a.doctor.name, fmtDateTime(a.createdAt))}</span>
          {a.content}
        </blockquote>
      ))}
    </article>
  );
}

export function Invoices({ patientId }: { patientId: string }) {
  const { t } = useI18n();
  const [balance] = useLoad(() => get(`/patients/${patientId}/balance`), [patientId]);
  const tr = t.records;
  return (
    <div className="stack-lg">
      {balance && (
        <Stats>
          <Stat
            icon="wallet" tone={Number(balance.balance) > 0 ? 'warning' : undefined} label={tr.outstanding}
            value={fmtMoney(balance.balance)} hint={tr.outstandingDetail(fmtMoney(balance.totalInvoiced), fmtMoney(balance.totalPaid))}
          />
        </Stats>
      )}
      <Paged
        path={`/patients/${patientId}/invoices`}
        title={t.patients.tabs.invoices} icon="receipt" emptyIcon="receipt"
        head={<>
          <th>{tr.icol.number}</th><th>{tr.icol.issued}</th><th>{tr.icol.status}</th>
          <th className="num">{tr.icol.total}</th><th className="num">{tr.icol.paid}</th><th className="num">{tr.icol.balance}</th>
        </>}
        empty={tr.noInvoices}
        row={(i) => (
          <tr key={i.id} className={i.status === 'CANCELLED' ? 'is-muted' : undefined}>
            <td><Link to={`/reception/invoices/${i.id}`}><Ltr>{i.invoiceNumber}</Ltr></Link></td>
            <td className="nowrap tabular">{fmtDateTime(i.issuedAt)}</td>
            <td><StatusBadge kind="InvoiceStatus" value={i.status} /></td>
            <td className="num">{fmtMoney(i.total)}</td>
            <td className="num">{fmtMoney(i.amountPaid)}</td>
            <td className="num cell-strong">{fmtMoney(i.balance)}</td>
          </tr>
        )}
      />
    </div>
  );
}

export function Payments({ patientId }: { patientId: string }) {
  const { t } = useI18n();
  const c = t.records.pcol;
  return (
    <Paged
      path={`/payments${qs({ patientId })}`}
      title={t.patients.tabs.payments} icon="banknote" emptyIcon="banknote"
      head={<>
        <th>{c.receipt}</th><th>{c.received}</th><th>{c.type}</th><th className="num">{c.amount}</th>
        <th>{c.method}</th><th>{c.status}</th><th>{c.by}</th><th>{c.invoice}</th>
      </>}
      empty={t.records.noPayments}
      row={(p) => (
        <tr key={p.id} className={p.status === 'VOIDED' ? 'is-muted' : undefined}>
          <td><Link to={`/reception/receipts/${p.id}`}><Ltr>{p.receiptNumber}</Ltr></Link></td>
          <td className="nowrap tabular">{fmtDateTime(p.receivedAt)}</td>
          <td><StatusBadge kind="PaymentType" value={p.type} dot={false} />{p.reason && <span className="cell-sub">{p.reason}</span>}</td>
          <td className={cx('num', p.status === 'VOIDED' && 'strike')}>{fmtMoney(p.amount)}</td>
          <td>{label(t.enums.PaymentMethod, p.method)}</td>
          <td><StatusBadge kind="PaymentStatus" value={p.status} />{p.voidReason && <span className="cell-sub">{p.voidReason}</span>}</td>
          <td>{p.receivedBy.name}</td>
          <td><Link to={`/reception/invoices/${p.invoice.id}`}><Ltr>{p.invoice.invoiceNumber}</Ltr></Link></td>
        </tr>
      )}
    />
  );
}

export function Discounts({ patientId }: { patientId: string }) {
  const { t } = useI18n();
  const tr = t.records;
  return (
    <Paged
      path={`/patients/${patientId}/discounts`}
      title={t.patients.tabs.discounts} icon="percent" emptyIcon="percent"
      head={<>
        <th>{tr.dcol.applied}</th><th>{tr.dcol.invoice}</th><th>{tr.dcol.discount}</th><th className="num">{tr.dcol.amount}</th>
        <th>{tr.dcol.reason}</th><th>{tr.dcol.by}</th><th>{tr.dcol.removed}</th>
      </>}
      empty={tr.noDiscounts}
      row={(d) => (
        <tr key={d.id} className={d.removedAt ? 'is-muted' : undefined}>
          <td className="nowrap tabular">{fmtDateTime(d.appliedAt)}</td>
          <td>
            <Link to={`/reception/invoices/${d.invoiceId}`}><Ltr>{d.invoiceNumber}</Ltr></Link>
            {d.invoiceStatus === 'CANCELLED' && <span className="cell-sub">{tr.cancelledSuffix.trim()}</span>}
          </td>
          <td>{d.type === 'PERCENT' ? fmtPercent(d.value) : fmtMoney(d.value)}</td>
          <td className="num">{fmtMoney(d.amount)}</td>
          <td>{d.reason}</td>
          <td>{d.appliedBy.name}</td>
          <td>
            {d.removedAt
              ? <span className="text-body-sm">{tr.removedBy(fmtDateTime(d.removedAt), d.removedBy?.name ?? '', d.removalReason ?? '')}</span>
              : <Badge tone="success" dot>{tr.discountActive}</Badge>}
          </td>
        </tr>
      )}
    />
  );
}

/** A patient's audit trail (patientId), or one entity's (entityId, e.g. a referring doctor). */
export function AuditHistory({ patientId, entityId }: { patientId?: string; entityId?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<any | null>(null);
  const tr = t.records;
  return (
    <>
      <Paged
        path={`/audit-logs${qs({ patientId, entityId })}`}
        title={patientId ? t.patients.tabs.audit : undefined} description={patientId ? tr.auditHint : undefined}
        icon={patientId ? 'history' : undefined} emptyIcon="history"
        head={<>
          <th>{tr.aucol.when}</th><th>{tr.aucol.action}</th><th>{tr.aucol.entity}</th><th>{tr.aucol.by}</th>
          <th className="actions"><span className="visually-hidden">{t.ui.actions}</span></th>
        </>}
        empty={tr.noAudit}
        row={(l) => (
          <tr key={l.id}>
            <td className="nowrap tabular">{fmtDateTime(l.createdAt)}</td>
            <td className="cell-strong">{label(t.enums.AuditAction, l.action)}</td>
            <td>{label(t.enums.AuditEntityType, l.entityType)}</td>
            <td>{l.user?.name ?? <em className="text-muted">{t.common.publicSystem}</em>}</td>
            <td className="actions">
              {(l.oldValues || l.newValues) && <Button size="sm" variant="ghost" icon="eye" onClick={() => setOpen(l)}>{tr.values}</Button>}
            </td>
          </tr>
        )}
      />
      <Dialog
        open={!!open} onClose={() => setOpen(null)} size="lg" title={tr.valuesTitle}
        description={open && `${label(t.enums.AuditAction, open.action)} · ${fmtDateTime(open.createdAt)}${open.user ? t.common.by(open.user.name) : ''}`}
        footer={<Button onClick={() => setOpen(null)}>{t.common.close}</Button>}
      >
        {open && (
          <div className="values-compare">
            <div><h3>{tr.old}</h3>{open.oldValues ? <Values value={open.oldValues} /> : <None />}</div>
            <div><h3>{tr.new}</h3>{open.newValues ? <Values value={open.newValues} /> : <None />}</div>
          </div>
        )}
      </Dialog>
    </>
  );
}
