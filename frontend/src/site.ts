// The clinic's public contact details and website figures (verified legacy values, FRONTEND_IMPLEMENTATION_GUIDE.md
// section 12.1). Kept here, not in markup, so they change in one place. Text that is translated (address, service
// names, the founder's title) lives in src/i18n/areas/site.*.ts.
export const SITE = {
  domain: 'https://rehabeg.clinic',
  email: 'support@rehabeg.clinic',
  /** E.164, shown as "+20 1204515349". */
  phones: ['+201204515349', '+201507110041', '+201066205166', '+201125902099'],
  whatsapp: 'https://www.wa.link/mtmbq6',
  social: {
    facebook: 'https://www.facebook.com/rehabclinic11',
    instagram: 'https://www.instagram.com/rehabclinic11',
    tiktok: 'https://www.tiktok.com/@rehabclinic11',
  },
  /** The clinic's Google Maps place (the legacy contact page's map): the embedded map and a link that opens it. */
  map: {
    embed: 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3456.9219029414517!2d30.91598942494222!3d29.952924922902003!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x145857afcbabf70b%3A0xf2e55f869ed41f6!2z2YXYsdmD2LIg2LHZitmH2KfYqCDZhNmE2LnZhNin2Kwg2KfZhNi32KjZiti52Ykg2Ygg2KfZhNiq2K7Ys9mK2LM!5e0!3m2!1sar!2seg!4v1721492736304!5m2!1sar!2seg',
    link: 'https://maps.google.com/?cid=1093906284915016182',
  },
  /** The statistics strip on the home page. */
  stats: { beds: 7, sessions: 160000, clients: 20000, doctors: 10, years: 21 },
} as const;

/** "+201204515349" -> "+20 1204515349" (display only; links use the E.164 value). */
export const displayPhone = (e164: string) => e164.replace(/^\+20/, '+20 ');
