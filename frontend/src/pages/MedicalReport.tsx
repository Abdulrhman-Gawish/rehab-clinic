// Medical reports (the clinic's printed A4 "MEDICAL REPORT"): the patient tab, the report page (the form beside a
// live A4 preview) and the sheet. OWNER and DOCTOR only, like the clinical records (the API answers 403 or 404
// otherwise). The patient's name, age, sex and file number are printed from the patient record, never typed.
// "Print / Save as PDF" prints the sheet alone on one A4 page; the browser's print window saves it as a PDF.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { act, del, get, getSession, post, put } from '../api';
import { usePaged } from '../components';
import { fmtDate, fmtDateTime, fmtNumber } from '../format';
import { label, useI18n } from '../i18n';
import {
  ageSexText, DEFAULT_SUPERVISOR, emptyForm, formFromReport, LETTERHEAD, LIMITS, METHOD_TEXT, MIN_LINES, padLines,
  payloadFromForm, printedDate, TREATMENT_METHODS, type ListField, type MedicalReport, type MedicalReportDetail,
  type ReportForm, type ReportPatient,
} from '../medicalReport';
import { ageOn } from '../patientIdentity';
import {
  Badge, Button, ButtonLink, Card, CellText, Checkbox, confirmAction, cx, DescriptionList, EmptyState, Field, IconButton,
  Input, Loading, PageHeader, Table, Textarea,
} from '../ui';
import { Ltr, useLoad } from '../util';
import '../styles/areas/medical-report.css';

const MARK = '/assets/branding/icon-512.png';
// 210 mm at 96 px per inch: the preview shrinks the sheet to fit narrower columns.
const A4_WIDTH_PX = (210 / 25.4) * 96;
const DOTS = '.'.repeat(240);

const reportsPath = (patientId: string) => `/patients/${patientId}/medical-reports`;
const canDelete = (r: MedicalReport) => {
  const user = getSession()?.user;
  return user?.role === 'OWNER' || user?.id === r.createdBy.id;
};

/** Waits for the fonts and the logo, then opens the print window (the PDF is named after `fileTitle`). */
async function printSheet(fileTitle: string) {
  await document.fonts.ready;
  const images = [...document.querySelectorAll<HTMLImageElement>('.mr-sheet img')];
  await Promise.all(images.map((img) => img.decode().catch(() => undefined)));
  const title = document.title;
  document.title = fileTitle;
  window.print();
  document.title = title;
}

// ---------- the patient tab ----------

export function MedicalReports({ patientId }: { patientId: string }) {
  const { t } = useI18n();
  const tr = t.medicalReport;
  const { res, pager, reload } = usePaged(reportsPath(patientId), 10);
  const base = reportsPath(patientId);
  const remove = async (r: MedicalReport) => {
    const ok = await confirmAction({
      title: tr.deleteTitle, message: tr.deleteText(fmtDate(r.reportDate)), confirmLabel: t.common.delete, tone: 'danger',
    });
    if (ok && (await act(() => del(`/medical-reports/${r.id}`), tr.deleted))) reload();
  };
  const add = <ButtonLink to={`${base}/new`} variant="primary" size="sm" icon="plus">{tr.add}</ButtonLink>;
  const c = tr.col;
  return (
    <Card
      flush icon="file-text" actions={add} description={tr.hint}
      title={res ? tr.count(fmtNumber(res.meta.total)) : tr.title}
    >
      {!res ? <Loading /> : (
        <>
          <Table
            head={<>
              <th>{c.date}</th><th>{c.diagnosis}</th><th>{c.supervisor}</th><th>{c.by}</th><th>{c.saved}</th>
              <th className="actions"><span className="visually-hidden">{t.ui.actions}</span></th>
            </>}
            isEmpty={res.items.length === 0}
            empty={<EmptyState compact icon="file-text" title={tr.empty} text={tr.emptyHint} action={add} />}
          >
            {res.items.map((r: MedicalReport) => (
              <tr key={r.id}>
                <td className="nowrap tabular"><Link to={`${base}/${r.id}`} className="cell-strong">{fmtDate(r.reportDate)}</Link></td>
                {/* dir="auto": the text is cut at its own end (an English diagnosis in the Arabic UI too). */}
                <td className="mr-cell-diagnosis" dir="auto">{r.physiotherapyDiagnosis ?? r.medicalDiagnosis ?? t.common.none}</td>
                <td><bdi>{r.supervisorName}</bdi></td>
                <td>{r.createdBy.name}</td>
                <td><CellText sub={r.updatedBy.name}>{fmtDateTime(r.updatedAt)}</CellText></td>
                <td className="actions">
                  <span className="cluster mr-row-actions">
                    <ButtonLink to={`${base}/${r.id}`} size="sm" variant="ghost" icon="eye">{t.common.open}</ButtonLink>
                    <ButtonLink to={`${base}/${r.id}?print=1`} size="sm" variant="ghost" icon="printer">{tr.print}</ButtonLink>
                    {canDelete(r) && <IconButton icon="trash" label={t.common.delete} onClick={() => remove(r)} />}
                  </span>
                </td>
              </tr>
            ))}
          </Table>
          {pager}
        </>
      )}
    </Card>
  );
}

