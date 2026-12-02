// Meta Pixel (Facebook and Instagram ads): measures which ads bring visitors and bookings to the public website.
//
// What Meta receives, and nothing more:
//   PageView   one per public page, from PublicLayout (with the page address; while Meta keeps this pixel in its
//              "protected data mode", as it does for health businesses, its script sends the domain only)
//   Schedule   one per website booking that the server accepted, from PublicBooking, with no parameters: no name,
//              phone, doctor, service, package, time or reference code
//
// Only the public website loads it, only in production builds (npm run dev sends nothing), and never for a browser with
// a staff session. A loaded pixel cannot be unloaded, so the login and staff pages reload the page without it
// (WithoutPixel in App.tsx). Meta's own automatic tracking is off: a PageView on every address change (it would follow
// staff from the website into /login or /patients/...) and the button clicks and page metadata it would collect by
// itself. "Automatic advanced matching" (reading the name and phone typed in the booking form) is a setting of the
// pixel in Meta Events Manager, not in this code: keep it off there.

const PIXEL_ID = '507544723993078';
const SCRIPT = 'https://connect.facebook.net/en_US/fbevents.js';

/** Meta's fbq function: calls wait in `queue` until fbevents.js arrives and replays them. */
interface Fbq {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: Fbq;
  loaded: boolean;
  version: string;
  /** true: no automatic PageView when the address changes (history.pushState / popstate). */
  disablePushState?: boolean;
  /** true: every PageView call is sent (otherwise only the first one of the page load). */
  allowDuplicatePageViews?: boolean;
}

type PixelWindow = Window & { fbq?: Fbq; _fbq?: Fbq };

/** Whether this page load has loaded the pixel (only a new page load removes it). */
export function pixelLoaded(): boolean {
  return !!(window as PixelWindow).fbq;
}

/** The pixel, loaded on first use (Meta's base code, without its automatic tracking). Null in development. */
function pixel(): Fbq | null {
  if (!import.meta.env.PROD) return null;
  const w = window as PixelWindow;
  if (w.fbq) return w.fbq;
  const fbq: Fbq = function () {
    if (fbq.callMethod) fbq.callMethod(...Array.from(arguments));
    else fbq.queue.push(arguments);
  } as Fbq;
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = '2.0';
  fbq.queue = [];
  // This is a single-page app: we send each public page's PageView ourselves (PublicLayout), Meta follows no address.
  fbq.disablePushState = true;
  fbq.allowDuplicatePageViews = true;
  w.fbq = fbq;
  if (!w._fbq) w._fbq = fbq;
  const script = document.createElement('script');
  script.async = true;
  script.src = SCRIPT;
  document.head.appendChild(script);
  fbq('set', 'autoConfig', false, PIXEL_ID);
  fbq('init', PIXEL_ID);
  return fbq;
}

/** A public page was shown (loads the pixel on the first one). */
export function trackPageView() {
  pixel()?.('track', 'PageView');
}

/** The website booked an appointment. Nothing about it is sent; only on a page that already tracked a PageView. */
export function trackBooking() {
  if (pixelLoaded()) (window as PixelWindow).fbq?.('track', 'Schedule');
}
