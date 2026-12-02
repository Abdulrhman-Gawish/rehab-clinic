// The public "About us" and "Contact us" pages (FRONTEND_IMPLEMENTATION_GUIDE.md section 9.2). Static text, translated
// like the home page; the contact details come from src/site.ts. Contact has no form: visitors call, message the
// clinic on WhatsApp or book online.
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import type { Messages } from '../i18n/en';
import { usePageTitle } from '../layout/PublicLayout';
import { displayPhone, SITE } from '../site';
import { ButtonLink, Icon, IconCircle, PageBanner, SectionHeading, type IconName } from '../ui';
import { Ltr } from '../util';
import '../styles/areas/site.css';

type ExpertiseKey = keyof Messages['aboutPage']['expertise'];
const EXPERTISE: ExpertiseKey[] = ['ortho', 'neuro', 'shaping', 'manual'];

/** The closing "book now" band of the marketing pages (the home page's text). */
function BookBand() {
  const { t } = useI18n();
  return (
    <section className="container" style={{ marginBlockStart: 'var(--section-space)' }}>
      <div className="cta-band">
        <div>
          <h2>{t.home.ctaTitle}</h2>
          <p>{t.home.ctaText}</p>
        </div>
        <ButtonLink to="/book" variant="inverse" size="lg" icon="calendar">{t.site.bookNow}</ButtonLink>
      </div>
    </section>
  );
}

export function About() {
  const { t } = useI18n();
  const ta = t.aboutPage;
  usePageTitle(ta.title);
  return (
    <>
      <PageBanner
        image="/assets/images/covers/about.jpg" title={ta.title} text={ta.text}
        crumbs={[{ to: '/', label: t.site.home }, { label: ta.title }]}
      />

      <section className="section">
        <div className="container about-intro">
          <figure className="about-intro__photo">
            <img src="/assets/images/clinic/reception-desk.jpg" alt={ta.receptionAlt} width={1316} height={988} loading="lazy" />
          </figure>
          <div className="about-intro__body">
            <SectionHeading kicker={ta.introKicker} title={ta.introTitle} description={t.site.about} />
            <ul className="dot-list about-intro__list">
              {ta.offerings.map((o) => <li key={o}>{o}</li>)}
            </ul>
          </div>
        </div>
      </section>

      <section className="section section--subtle">
        <div className="container about-expertise">
          <div>
            <SectionHeading title={ta.expertiseTitle} />
            <div className="about-expertise__grid">
              {EXPERTISE.map((key) => (
                <article key={key} className="card card--marketing about-expertise__card">
                  <IconCircle icon="check-circle" size={56} />
                  <h3>{ta.expertise[key].title}</h3>
                  <p>{ta.expertise[key].text}</p>
                </article>
              ))}
            </div>
          </div>
          <img className="about-expertise__photo" src="/assets/images/about/expertise.jpg" alt="" width={649} height={1067} loading="lazy" />
        </div>
      </section>

      <BookBand />
    </>
  );
}

function ContactMethod({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <div className="contact-method">
      <IconCircle icon={icon} size={72} solid />
      <h2 className="contact-method__title">{title}</h2>
      <div className="contact-method__body">{children}</div>
    </div>
  );
}

export function Contact() {
  const { t } = useI18n();
  const tc = t.contactPage;
  usePageTitle(tc.title);
  return (
    <>
      <PageBanner
        image="/assets/images/covers/contact.jpg" title={tc.title} text={tc.text}
        crumbs={[{ to: '/', label: t.site.home }, { label: tc.title }]}
      />

      <section className="container contact-methods" aria-label={tc.title}>
        <div className="contact-methods__card">
          <ContactMethod icon="map-pin" title={tc.location}>
            <p>{t.site.address}</p>
            <a href={SITE.map.link} target="_blank" rel="noopener noreferrer">{tc.openMap}<Icon name="external-link" /></a>
          </ContactMethod>
          <ContactMethod icon="mail" title={tc.email}>
            <a href={`mailto:${SITE.email}`}><Ltr>{SITE.email}</Ltr></a>
          </ContactMethod>
          <ContactMethod icon="phone" title={tc.phones}>
            <ul className="contact-method__phones">
              {SITE.phones.map((p) => (
                <li key={p}><a href={`tel:${p}`} aria-label={t.site.call(displayPhone(p))}><Ltr>{displayPhone(p)}</Ltr></a></li>
              ))}
            </ul>
          </ContactMethod>
        </div>
      </section>

      <section className="section contact-section">
        <div className="container contact-more">
          <article className="card card--marketing contact-reach">
            <IconCircle icon="message" size={56} />
            <div>
              <h2>{tc.whatsappTitle}</h2>
              <p>{tc.whatsappText}</p>
            </div>
            <a className="btn btn--primary" href={SITE.whatsapp} target="_blank" rel="noopener noreferrer"><Icon name="message" />{tc.whatsappAction}</a>
          </article>
          <article className="card card--marketing contact-reach">
            <IconCircle icon="globe" size={56} />
            <div>
              <h2>{tc.followTitle}</h2>
              <p>{tc.followText}</p>
            </div>
            <div className="site-social contact-reach__social">
              {(['facebook', 'instagram', 'tiktok'] as const).map((key) => (
                <a key={key} href={SITE.social[key]} target="_blank" rel="noopener noreferrer" aria-label={t.site.social[key]} title={t.site.social[key]}>
                  <Icon name={key} />
                </a>
              ))}
            </div>
          </article>
        </div>

        <div className="container contact-map">
          <SectionHeading title={tc.mapTitle} />
          <iframe
            className="contact-map__frame" src={SITE.map.embed} title={tc.mapFrame}
            loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen
          />
        </div>
      </section>

      <BookBand />
    </>
  );
}