// ---------- the report page ----------

type Errors = Partial<Record<'reportDate' | 'supervisorName', string>>;

/** /patients/:id/medical-reports/new and /patients/:id/medical-reports/:reportId (?print=1 prints once loaded). */
export function MedicalReportPage() {
  const { t } = useI18n();
  const tr = t.medicalReport;
  const { id: patientId = '', reportId } = useParams();
  const isNew = reportId === undefined;
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [report, reload, loadingReport] = useLoad(
    () => (reportId ? get<MedicalReportDetail>(`/medical-reports/${reportId}`) : Promise.resolve(undefined)), [reportId],
  );
  const [record] = useLoad(
    () => (isNew ? get<ReportPatient>(`/patients/${patientId}`) : Promise.resolve(undefined)), [patientId, isNew],
  );
  const patient: ReportPatient | undefined = report?.patient ?? (record && {
    id: record.id, name: record.name, patientCode: record.patientCode, dateOfBirth: record.dateOfBirth, gender: record.gender,
  });

  const [form, setForm] = useState<ReportForm>(emptyForm);
  // True once the form holds the report (or the new report's defaults): the preview is then what gets printed.
  const [ready, setReady] = useState(isNew);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!report) return;
    setForm(formFromReport(report));
    setDirty(false);
    setReady(true);
  }, [report]);

  // Closing or reloading the tab with unsaved changes: the browser asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const fileTitle = patient ? tr.fileTitle(patient.name, form.reportDate) : tr.title;
  const print = () => printSheet(fileTitle);

  // "Print" from the list: print once, as soon as the report is on the page.
  const autoPrint = params.get('print') === '1';
  useEffect(() => {
    if (!autoPrint || !ready || !patient) return;
    setParams({}, { replace: true });
    void print();
  }, [autoPrint, ready, patient]); // eslint-disable-line react-hooks/exhaustive-deps

  if (getSession()?.user.role === 'RECEPTIONIST') return <Navigate to={`/reception/patients/${patientId}`} replace />;

  const back = { to: `/patients/${patientId}?tab=reports`, label: tr.title };
  if (!isNew && !report) {
    return (
      <>
        <PageHeader title={tr.title} back={back} />
        {loadingReport ? <Loading /> : (
          <EmptyState
            icon="alert-circle" title={tr.notFound}
            action={<ButtonLink to={back.to} variant="secondary" icon="arrow-left">{tr.title}</ButtonLink>}
          />
        )}
      </>
    );
  }
  if (!patient || !ready) return <><PageHeader title={isNew ? tr.newTitle : tr.title} back={back} /><Loading /></>;

  const set = <K extends keyof ReportForm>(key: K, value: ReportForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setDirty(true);
    if (key in errors) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    const problems: Errors = {};
    if (!form.reportDate) problems.reportDate = tr.errors.reportDate;
    if (!form.supervisorName.trim()) problems.supervisorName = tr.errors.supervisor;
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setSaving(true);
    let created: MedicalReportDetail | undefined;
    const ok = await act(async () => {
      if (isNew) created = await post<MedicalReportDetail>(`/patients/${patientId}/medical-reports`, payloadFromForm(form));
      else await put(`/medical-reports/${reportId}`, payloadFromForm(form));
    }, tr.saved);
    setSaving(false);
    if (!ok) return;
    setDirty(false);
    if (created) nav(`${reportsPath(patientId)}/${created.id}`, { replace: true });
    else reload();
  };

  const age = ageOn(patient.dateOfBirth, form.reportDate);
  const meta = report && (
    <>{tr.writtenBy(report.createdBy.name, fmtDateTime(report.createdAt))}
      {report.updatedAt !== report.createdAt && <> · {tr.savedBy(report.updatedBy.name, fmtDateTime(report.updatedAt))}</>}</>
  );

  return (
    <div className="mr-page">
      <div className="no-print">
        <PageHeader
          back={back}
          title={isNew ? tr.newTitle : tr.viewTitle(fmtDate(report!.reportDate))}
          tabTitle={fileTitle}
          badges={dirty && <Badge tone="warning" dot>{tr.unsaved}</Badge>}
          description={<span className="cluster"><span className="cell-strong">{patient.name}</span>{meta && <span className="text-muted text-body-sm">{meta}</span>}</span>}
          actions={<>
            <Button variant="outline" icon="printer" onClick={print}>{tr.print}</Button>
            <Button variant="primary" icon="check" onClick={() => save()} disabled={saving || (!isNew && !dirty)}>{tr.save}</Button>
          </>}
        />
      </div>

      <div className="mr-editor">
        <form className="mr-form no-print stack-lg" onSubmit={save} noValidate aria-busy={saving || undefined}>
          <Card title={tr.sections.patient} icon="user" description={tr.fromProfile}>
            <div className="stack-lg">
              <DescriptionList
                columns={2}
                items={[
                  [tr.name, patient.name],
                  [tr.fileNumber, patient.patientCode ? <Ltr>{patient.patientCode}</Ltr> : t.common.none],
                  [tr.ageSex, [
                    age ? t.checkIn.ageText(age.years, age.months) : null,
                    patient.gender ? label(t.enums.Gender, patient.gender) : null,
                  ].filter(Boolean).join(' / ') || t.common.none],
                ]}
              />
              <Field label={tr.reportDate} error={errors.reportDate}>
                <Input
                  type="date" value={form.reportDate} required aria-invalid={!!errors.reportDate || undefined}
                  onChange={(e) => set('reportDate', e.target.value)}
                />
              </Field>
            </div>
          </Card>

          <Card title={tr.sections.diagnosis} icon="stethoscope">
            <div className="stack-lg">
              <TextField label={tr.medicalDiagnosis} value={form.medicalDiagnosis} placeholder={tr.ph.medicalDiagnosis} onChange={(v) => set('medicalDiagnosis', v)} />
              <TextField label={tr.physioDiagnosis} value={form.physiotherapyDiagnosis} placeholder={tr.ph.physioDiagnosis} onChange={(v) => set('physiotherapyDiagnosis', v)} />
            </div>
          </Card>

          <Card title={tr.sections.problems} icon="list">
            <LinesField
              field="problems" legend={tr.sections.problems} hideLegend values={form.problems} numbered
              itemLabel={tr.problem} placeholder={tr.ph.problem} onChange={(v) => set('problems', v)}
            />
          </Card>

          <Card title={tr.sections.plan} icon="clipboard-check">
            <div className="stack-lg">
              <LinesField
                field="shortTermGoals" legend={tr.shortTerm} values={form.shortTermGoals} numbered
                itemLabel={tr.shortTermGoal} placeholder={tr.ph.shortTerm} onChange={(v) => set('shortTermGoals', v)}
              />
              <Field label={tr.longTerm} optional>
                <Input value={form.longTermGoal} maxLength={LIMITS.text} dir="auto" placeholder={tr.ph.longTerm} onChange={(e) => set('longTermGoal', e.target.value)} />
              </Field>
              <Field group label={tr.methods} hint={tr.methodsHint}>
                <div className="mr-methods-input" dir="ltr" lang="en">
                  {TREATMENT_METHODS.map((m) => (
                    <Checkbox
                      key={m} label={METHOD_TEXT[m]} checked={form.treatmentMethods.includes(m)}
                      onChange={(on) => set('treatmentMethods', on ? [...form.treatmentMethods, m] : form.treatmentMethods.filter((x) => x !== m))}
                    />
                  ))}
                </div>
              </Field>
              <div className="form-grid form-grid--2">
                <Field label={tr.frequency} optional>
                  <Input value={form.frequency} maxLength={LIMITS.shortText} dir="auto" placeholder={tr.ph.frequency} onChange={(e) => set('frequency', e.target.value)} />
                </Field>
                <Field label={tr.duration} optional>
                  <Input value={form.duration} maxLength={LIMITS.shortText} dir="auto" placeholder={tr.ph.duration} onChange={(e) => set('duration', e.target.value)} />
                </Field>
              </div>
            </div>
          </Card>

          <Card title={tr.sections.progress} icon="trending-up">
            <LinesField
              field="improvements" legend={tr.improvements} values={form.improvements}
              itemLabel={tr.improvement} placeholder={tr.ph.improvement} onChange={(v) => set('improvements', v)}
            />
          </Card>

          <Card title={tr.sections.recommendations} icon="note-pen">
            <div className="stack-lg">
              <LinesField
                field="recommendations" legend={tr.recommendations} values={form.recommendations}
                itemLabel={tr.recommendation} placeholder={tr.ph.recommendation} onChange={(v) => set('recommendations', v)}
              />
              <Field label={tr.special} optional>
                <Input value={form.specialConsiderations} maxLength={LIMITS.text} dir="auto" placeholder={tr.ph.special} onChange={(e) => set('specialConsiderations', e.target.value)} />
              </Field>
              <TextField label={tr.notes} value={form.clinicalNotes} placeholder={tr.ph.notes} onChange={(v) => set('clinicalNotes', v)} />
            </div>
          </Card>

          <Card title={tr.sections.signoff} icon="award">
            <Field label={tr.supervisor} hint={tr.signatureHint} error={errors.supervisorName}>
              <Input
                value={form.supervisorName} maxLength={LIMITS.supervisor} dir="auto" required
                aria-invalid={!!errors.supervisorName || undefined} onChange={(e) => set('supervisorName', e.target.value)}
              />
            </Field>
          </Card>

          <div className="mr-form__actions">
            <Button type="button" variant="outline" icon="printer" onClick={print}>{tr.print}</Button>
            <Button type="submit" variant="primary" icon="check" disabled={saving || (!isNew && !dirty)}>{tr.save}</Button>
          </div>
        </form>

        <section className="mr-preview-col" aria-label={tr.preview}>
          <p className="mr-preview-col__head no-print">
            <span className="cell-strong">{tr.preview}</span>
            <span className="text-muted text-body-sm">{tr.printHint}</span>
          </p>
          <A4Preview><MedicalReportSheet patient={patient} form={form} /></A4Preview>
        </section>
      </div>
    </div>
  );
}

