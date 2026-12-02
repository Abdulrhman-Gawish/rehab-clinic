// The website's client reviews ("آراء عملائنا") and previous works ("سابقة أعمالنا"): the published entries the owner
// manages in pages/ClientReviews.tsx. Both have the same shape; works also have a category (the blog's). A list of
// cards with "show more", and one page per entry with its video, pictures and text. PDFs are never public.
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { API, get, qs } from '../api';
import { label, useI18n } from '../i18n';
import { usePageTitle } from '../layout/PublicLayout';
import { Badge, ButtonLink, EmptyState, Field, Icon, LoadMore, Loading, PageBanner, Select } from '../ui';
import { useLoad } from '../util';
import { CATEGORIES, PostDate } from './Blog';
import '../styles/areas/site.css';

export type ShowcaseKind = 'reviews' | 'works';

const KINDS: Record<ShowcaseKind, { api: string; path: string; cover: string; categories: boolean }> = {
  reviews: { api: '/public/client-reviews', path: '/reviews', cover: '/assets/images/covers/reviews.jpg', categories: false },
  works: { api: '/public/previous-works', path: '/works', cover: '/assets/images/covers/previous-work.webp', categories: true },
};
const PAGE_SIZE = 9;
const RELATED = 3;

interface Media { id: string; mimeType: string }
interface Entry {
  id: string; reviewType: 'TEXT' | 'IMAGE' | 'GALLERY' | 'VIDEO'; clientName: string; category?: string; content: string;
  keywords: string[]; video: Media | null; images: Media[]; createdAt: string; updatedAt: string;
}

const fileUrl = (kind: ShowcaseKind, entry: Entry, media: Media) => `${API}${KINDS[kind].api}/${entry.id}/files/${media.id}`;

/** One card: the first picture (a video's poster), a play mark on videos; the whole card opens the entry. */
function EntryCard({ kind, entry }: { kind: ShowcaseKind; entry: Entry }) {
  const { t } = useI18n();
  const ts = t.showcase;
  const poster = entry.images[0];
  return (
    <article className="card card--marketing card--interactive media-card">
      <div className="media-card__media showcase-card__media">
        {poster
          ? <img src={fileUrl(kind, entry, poster)} alt="" loading="lazy" width={800} height={500} />
          : <span className="showcase-card__placeholder"><Icon name={entry.video ? 'video' : 'message'} /></span>}
        {entry.video && <span className="showcase-card__play" aria-hidden="true"><Icon name="play" /></span>}
      </div>
      <div className="media-card__body">
        <div className="media-card__meta">
          <PostDate iso={entry.createdAt} />
          {entry.category && <Badge tone="neutral">{label(t.enums.BlogCategory, entry.category)}</Badge>}
        </div>
        <h3 className="media-card__title"><Link to={`${KINDS[kind].path}/${entry.id}`}>{entry.clientName}</Link></h3>
        {entry.content && <p className="media-card__excerpt" dir="auto">{entry.content}</p>}
        <span className="media-card__more" aria-hidden="true">
          {entry.video ? ts.watch : ts.readMore}<Icon name="arrow-right" />
        </span>
      </div>
    </article>
  );
}

