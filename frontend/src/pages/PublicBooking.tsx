// Public booking (no login): name and phone -> doctor -> service or package -> date and time -> confirm -> reference
// code. The first step asks the server about the phone: a registered number books on its existing patient record (one
// number, one patient; the visitor is told), and a phone that has never attended a visit books the examination only.
// Nothing is paid online. A picked package is only a request: reception sells it at the desk. The appointment type
// is not asked here: the examination is booked as one, any other service gets it from reception at check-in.
import { useState, type FormEvent } from 'react';
import { act, api, get, notify, qs } from '../api';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtTime, fmtWeekday } from '../format';
import { label, useI18n } from '../i18n';
import { usePageTitle } from '../layout/PublicLayout';
import { trackBooking } from '../metaPixel';
import { addDays, dayOfWeek, todayCairo } from '../time';
import {
  Alert, Avatar, Badge, Button, ButtonLink, Card, ChoiceCard, DescriptionList, EmptyState, Field, Icon, IconButton,
  IconCircle, Input, Loading, PageBanner, Stepper,
} from '../ui';
import { Ltr, useLoad } from '../util';
import '../styles/areas/site.css';

const UTM_KEYS = ['source', 'medium', 'campaign', 'content', 'term'] as const;
type Utm = Partial<Record<(typeof UTM_KEYS)[number], string>>;
const UTM_STORE = 'rehab-utm';

/**
 * Campaign tags of the link the visitor came from (?utm_source=…&utm_campaign=…). Kept for the browser session, so
 * they survive moving around before booking; a new tagged link replaces them. Only these five values are kept.
 */
function campaignTags(search: string): Utm | undefined {
  const params = new URLSearchParams(search);
  const fromUrl: Utm = {};
  for (const k of UTM_KEYS) {
    const v = params.get(`utm_${k}`)?.trim();
    if (v) fromUrl[k] = v.slice(0, 100);
  }
  try {
    // Before the rename to frontend/: carry the tags of this browser session over once.
    const old = sessionStorage.getItem('playground-utm');
    if (old && !sessionStorage.getItem(UTM_STORE)) sessionStorage.setItem(UTM_STORE, old);
    sessionStorage.removeItem('playground-utm');
    if (Object.keys(fromUrl).length) sessionStorage.setItem(UTM_STORE, JSON.stringify(fromUrl));
    const stored = sessionStorage.getItem(UTM_STORE);
    return stored ? (JSON.parse(stored) as Utm) : undefined;
  } catch {
    return Object.keys(fromUrl).length ? fromUrl : undefined;
  }
}

/** POST /public/appointments/first-visit: what the website may know about a phone (of the patient, the first name only). */
interface PhoneStatus { registered: boolean; firstName: string | null; firstVisit: boolean }

// The steps, in order.
const DETAILS = 0;
const DOCTOR = 1;
const SERVICE = 2;
const TIME = 3;
const CONFIRM = 4;