function TextField({ label, value, placeholder, onChange }: {
  label: string; value: string; placeholder: string; onChange: (value: string) => void;
}) {
  return (
    <Field label={label} optional>
      <Textarea rows={3} value={value} maxLength={LIMITS.text} dir="auto" placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

/** The lines of a section: one input each, numbered or bulleted as printed; lines can be added and removed. */
function LinesField({ field, legend, hideLegend, values, numbered, itemLabel, placeholder, onChange }: {
  field: ListField; legend: string; values: string[]; numbered?: boolean;
  /** The card's title already says it: the legend stays for screen readers only. */
  hideLegend?: boolean;
  itemLabel: (n: string) => string; placeholder: string; onChange: (values: string[]) => void;
}) {
  const { t } = useI18n();
  const tr = t.medicalReport;
  const update = (index: number, value: string) => onChange(values.map((v, i) => (i === index ? value : v)));
  // The last line can't go: it is emptied instead.
  const remove = (index: number) => onChange(values.length > 1 ? values.filter((_, i) => i !== index) : ['']);
  return (
    <Field group label={legend} hint={tr.linesLimit(fmtNumber(LIMITS.items))} optional={!hideLegend} className={cx(hideLegend && 'mr-hide-legend')}>
      <ol className="mr-lines" data-field={field}>
        {values.map((value, i) => {
          const name = itemLabel(fmtNumber(i + 1));
          return (
            <li key={i} className="mr-lines__row">
              <span className="mr-lines__marker" aria-hidden="true">{numbered ? `${fmtNumber(i + 1)}.` : '•'}</span>
              <Input
                value={value} maxLength={LIMITS.item} dir="auto" placeholder={placeholder} aria-label={name}
                onChange={(e) => update(i, e.target.value)}
              />
              <IconButton icon="x" label={tr.removeLine(name)} onClick={() => remove(i)} />
            </li>
          );
        })}
      </ol>
      {values.length < LIMITS.items && (
        <Button variant="ghost" size="sm" icon="plus" onClick={() => onChange([...values, ''])} className="mr-lines__add">{tr.addLine}</Button>
      )}
    </Field>
  );
}

/** The sheet at its real A4 size, shrunk (CSS zoom) to the column's width on screen; printed at full size. */
function A4Preview({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setZoom(Math.min(1, el.clientWidth / A4_WIDTH_PX));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="mr-preview">
      <div className="mr-preview__zoom" style={{ zoom }}>{children}</div>
    </div>
  );
}

// ---------- the sheet ----------

/** A labelled or numbered line: the value, or a dotted line to write on by hand. */
function Line({ label, marker, value, className }: { label?: string; marker?: string; value?: string | null; className?: string }) {
  const text = value?.trim();
  return (
    <div className={cx('mr-line', className)}>
      {label && <span className="mr-line__label">{label}</span>}
      {marker && <span className="mr-line__marker">{marker}</span>}
      {text
        ? <span className="mr-line__value" dir="auto">{text}</span>
        : <span className="mr-line__value is-empty" aria-hidden="true">{DOTS}</span>}
    </div>
  );
}

/** Filled lines first, then empty ones up to the section's minimum. */
const sheetLines = (values: string[], field: ListField) =>
  padLines(values.map((v) => v.trim()).filter(Boolean), MIN_LINES[field]);

/**
 * The printed report, in English with the Arabic letterhead (as the clinic's own report). Fixed text on purpose:
 * the sheet is the same whatever the UI language.
 */
export function MedicalReportSheet({ patient, form }: { patient: ReportPatient; form: ReportForm }) {
  const { nameAr } = LETTERHEAD;
  return (
    <article className="mr-sheet" dir="ltr" lang="en">
      <img className="mr-sheet__watermark" src={MARK} alt="" aria-hidden="true" />

      <div className="mr-sheet__main">
        <header className="mr-head">
          <div className="mr-head__brand">
            <span className="mr-head__mark"><img src={MARK} alt="" /></span>
            <div>
              <div className="mr-head__name"><span className="mr-green">Rehab</span> <span className="mr-teal">Centre</span></div>
              <div className="mr-head__tag">PHYSIOTHERAPY &amp; REHABILITATION</div>
            </div>
          </div>
          <div className="mr-head__badge">MEDICAL<br />REPORT</div>
          <div className="mr-head__ar" dir="rtl" lang="ar">
            <div className="mr-head__ar-name">{nameAr.before} <span className="mr-orange">{nameAr.brand}</span> {nameAr.after}</div>
            <div className="mr-head__ar-name">{nameAr.line2}</div>
            <div className="mr-head__doctor">{LETTERHEAD.doctorAr}</div>
          </div>
        </header>

        <section className="mr-patient">
          <Line label="Patient Name:" value={patient.name} />
          <Line label="File Number:" value={patient.patientCode} />
          <Line label="Age / Sex:" value={ageSexText(patient, form.reportDate)} />
          <Line label="Date of Report:" value={printedDate(form.reportDate)} />
        </section>

        <section className="mr-diagnosis">
          <Line label="Diagnosis (Medical):" value={form.medicalDiagnosis} />
          <Line label="Physiotherapy Diagnosis:" value={form.physiotherapyDiagnosis} />
        </section>

        <section className="mr-section">
          <h2 className="mr-title">PROBLEM LIST:</h2>
          <div className="mr-rows mr-rows--problems">
            {sheetLines(form.problems, 'problems').map((v, i) => <Line key={i} marker={`${i + 1}.`} value={v} />)}
          </div>
        </section>

        <section className="mr-section">
          <h2 className="mr-title">TREATMENT PLAN</h2>
          <div className="mr-goals">
            <div className="mr-strong">Physiotherapy Goals:</div>
            <div className="mr-indent">
              <div className="mr-semi">• Short-term:</div>
              <div className="mr-indent mr-rows mr-rows--tight">
                {sheetLines(form.shortTermGoals, 'shortTermGoals').map((v, i) => <Line key={i} marker={`${i + 1}.`} value={v} />)}
              </div>
              <div className="mr-semi mr-long">• Long-term:</div>
              <div className="mr-indent"><Line marker="•" value={form.longTermGoal} /></div>
            </div>
          </div>
          <div className="mr-methods">
            <div className="mr-strong mr-indent">• Treatment methods used:</div>
            <ul className="mr-methods__list">
              {TREATMENT_METHODS.map((m) => {
                const on = form.treatmentMethods.includes(m);
                return (
                  <li key={m} className={cx('mr-method', on && 'is-checked')}>
                    <span className="mr-method__box" aria-hidden="true">{on && '✓'}</span>
                    <span>{METHOD_TEXT[m]}</span>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="mr-indent mr-freq">
            <Line label="• Frequency:" value={form.frequency} />
            <Line label="• Duration:" value={form.duration} />
          </div>
        </section>

        <section className="mr-section">
          <h2 className="mr-title">PROGRESS / RESPONSE TO TREATMENT:</h2>
          <div className="mr-body">
            <div className="mr-semi">Improvement observed in:</div>
            <div className="mr-indent-lg mr-rows">
              {sheetLines(form.improvements, 'improvements').map((v, i) => <Line key={i} marker="•" value={v} className="mr-line--bullet" />)}
            </div>
          </div>
        </section>

        <section className="mr-section">
          <h2 className="mr-title">RECOMMENDATIONS</h2>
          <div className="mr-indent-lg mr-rows mr-recs">
            {sheetLines(form.recommendations, 'recommendations').map((v, i) => <Line key={i} marker="•" value={v} className="mr-line--bullet" />)}
          </div>
          <Line label="• Special considerations:" value={form.specialConsiderations} className="mr-special" />
          <div className="mr-notes">
            <div className="mr-strong">Limitations &amp; Clinical Notes:</div>
            <div className="mr-indent-lg"><Line marker="➢" value={form.clinicalNotes} className="mr-line--bullet" /></div>
          </div>
        </section>
      </div>

      <footer className="mr-foot">
        <div className="mr-sign">
          <div className="mr-sign__label">Under supervision of:</div>
          <div className="mr-sign__name" dir="auto">{form.supervisorName.trim() || DEFAULT_SUPERVISOR}</div>
          <div className="mr-sign__line" />
          <div className="mr-sign__hint">Signature &amp; Clinic Stamp</div>
        </div>
        <div className="mr-address" dir="rtl" lang="ar">
          <p className="mr-address__text">{LETTERHEAD.address}</p>
          <p className="mr-address__phones" dir="ltr">{LETTERHEAD.phones.join(' - ')}</p>
        </div>
      </footer>
    </article>
  );
}