/** The list page, no login: newest first, "show more" pages; works can be filtered by category. */
export function PublicShowcase({ kind }: { kind: ShowcaseKind }) {
  const { t } = useI18n();
  const ts = t.showcase;
  const tk = ts[kind];
  const conf = KINDS[kind];
  usePageTitle(tk.title);
  const [category, setCategory] = useState('');
  const [items, setItems] = useState<Entry[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const latest = useRef(0);

  const load = async (cat: string, p: number) => {
    const request = ++latest.current;
    setLoading(true);
    try {
      const r = await get(`${conf.api}${qs({ category: cat, page: p, limit: PAGE_SIZE })}`, { noAuth: true });
      if (request !== latest.current) return; // the filter changed meanwhile
      setItems((old) => (p === 1 ? r.items : [...old, ...r.items]));
      setPage(p);
      setPages(r.meta.totalPages);
    } catch { /* shown in the error toast */ } finally {
      if (request === latest.current) { setLoading(false); setLoaded(true); }
    }
  };
  // App.tsx keys this page by kind, so a kind change starts it over.
  useEffect(() => { load(category, 1); }, [category]);

  return (
    <>
      <PageBanner image={conf.cover} title={tk.title} text={tk.text} crumbs={[{ to: '/', label: t.site.home }, { label: tk.title }]} />
      <div className="container blog-page">
        {conf.categories && (
          <div className="blog-toolbar">
            <Field label={ts.filter}>
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">{ts.all}</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{label(t.enums.BlogCategory, c)}</option>)}
              </Select>
            </Field>
          </div>
        )}
        {!loaded && loading ? <Loading /> : items.length === 0 ? (
          <EmptyState icon={kind === 'works' ? 'award' : 'message'} title={tk.empty} />
        ) : (
          <div className="media-grid">
            {items.map((e) => <EntryCard key={e.id} kind={kind} entry={e} />)}
          </div>
        )}
        {page < pages && <LoadMore loading={loading} onClick={() => load(category, page + 1)}>{ts.showMore}</LoadMore>}
      </div>
    </>
  );
}

/** The video, in parts as the viewer plays it (the API answers Range requests); the first picture is its poster. */
function EntryVideo({ src, poster }: { src: string; poster?: string }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (failed) return <p className="showcase-video__error">{t.showcase.videoUnsupported}</p>;
  // Clients' own recordings: there are no caption files to add.
  return (
    <video
      key={src} className="showcase-video" src={src} poster={poster} controls playsInline preload="metadata"
      onError={() => setFailed(true)}
    />
  );
}

/** One published entry: its video (or pictures), text and keywords, then a few more entries. */
export function PublicShowcaseItem({ kind }: { kind: ShowcaseKind }) {
  const { t } = useI18n();
  const ts = t.showcase;
  const tk = ts[kind];
  const conf = KINDS[kind];
  const { id } = useParams();
  const [entry, , loading] = useLoad(() => get<Entry>(`${conf.api}/${id}`, { noAuth: true }), [id]);
  const [related] = useLoad(
    () => get<{ items: Entry[] }>(`${conf.api}${qs({ page: 1, limit: RELATED + 1 })}`, { noAuth: true }).then((r) => r.items),
    [],
  );
  // useLoad keeps the previous entry while the next one loads: only show the one asked for.
  const e = entry?.id === id ? entry : undefined;
  usePageTitle(e?.clientName ?? tk.title);
  const more = (related ?? []).filter((r) => r.id !== id).slice(0, RELATED);
  const pictures = e ? (e.video ? e.images.slice(1) : e.images) : [];

  return (
    <article className="article">
      <Link className="article__back" to={conf.path}><Icon name="arrow-left" />{tk.back}</Link>
      {!e && loading && <Loading />}
      {!e && !loading && (
        <EmptyState
          icon="alert-circle" title={tk.notFound}
          action={<ButtonLink to={conf.path} variant="secondary">{tk.back}</ButtonLink>}
        />
      )}
      {e && <>
        <h1 className="article__title" dir="auto">{e.clientName}</h1>
        <div className="article__meta">
          <PostDate iso={e.createdAt} />
          {e.category && <Badge tone="success">{label(t.enums.BlogCategory, e.category)}</Badge>}
        </div>
        {e.video && (
          <EntryVideo src={fileUrl(kind, e, e.video)} poster={e.images[0] ? fileUrl(kind, e, e.images[0]) : undefined} />
        )}
        {pictures.length > 0 && (
          <div className={pictures.length > 1 ? 'showcase-gallery' : undefined}>
            {pictures.map((m, i) => (
              <a key={m.id} href={fileUrl(kind, e, m)} target="_blank" rel="noopener noreferrer">
                <img
                  className={pictures.length > 1 ? 'showcase-gallery__img' : 'article__cover'} src={fileUrl(kind, e, m)}
                  alt={ts.photo(String(i + 1))} loading="lazy"
                />
              </a>
            ))}
          </div>
        )}
        {e.content && <p className="showcase-text" dir="auto">{e.content}</p>}
        {e.keywords.length > 0 && (
          <div className="article__keywords">
            <h2>{ts.keywords}</h2>
            {e.keywords.map((k) => <Badge key={k} tone="neutral">{k}</Badge>)}
          </div>
        )}
      </>}
      {e && more.length > 0 && (
        <section className="showcase-more">
          <h2 className="section-heading__title">{tk.more}</h2>
          <div className="media-grid">
            {more.map((r) => <EntryCard key={r.id} kind={kind} entry={r} />)}
          </div>
        </section>
      )}
    </article>
  );
}