export function PublicBooking() {
  const { t } = useI18n();
  const tb = t.publicBooking;
  usePageTitle(tb.title);
  const [utm] = useState(() => campaignTags(window.location.search));
  const [doctors] = useLoad(() => get<any[]>('/public/doctors', { noAuth: true }), []);
  const [packages] = useLoad(() => get<any[]>('/public/packages', { noAuth: true }), []);
  const [step, setStep] = useState(DETAILS);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  // From the details step (null: not asked yet, or the phone changed since). A first visit books the examination only.
  const [phoneStatus, setPhoneStatus] = useState<PhoneStatus | null>(null);
  const firstVisit = phoneStatus?.firstVisit;
  // A registered number: the saved patient's first name (not the name typed), so the visitor recognizes the record.
  const registeredAs = phoneStatus?.registered ? phoneStatus.firstName : null;
  // "Change number" (registered notice) goes back to the details with the phone field focused.
  const [focusPhone, setFocusPhone] = useState(false);
  const changePhone = () => { setFocusPhone(true); setStep(DETAILS); };
  const [checking, setChecking] = useState(false);
  const [doctorId, setDoctorId] = useState('');
  const [serviceId, setServiceId] = useState('');
  // '' = no package (pay per session).
  const [packageId, setPackageId] = useState('');
  const [date, setDate] = useState(addDays(todayCairo(), 1));
  const [startAt, setStartAt] = useState('');
  const [done, setDone] = useState<any>(null);
  const [sending, setSending] = useState(false);

  // What this patient may book with a doctor: on a first visit, the examination only.
  const servicesOf = (d: any): any[] => (d?.services ?? []).filter((s: any) => !firstVisit || s.isExamination);
  const bookable = (doctors ?? []).filter((d) => servicesOf(d).length > 0);
  const doctor = bookable.find((d) => d.id === doctorId);
  const services = servicesOf(doctor);
  const service = services.find((s) => s.id === serviceId);
  // Packages this doctor offers for a service the patient may book, listed right under the services.
  const offered = (packages ?? []).filter((p) => (p.allDoctors || p.doctors.some((d: any) => d.id === doctorId))
    && services.some((s) => s.id === p.service.id));
  const pkg = offered.find((p) => p.id === packageId);
  // Picking a service clears the package; picking a package also picks its service.
  const pick = (nextServiceId: string, nextPackageId: string) => {
    setServiceId(nextServiceId); setPackageId(nextPackageId); setStartAt('');
    setStep(TIME);
  };
  const [slots, , slotsLoading] = useLoad(
    () => (doctorId && serviceId ? get<any[]>(`/public/doctors/${doctorId}/slots${qs({ serviceId, date })}`, { noAuth: true }) : Promise.resolve([])),
    [doctorId, serviceId, date],
  );
  const steps = [tb.steps.details, tb.steps.doctor, tb.steps.service, tb.steps.time, tb.steps.confirm];
  // Nothing past the details until they are sent, and each step needs the choices before it.
  const current = phoneStatus === null ? DETAILS
    : step >= CONFIRM && !(startAt && service) ? TIME
    : step >= TIME && !service ? SERVICE
    : step >= SERVICE && !doctor ? DOCTOR
    : step;
  const today = todayCairo();

  const sendDetails = async (e: FormEvent) => {
    e.preventDefault();
    if (checking) return;
    setChecking(true);
    const ok = await act(async () => {
      setPhoneStatus(await api<PhoneStatus>('POST', '/public/appointments/first-visit', { phone }, { noAuth: true }));
    });
    setChecking(false);
    if (ok) setStep(DOCTOR);
  };
  const book = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    await act(async () => {
      setDone(await api('POST', '/public/appointments', { name, phone, doctorId, serviceId, startAt, packageId: packageId || undefined, utm }, { noAuth: true }));
      trackBooking(); // Meta Pixel: the event alone, nothing about the booking
    });
    setSending(false);
  };
  const again = () => { setDone(null); setStartAt(''); setPackageId(''); setStep(service ? TIME : DOCTOR); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(done.referenceCode); notify(tb.copied); } catch { /* clipboard blocked: the code stays on screen */ }
  };

  const banner = <PageBanner image="/assets/images/covers/previous-work.webp" title={tb.title} text={tb.subtitle} crumbs={[{ to: '/', label: t.site.home }, { label: tb.title }]} />;

  if (done) {
    return (
      <>
        {banner}
        <div className="booking">
          <Card variant="marketing">
            <div className="booking-done" role="status">
              <IconCircle icon="check-circle" size={72} />
              <h2>{tb.booked}</h2>
              <p className="text-secondary">{tb.bookedText}</p>
              <div className="booking-code">
                <span className="text-body-sm text-muted">{tb.yourCode}</span>
                <span className="booking-code__value"><Ltr>{done.referenceCode}</Ltr></span>
                <IconButton icon="copy" label={tb.copy} onClick={copy} />
              </div>
              <DescriptionList items={[
                [tb.summaryDoctor, done.doctorName],
                [tb.summaryService, done.serviceName],
                [tb.summaryTime, <>{fmtDateTime(done.startAt)} – {fmtTime(done.endAt)}</>],
                [t.fields.status, tb.status(label(t.enums.AppointmentStatus, done.status))],
                done.packageName && [tb.summaryPackage, done.packageName],
              ]} />
              {done.packageName && <Alert tone="info" title={`${tb.packageRequested} ${done.packageName}`}>{tb.packageRequestedHint}</Alert>}
              <div className="cluster" style={{ justifyContent: 'center' }}>
                <Button variant="primary" icon="calendar-plus" onClick={again}>{tb.bookAnother}</Button>
                <ButtonLink to="/" variant="ghost" icon="home">{tb.backHome}</ButtonLink>
              </div>
            </div>
          </Card>
        </div>
      </>
    );
  }

  return (
    <>
      {banner}
      <div className="booking">
        <Stepper steps={steps} current={current} onStep={setStep} />

        {current === DETAILS && (
          <Card variant="marketing">
            <h2 className="booking__step-title">{tb.detailsTitle}</h2>
            <form className="stack" onSubmit={sendDetails}>
              <div className="form-grid form-grid--2">
                <Field label={tb.name}>
                  <Input autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field label={tb.phone} hint={tb.phoneHint}>
                  <span className="input-wrap">
                    <Icon name="phone" />
                    <Input
                      type="tel" dir="ltr" inputMode="tel" autoComplete="tel" required value={phone} autoFocus={focusPhone}
                      onChange={(e) => { setPhone(e.target.value); setPhoneStatus(null); }}
                    />
                  </span>
                </Field>
              </div>
              <p className="text-body-sm text-muted">{tb.detailsHint}</p>
              <div className="booking__nav booking__nav--end">
                <Button type="submit" variant="primary" size="lg" iconEnd="arrow-right" loading={checking} disabled={!name.trim() || !phone.trim()}>
                  {t.common.next}
                </Button>
              </div>
            </form>
          </Card>
        )}

        {current === DOCTOR && (
          <Card variant="marketing">
            <h2 className="booking__step-title">{tb.doctorTitle}</h2>
            {registeredAs && (
              <Alert
                className="booking__notice" tone="info" icon="user-check" title={tb.registeredTitle(registeredAs)}
                actions={<Button size="sm" variant="ghost" icon="phone" onClick={changePhone}>{tb.changePhone}</Button>}
              >
                {tb.registeredText}
              </Alert>
            )}
            {!doctors ? <Loading /> : bookable.length === 0 ? <EmptyState icon="stethoscope" title={tb.noDoctors} /> : (
              <div className="choice-grid">
                {bookable.map((d) => (
                  <ChoiceCard
                    key={d.id} name="doctor" checked={doctorId === d.id}
                    onChange={() => { setDoctorId(d.id); setServiceId(''); setStartAt(''); setPackageId(''); setStep(SERVICE); }}
                  >
                    <div className="booking-choice__head">
                      <Avatar name={d.name} size={48} />
                      <div>
                        <div className="booking-choice__name">{d.name}</div>
                        <div className="booking-choice__meta">{d.specialty}</div>
                      </div>
                    </div>
                    {d.bio && <p className="booking-choice__bio">{d.bio}</p>}
                  </ChoiceCard>
                ))}
              </div>
            )}
            <div className="booking__nav">
              <Button variant="ghost" icon="arrow-left" onClick={() => setStep(DETAILS)}>{tb.back}</Button>
            </div>
          </Card>
        )}

        {current === SERVICE && doctor && (
          <Card variant="marketing">
            <h2 className="booking__step-title">{tb.serviceTitle}</h2>
            {firstVisit && (
              <Alert className="booking__notice" tone="info" icon="stethoscope" title={tb.firstVisitTitle}>{tb.firstVisitText}</Alert>
            )}
            <h3 className="booking__group-title"><Icon name="clipboard-check" />{tb.singleSessions}</h3>
            <div className="choice-grid">
              {services.map((s: any) => (
                <ChoiceCard key={s.id} name="service" checked={serviceId === s.id && !packageId} onChange={() => pick(s.id, '')}>
                  <div className="booking-choice__name">{s.name}</div>
                  <div className="booking-choice__meta"><Icon name="clock" size={14} style={{ display: 'inline', verticalAlign: '-2px' }} /> {t.common.minutes(fmtNumber(s.durationMinutes))}</div>
                  <div className="booking-choice__price"><strong>{fmtMoney(s.price)}</strong></div>
                </ChoiceCard>
              ))}
            </div>
            {offered.length > 0 && <>
              <h3 className="booking__group-title"><Icon name="package" />{tb.packagesTitle}</h3>
              <div className="choice-grid">
                {offered.map((p) => (
                  <ChoiceCard key={p.id} name="service" checked={packageId === p.id} onChange={() => pick(p.service.id, p.id)}>
                    <div className="spread">
                      <span className="booking-choice__name">{p.name}</span>
                      {p.sellingPrice !== p.price && <Badge tone="accent" icon="tag">{tb.offer}</Badge>}
                    </div>
                    <div className="booking-choice__meta">{tb.packageSessions(fmtNumber(p.sessionsCount), p.service.name)}</div>
                    <div className="booking-choice__price">
                      <strong>{fmtMoney(p.sellingPrice)}</strong>
                      {p.sellingPrice !== p.price && <s>{fmtMoney(p.price)}</s>}
                    </div>
                    {p.sellingPrice !== p.price && p.offerEndsOn && <div className="booking-choice__meta">{tb.offerUntil(fmtDate(p.offerEndsOn))}</div>}
                  </ChoiceCard>
                ))}
              </div>
            </>}
            {packageId && <Alert className="booking__hint" tone="info">{tb.packageHint}</Alert>}
            <div className="booking__nav">
              <Button variant="ghost" icon="arrow-left" onClick={() => setStep(DOCTOR)}>{tb.back}</Button>
            </div>
          </Card>
        )}

        {current === TIME && service && (
          <Card variant="marketing">
            <h2 className="booking__step-title">{tb.timeTitle}</h2>
            <div className="stack-lg">
              <Field label={t.common.date} hint={`${fmtWeekday(dayOfWeek(date))} · ${fmtDate(date)}`}>
                <div className="input-group">
                  <IconButton
                    icon="chevron-left" label={t.ui.prevDay} variant="outline" size="md" disabled={date <= today}
                    onClick={() => { setDate(addDays(date, -1)); setStartAt(''); }}
                  />
                  <Input type="date" min={today} value={date} onChange={(e) => { setDate(e.target.value); setStartAt(''); }} />
                  <IconButton icon="chevron-right" label={t.ui.nextDay} variant="outline" size="md" onClick={() => { setDate(addDays(date, 1)); setStartAt(''); }} />
                </div>
              </Field>
              {slotsLoading && !slots ? <Loading /> : slots?.length === 0 ? <EmptyState compact icon="clock" title={tb.noFreeSlots} /> : (
                <div className="slots" role="group" aria-label={tb.timeTitle}>
                  {slots?.map((s) => (
                    <button
                      key={s.startAt} type="button" className="slot" aria-pressed={startAt === s.startAt}
                      onClick={() => { setStartAt(s.startAt); setStep(CONFIRM); }}
                    >
                      {fmtTime(s.startAt)}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="booking__nav">
              <Button variant="ghost" icon="arrow-left" onClick={() => setStep(SERVICE)}>{tb.back}</Button>
              {startAt && <Button variant="primary" iconEnd="arrow-right" onClick={() => setStep(CONFIRM)}>{t.common.next}</Button>}
            </div>
          </Card>
        )}

        {current === CONFIRM && service && (
          <Card variant="marketing">
            <h2 className="booking__step-title">{tb.confirmTitle}</h2>
            <form className="stack" onSubmit={book}>
              <DescriptionList columns={2} items={[
                [tb.summaryName, name],
                [tb.summaryPhone, (
                  <span className="cluster">
                    <Ltr>{phone}</Ltr>
                    {phoneStatus?.registered && <Badge tone="success" icon="user-check">{tb.registered}</Badge>}
                  </span>
                )],
                [tb.summaryDoctor, doctor?.name],
                pkg ? [tb.summaryPackage, pkg.name] : [tb.summaryService, service.name],
                [tb.summaryTime, <>{fmtWeekday(dayOfWeek(date))} {fmtDate(date)} · {fmtTime(startAt)}</>],
                [tb.summaryPrice, fmtMoney(pkg ? pkg.sellingPrice : service.price)],
              ]} />
              <p className="text-body-sm text-muted">{pkg ? tb.packageHint : tb.payAtClinic}</p>
              <div className="booking__nav">
                <Button variant="ghost" icon="arrow-left" onClick={() => setStep(TIME)}>{tb.back}</Button>
                <Button type="submit" variant="primary" size="lg" icon="calendar-check" loading={sending}>{tb.book}</Button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </>
  );
}
