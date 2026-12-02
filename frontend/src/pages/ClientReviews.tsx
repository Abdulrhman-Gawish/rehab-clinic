// Client reviews (testimonials) and previous works ("Our work"): the OWNER's list, view and form, one set of pages for
// both sections (`section`). Every API call is OWNER only (403 for any other role); App.tsx also sends other roles
// away from these routes. The published entries are on the website (pages/Showcase.tsx).
import {
  useEffect, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode,
} from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { act, del, get, isAbort, notify, openFile, patch, post, qs } from '../api';
import { usePaged, type Page } from '../components';
import { fmtDate, fmtDateTime, fmtNumber, fmtPercent } from '../format';
import { label, msg, useI18n } from '../i18n';
import type { Messages } from '../i18n/en';
import {
  Alert, Badge, Button, ButtonLink, Card, confirmAction, cx, Dialog, EmptyState, Field, Icon, IconButton, Input, Loading,
  PageHeader, Person, SearchInput, Segmented, Select, StatusBadge, Switch, Table, Textarea, type IconName,
} from '../ui';
import { useLoad } from '../util';
import { CATEGORIES } from './Blog';
import '../styles/areas/reviews.css';

// The backend's rules (client-reviews.constants.ts, file-type.util.ts); the server checks them again.
const TYPES = ['TEXT', 'IMAGE', 'GALLERY', 'VIDEO'] as const;
type ReviewType = (typeof TYPES)[number];
const TYPE_ICONS: Record<ReviewType, IconName> = { TEXT: 'message', IMAGE: 'image', GALLERY: 'layout', VIDEO: 'video' };
const NAME_MIN = 2;
const NAME_MAX = 120;
const CONTENT_MAX = 5000;
const KEYWORDS_MAX = 20;
const KEYWORD_MAX = 50;
const FILES_MAX = 10; // the video included
const FILE_MAX_BYTES = 5 * 1024 * 1024;
const MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'pdf'];
// A VIDEO review has exactly one video; the other types none.
const VIDEO_MAX_BYTES = 200 * 1024 * 1024;
const VIDEO_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm'];
const VIDEO_ACCEPT = [...VIDEO_MIME_TYPES, ...VIDEO_EXTENSIONS.map((e) => `.${e}`)].join(',');
const KEYWORDS_SHOWN = 3;

// The two sections managed here; the API keeps them apart. A work also has a category (the blog's categories). The
// works' texts start from the reviews' (i18n/areas/works.*.ts), so the pages read either through textsOf.
export type Section = 'reviews' | 'works';
const SECTIONS: Record<Section, { api: string; base: string; icon: IconName; category: boolean }> = {
  reviews: { api: '/client-reviews', base: '/owner/reviews', icon: 'message', category: false },
  works: { api: '/previous-works', base: '/owner/works', icon: 'award', category: true },
};
const textsOf = (t: Messages, section: Section): Messages['reviews'] => (section === 'works' ? t.works : t.reviews);

interface Attachment { id: string; fileName: string; mimeType: string; sizeBytes: number; createdAt: string }
interface Review {
  id: string; reviewType: ReviewType; clientName: string; category?: string; content: string; keywords: string[];
  isPublished: boolean; attachmentCount: number; createdBy: { id: string; name: string }; createdAt: string; updatedAt: string;
}
interface ReviewDetail extends Review { attachments: Attachment[] }

const filePath = (api: string, reviewId: string, attachmentId: string) => `${api}/${reviewId}/attachments/${attachmentId}`;
const isImage = (mimeType: string) => mimeType.startsWith('image/');
const isVideo = (mimeType: string) => mimeType.startsWith('video/');
const collapse = (text: string) => text.trim().replace(/\s+/g, ' ');
const extensionOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');
/** The file says it is a video (its type or its name); whether it is one we take is checked separately. */
const claimsVideo = (file: File) => file.type.startsWith('video/') || VIDEO_EXTENSIONS.includes(extensionOf(file.name));
const acceptedVideo = (file: File) => VIDEO_MIME_TYPES.includes(file.type) || VIDEO_EXTENSIONS.includes(extensionOf(file.name));

function useSize() {
  const { t } = useI18n();
  return (bytes: number) =>
    bytes >= 1024 * 1024
      ? t.reviews.sizeMb(fmtNumber((bytes / (1024 * 1024)).toFixed(1)))
      : t.reviews.sizeKb(fmtNumber(Math.max(1, Math.round(bytes / 1024))));
}

/** A stored attachment as an object URL (the file needs the session cookie, so no plain <img src>). */
function useAttachmentUrl(path: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    let made: string | null = null;
    get<Blob>(path, { blob: true }).then((blob) => {
      if (!live) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    }, () => {});
    return () => { live = false; if (made) URL.revokeObjectURL(made); setUrl(null); };
  }, [path]);
  return url;
}

// ---------- shared pieces ----------

function Keywords({ list, max }: { list: string[]; max?: number }) {
  const { t } = useI18n();
  const shown = max ? list.slice(0, max) : list;
  return (
    <span className="review-keywords">
      {shown.map((k) => <Badge key={k} tone="outline">{k}</Badge>)}
      {list.length > shown.length && <Badge tone="neutral" title={list.slice(shown.length).join(t.common.listSep)}>{t.reviews.moreKeywords(fmtNumber(list.length - shown.length))}</Badge>}
    </span>
  );
}

function PublishedBadge({ published }: { published: boolean }) {
  const { t } = useI18n();
  return <Badge tone={published ? 'success' : 'neutral'} dot>{published ? t.reviews.published : t.reviews.draft}</Badge>;
}

/** One file: a picture preview or a document icon, its name and size; opens on click. */
function FileTile({ name, mimeType, sizeBytes, previewUrl, isNew, onOpen, onRemove }: {
  name: string; mimeType: string; sizeBytes: number; previewUrl: string | null; isNew?: boolean;
  onOpen: () => void; onRemove?: () => void;
}) {
  const { t } = useI18n();
  const size = useSize();
  return (
    <li className="file-tile">
      <button type="button" className="file-tile__open" onClick={onOpen} title={t.reviews.openFile(name)}>
        <span className="file-tile__media">
          {previewUrl ? <img src={previewUrl} alt="" /> : <Icon name={isImage(mimeType) ? 'image' : 'file-text'} />}
        </span>
        <span className="file-tile__name"><bdi>{name}</bdi></span>
        <span className="file-tile__meta">
          {isNew && <Badge tone="info">{t.reviews.newFile}</Badge>}
          <bdi>{size(sizeBytes)}</bdi>
        </span>
      </button>
      {onRemove && (
        <button type="button" className="file-tile__remove" aria-label={t.reviews.remove(name)} title={t.reviews.remove(name)} onClick={onRemove}>
          <Icon name="x" />
        </button>
      )}
    </li>
  );
}

/** An attachment already saved on the review (its preview is fetched with the session). */
function StoredTile({ api, reviewId, file, onRemove }: { api: string; reviewId: string; file: Attachment; onRemove?: () => void }) {
  const path = filePath(api, reviewId, file.id);
  const preview = useAttachmentUrl(isImage(file.mimeType) ? path : null);
  return (
    <FileTile
      name={file.fileName} mimeType={file.mimeType} sizeBytes={file.sizeBytes} previewUrl={preview}
      onOpen={() => openFile(path)} onRemove={onRemove}
    />
  );
}

// ---------- video ----------

/** The browser's player for a video URL; a format this browser can't play offers the download instead. */
function VideoPlayer({ src, fileName, autoPlay }: { src: string; fileName: string; autoPlay?: boolean }) {
  const { t } = useI18n();
  const [unplayable, setUnplayable] = useState(false);
  useEffect(() => setUnplayable(false), [src]);
  if (unplayable) {
    return (
      <Alert
        tone="warning" className="review-video__unplayable"
        actions={<a className="btn btn--outline btn--sm" href={src} download={fileName}><Icon name="download" />{t.reviews.download}</a>}
      >
        {t.reviews.videoUnplayable}
      </Alert>
    );
  }
  // Clients' own recordings: there are no caption files to add.
  return (
    <video className="review-video__player" src={src} controls playsInline preload="metadata" autoPlay={autoPlay} onError={() => setUnplayable(true)} />
  );
}

/** Name, size and the actions under a video. */
function VideoMeta({ fileName, sizeBytes, isNew, children }: { fileName: string; sizeBytes: number; isNew?: boolean; children?: ReactNode }) {
  const { t } = useI18n();
  const size = useSize();
  return (
    <div className="review-video__meta">
      <Icon name="video" />
      <bdi className="review-video__name">{fileName}</bdi>
      {isNew && <Badge tone="info">{t.reviews.newFile}</Badge>}
      <bdi className="review-video__size">{size(sizeBytes)}</bdi>
      {children && <span className="review-video__actions">{children}</span>}
    </div>
  );
}

/**
 * A saved video. Videos are large, so the file is fetched (with the session, like every attachment) only when the
 * owner presses play, with the progress shown; then it plays in the page.
 */
function StoredVideo({ api, reviewId, file, actions }: { api: string; reviewId: string; file: Attachment; actions?: ReactNode }) {
  const { t } = useI18n();
  const tr = t.reviews;
  const [url, setUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null); // 0..1 while loading
  const [failed, setFailed] = useState(false);
  const loading = useRef<AbortController | null>(null);
  useEffect(() => () => loading.current?.abort(), []);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  // Another file (a replaced video) starts over.
  useEffect(() => { loading.current?.abort(); setUrl(null); setProgress(null); setFailed(false); }, [file.id]);

  const load = async () => {
    const controller = new AbortController();
    loading.current = controller;
    setFailed(false);
    setProgress(0);
    try {
      const blob = await get<Blob>(filePath(api, reviewId, file.id), {
        blob: true, signal: controller.signal,
        onDownloadProgress: (loaded, total) => setProgress(Math.min(1, loaded / (total || file.sizeBytes))),
      });
      if (!controller.signal.aborted) setUrl(URL.createObjectURL(blob));
    } catch (e) {
      if (!isAbort(e)) setFailed(true);
    } finally {
      if (loading.current === controller) { loading.current = null; setProgress(null); }
    }
  };

  const percent = progress === null ? '' : fmtPercent(Math.floor(progress * 100));
  return (
    <div className="review-video">
      {url ? <VideoPlayer src={url} fileName={file.fileName} autoPlay /> : (
        <button type="button" className="review-video__poster" onClick={load} disabled={progress !== null} aria-busy={progress !== null || undefined}>
          <span className="review-video__play" aria-hidden="true"><Icon name={failed ? 'refresh' : 'play'} /></span>
          <span className="review-video__title">
            {progress !== null ? tr.loadingVideo(percent) : failed ? <>{tr.videoFailed} {tr.retry}</> : tr.playVideo}
          </span>
          {progress !== null && (
            <span className="progress review-video__progress" role="progressbar" aria-label={tr.playVideo}
              aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(progress * 100)}>
              <span style={{ width: `${progress * 100}%` }} />
            </span>
          )}
        </button>
      )}
      <VideoMeta fileName={file.fileName} sizeBytes={file.sizeBytes}>
        {url && <a className="btn btn--ghost btn--sm" href={url} download={file.fileName}><Icon name="download" />{tr.download}</a>}
        {actions}
      </VideoMeta>
    </div>
  );
}

// ---------- list ----------

/**
 * OWNER: every client review (or previous work), newest first, paged on the server; search, type, published and (for
 * works) category filters in the URL.
 */
export function ClientReviews({ section = 'reviews' }: { section?: Section }) {
  const { t } = useI18n();
  const tr = textsOf(t, section);
  const conf = SECTIONS[section];
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const type = params.get('type') ?? '';
  const status = params.get('status') ?? '';
  const category = params.get('category') ?? '';
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);
  const [viewing, setViewing] = useState<string | null>(null);

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };
  const path = `${conf.api}${qs({
    search: q, reviewType: type, category: conf.category ? category : undefined,
    isPublished: status === 'published' ? true : status === 'draft' ? false : undefined,
  })}`;
  const { res, reload, pager } = usePaged<Page<Review>>(path, 20);
  const rows = res?.items ?? [];
  const filtered = !!(q || type || status || category);

  const remove = async (r: Review) => {
    const ok = await confirmAction({
      title: tr.deleteTitle, message: textsOf(msg(), section).confirmDelete(r.clientName), tone: 'danger', confirmLabel: t.common.delete,
    });
    if (!ok) return;
    if (await act(() => del(`${conf.api}/${r.id}`), tr.deleted)) {
      if (viewing === r.id) setViewing(null);
      reload();
    }
  };
  const togglePublish = (r: Review) =>
    act(() => patch(`${conf.api}/${r.id}`, { isPublished: !r.isPublished }), r.isPublished ? tr.unpublishedDone : tr.publishedDone)
      .then((ok) => { if (ok) reload(); });

  const c = tr.col;
  return (
    <>
      <PageHeader
        title={tr.title} description={tr.subtitle}
        actions={<ButtonLink to={`${conf.base}/new`} variant="primary" icon="plus">{tr.add}</ButtonLink>}
      />

      <div className="stack-lg">
        <Card>
          <div className="review-filters">
            <form className="input-group" role="search" onSubmit={(e) => { e.preventDefault(); setParam('q', search.trim()); }}>
              <SearchInput placeholder={tr.searchPh} aria-label={tr.searchPh} maxLength={100} value={search} onChange={(e) => setSearch(e.target.value)} />
              <Button type="submit" variant="primary" icon="search">{t.common.search}</Button>
            </form>
            <Select aria-label={tr.typeFilter} value={type} onChange={(e) => setParam('type', e.target.value)}>
              <option value="">{tr.allTypes}</option>
              {TYPES.map((v) => <option key={v} value={v}>{label(t.enums.ClientReviewType, v)}</option>)}
            </Select>
            {conf.category && (
              <Select aria-label={t.works.categoryLabel} value={category} onChange={(e) => setParam('category', e.target.value)}>
                <option value="">{t.works.allCategories}</option>
                {CATEGORIES.map((v) => <option key={v} value={v}>{label(t.enums.BlogCategory, v)}</option>)}
              </Select>
            )}
            <Select aria-label={tr.statusFilter} value={status} onChange={(e) => setParam('status', e.target.value)}>
              <option value="">{tr.allStatuses}</option>
              <option value="published">{tr.published}</option>
              <option value="draft">{tr.draft}</option>
            </Select>
            {filtered && <Button variant="ghost" icon="x" onClick={() => setParams({}, { replace: true })}>{t.ui.clearFilters}</Button>}
          </div>
        </Card>

        <Card flush title={tr.title} icon={conf.icon} description={res && tr.count(fmtNumber(res.meta.total))}>
          {!res ? <Loading /> : (
            <Table
              dense
              head={<>
                <th>{c.client}</th><th>{c.type}</th><th>{c.review}</th><th>{c.keywords}</th><th>{c.files}</th><th>{c.status}</th>
                <th className="actions"><span className="visually-hidden">{t.ui.actions}</span></th>
              </>}
              isEmpty={rows.length === 0}
              empty={filtered
                ? <EmptyState compact icon="search" title={t.ui.noResults} text={t.ui.noResultsHint} />
                : <EmptyState compact icon={conf.icon} title={tr.empty} text={tr.emptyHint}
                    action={<ButtonLink to={`${conf.base}/new`} variant="primary" icon="plus">{tr.add}</ButtonLink>} />}
            >
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="review-client">
                    {conf.category ? (
                      // A work's title, not a person: no avatar. Its category under it (a column would not fit).
                      <div className="review-title">
                        <span className="cell-strong" dir="auto">{r.clientName}</span>
                        <Badge tone="neutral">{label(t.enums.BlogCategory, r.category)}</Badge>
                        <span className="text-muted text-body-sm">{tr.addedOn(fmtDate(r.createdAt.slice(0, 10)))}</span>
                      </div>
                    ) : <Person name={r.clientName} size={32} meta={tr.addedOn(fmtDate(r.createdAt.slice(0, 10)))} />}
                  </td>
                  <td><StatusBadge kind="ClientReviewType" value={r.reviewType} dot={false} /></td>
                  <td>
                    {r.content
                      ? <p className="review-excerpt" dir="auto" title={r.content}>{r.content}</p>
                      : <span className="text-muted text-body-sm">{tr.noText}</span>}
                  </td>
                  <td>{r.keywords.length ? <Keywords list={r.keywords} max={KEYWORDS_SHOWN} /> : <span className="text-muted">{t.common.none}</span>}</td>
                  <td className="nowrap">
                    {r.attachmentCount > 0
                      ? <span className="review-files" title={tr.filesCount(fmtNumber(r.attachmentCount))}><Icon name="paperclip" />{fmtNumber(r.attachmentCount)}</span>
                      : <span className="text-muted">{t.common.none}</span>}
                  </td>
                  <td><PublishedBadge published={r.isPublished} /></td>
                  <td className="actions">
                    <div className="row-actions review-row-actions">
                      <IconButton icon="eye" label={t.ui.view} onClick={() => setViewing(r.id)} />
                      <Link className="icon-btn" to={`${conf.base}/${r.id}/edit`} aria-label={t.common.edit} title={t.common.edit}><Icon name="pencil" /></Link>
                      <IconButton icon={r.isPublished ? 'eye-off' : 'globe'} label={r.isPublished ? tr.unpublish : tr.publish} onClick={() => togglePublish(r)} />
                      <IconButton icon="trash" variant="danger" label={t.common.delete} onClick={() => remove(r)} />
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          )}
          {pager}
        </Card>
      </div>

      {viewing && <ReviewDialog section={section} id={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

/** The whole review: its video, text, keywords and attachments (pictures previewed, every file opens in a new tab). */
function ReviewDialog({ section, id, onClose }: { section: Section; id: string; onClose: () => void }) {
  const { t } = useI18n();
  const tr = textsOf(t, section);
  const conf = SECTIONS[section];
  const [r, , loading] = useLoad(() => get<ReviewDetail>(`${conf.api}/${id}`), [id]);
  const video = r?.attachments.find((a) => isVideo(a.mimeType));
  const files = r?.attachments.filter((a) => a !== video) ?? [];
  return (
    <Dialog
      open onClose={onClose} size="lg" title={r ? tr.viewTitle(r.clientName) : tr.title}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t.common.close}</Button>
        {r && <ButtonLink to={`${conf.base}/${id}/edit`} variant="primary" icon="pencil">{t.common.edit}</ButtonLink>}
      </>}
    >
      {!r ? (loading ? <Loading /> : <EmptyState compact icon="alert-circle" title={t.errors.http[404]} />) : (
        <div className="stack">
          <div className="cluster">
            <StatusBadge kind="ClientReviewType" value={r.reviewType} dot={false} />
            {r.category && <Badge tone="neutral">{label(t.enums.BlogCategory, r.category)}</Badge>}
            <PublishedBadge published={r.isPublished} />
          </div>
          {video && <StoredVideo api={conf.api} reviewId={r.id} file={video} />}
          {r.content
            ? <p className="review-text" dir="auto">{r.content}</p>
            : <p className="text-muted text-body-sm">{tr.noText}</p>}
          <section>
            <h3 className="review-section-title">{tr.keywordsLabel}</h3>
            {r.keywords.length ? <Keywords list={r.keywords} /> : <p className="text-muted text-body-sm">{tr.noKeywords}</p>}
          </section>
          <section>
            <h3 className="review-section-title">{video ? tr.attachmentsVideoLabel : tr.attachmentsLabel}</h3>
            {files.length ? (
              <ul className="file-tiles">{files.map((a) => <StoredTile key={a.id} api={conf.api} reviewId={r.id} file={a} />)}</ul>
            ) : <p className="text-muted text-body-sm">{tr.noFiles}</p>}
          </section>
          <p className="text-muted text-body-sm">{tr.addedBy(fmtDateTime(r.createdAt), r.createdBy.name)}</p>
        </div>
      )}
    </Dialog>
  );
}

// ---------- add / edit ----------

interface NewFile { key: string; file: File; previewUrl: string | null }
interface PickedVideo { file: File; url: string }
interface Errors { clientName?: string; category?: string; content?: string; video?: string }
interface UploadProgress { loaded: number; total: number }

let fileSeq = 0;

/**
 * OWNER: add a review (/owner/reviews/new) or edit one (/owner/reviews/:id/edit); the same for previous works under
 * /owner/works. One request saves everything.
 */
export function ClientReviewForm({ section = 'reviews' }: { section?: Section }) {
  const { t } = useI18n();
  const tr = textsOf(t, section);
  const conf = SECTIONS[section];
  const size = useSize();
  const { id } = useParams();
  const editing = id !== undefined;
  const nav = useNavigate();
  const [review, , loadingReview] = useLoad(
    () => (id ? get<ReviewDetail>(`${conf.api}/${id}`) : Promise.resolve(undefined)), [id],
  );

  const [reviewType, setReviewType] = useState<ReviewType>('TEXT');
  const [clientName, setClientName] = useState('');
  const [category, setCategory] = useState('');
  const [content, setContent] = useState('');
  const [keywords, setKeywords] = useState<string[]>([]);
  const [keyword, setKeyword] = useState('');
  const [isPublished, setIsPublished] = useState(false);
  const [newFiles, setNewFiles] = useState<NewFile[]>([]);
  const [newVideo, setNewVideo] = useState<PickedVideo | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [dragOver, setDragOver] = useState(false);
  const [videoDragOver, setVideoDragOver] = useState(false);
  const [saving, setSaving] = useState(false);
  const [upload, setUpload] = useState<UploadProgress | null>(null);
  const [dirty, setDirty] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const categoryRef = useRef<HTMLSelectElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const uploading = useRef<AbortController | null>(null);

  // The review being edited fills the form once it arrives.
  useEffect(() => {
    if (!review) return;
    setReviewType(review.reviewType); setClientName(review.clientName); setCategory(review.category ?? ''); setContent(review.content);
    setKeywords(review.keywords); setIsPublished(review.isPublished); setRemoved([]); setDirty(false);
  }, [review]);

  // Picked files are previewed from object URLs; free them when the page closes. Leaving stops an upload.
  const urls = useRef(new Set<string>());
  useEffect(() => () => {
    uploading.current?.abort();
    urls.current.forEach((u) => URL.revokeObjectURL(u));
  }, []);
  const makeUrl = (file: File) => { const url = URL.createObjectURL(file); urls.current.add(url); return url; };
  const dropUrl = (url: string) => { URL.revokeObjectURL(url); urls.current.delete(url); };

  // Closing the tab while a video uploads would lose it: the browser asks first.
  const sending = saving && upload !== null && upload.loaded < upload.total;
  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [sending]);

  const changed = <T,>(set: (value: T) => void) => (value: T) => { set(value); setDirty(true); };

  const isVideoType = reviewType === 'VIDEO';
  const attachments = review?.attachments ?? [];
  const storedVideo = attachments.find((a) => isVideo(a.mimeType) && !removed.includes(a.id));
  const storedDocs = attachments.filter((a) => !isVideo(a.mimeType) && !removed.includes(a.id));
  // A newly picked video replaces the saved one when the review is saved.
  const hasVideo = !!(newVideo || storedVideo);
  // Room for pictures and PDFs: the video (or its place) counts toward the 10.
  const docsMax = FILES_MAX - (isVideoType ? 1 : 0);
  const docCount = storedDocs.length + newFiles.length;
  const full = docCount >= docsMax;

  const addKeywords = (text: string) => {
    const next = [...keywords];
    for (const raw of text.split(/[,،]/)) {
      const k = collapse(raw).slice(0, KEYWORD_MAX);
      if (k && next.length < KEYWORDS_MAX && !next.some((x) => x.toLocaleLowerCase() === k.toLocaleLowerCase())) next.push(k);
    }
    return next;
  };
  const commitKeyword = () => {
    if (!keyword.trim()) return;
    setKeywords(addKeywords(keyword));
    setKeyword('');
    setDirty(true);
  };
  const onKeywordKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'Enter' || e.key === ',' || e.key === '،') && !e.nativeEvent.isComposing) {
      e.preventDefault();
      commitKeyword();
    } else if (e.key === 'Backspace' && !keyword && keywords.length) {
      setKeywords(keywords.slice(0, -1));
      setDirty(true);
    }
  };

  /** The review's video (picked, dropped or a replacement). Returns the problem, if any. */
  const takeVideo = (file: File): string | undefined => {
    if (!acceptedVideo(file)) return tr.errors.videoType(file.name);
    if (file.size > VIDEO_MAX_BYTES) return tr.errors.videoSize(file.name);
    if (newVideo) dropUrl(newVideo.url);
    setNewVideo({ file, url: makeUrl(file) });
    setErrors((old) => ({ ...old, video: undefined }));
    setDirty(true);
    return undefined;
  };
  const pickVideo = (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    setErrors((old) => ({ ...old, video: takeVideo(file) }));
  };
  const removeNewVideo = () => {
    if (newVideo) dropUrl(newVideo.url);
    setNewVideo(null);
    setDirty(true);
  };
  const onVideoDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setVideoDragOver(false);
    pickVideo(e.dataTransfer.files);
  };

  const takeFiles = (list: FileList | null) => {
    if (!list?.length) return;
    const problems: string[] = [];
    const accepted: NewFile[] = [];
    let room = docsMax - docCount;
    let videoTaken = hasVideo;
    const tooMany = tr.errors.tooMany(fmtNumber(FILES_MAX));
    for (const file of Array.from(list)) {
      if (claimsVideo(file)) {
        // A video goes to the video field, and only on a VIDEO review.
        const problem = !isVideoType ? tr.errors.videoNeedsType : videoTaken ? tr.errors.oneVideo : takeVideo(file);
        if (problem && !problems.includes(problem)) problems.push(problem);
        if (!problem) videoTaken = true;
      } else if (!MIME_TYPES.includes(file.type) && !EXTENSIONS.includes(extensionOf(file.name))) problems.push(tr.errors.fileType(file.name));
      else if (file.size > FILE_MAX_BYTES) problems.push(tr.errors.fileSize(file.name));
      else if (room <= 0) { if (!problems.includes(tooMany)) problems.push(tooMany); }
      else {
        accepted.push({ key: `f${++fileSeq}`, file, previewUrl: file.type.startsWith('image/') ? makeUrl(file) : null });
        room--;
      }
    }
    setFileErrors(problems);
    if (accepted.length) { setNewFiles((old) => [...old, ...accepted]); setDirty(true); }
  };
  const dropNewFile = (f: NewFile) => {
    if (f.previewUrl) dropUrl(f.previewUrl);
    setNewFiles((old) => old.filter((x) => x.key !== f.key));
    setFileErrors([]);
    setDirty(true);
  };
  const openNewFile = (f: NewFile) => window.open(f.previewUrl ?? makeUrl(f.file), '_blank', 'noopener');
  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (!full) takeFiles(e.dataTransfer.files);
  };

  const validate = (): Errors => {
    const name = collapse(clientName);
    return {
      clientName: name.length < NAME_MIN || name.length > NAME_MAX ? tr.errors.clientName : undefined,
      category: conf.category && !category ? t.works.errors.category : undefined,
      video: isVideoType && !hasVideo ? tr.errors.video : undefined,
      content: !isVideoType && !content.trim() ? tr.errors.content : undefined,
    };
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validate();
    setErrors(found);
    if (found.clientName) { nameRef.current?.focus(); return; }
    if (found.category) { categoryRef.current?.focus(); return; }
    if (found.video) { videoInputRef.current?.focus(); return; }
    if (found.content) { contentRef.current?.focus(); return; }
    // A keyword still in the box counts too.
    const finalKeywords = keyword.trim() ? addKeywords(keyword) : keywords;

    const form = new FormData();
    form.append('reviewType', reviewType);
    form.append('clientName', collapse(clientName));
    if (conf.category) form.append('category', category);
    form.append('content', content.trim());
    // One empty field means "no keywords" (multipart cannot send an empty list).
    if (finalKeywords.length) finalKeywords.forEach((k) => form.append('keywords', k)); else form.append('keywords', '');
    form.append('isPublished', String(isPublished));
    // Only a VIDEO review keeps a video: a new one replaces the saved one, another type drops it.
    const sendVideo = isVideoType && newVideo;
    if (sendVideo) form.append('attachments', newVideo.file, newVideo.file.name);
    newFiles.forEach((f) => form.append('attachments', f.file, f.file.name));
    const removeIds = [...removed];
    if (storedVideo && (sendVideo || !isVideoType)) removeIds.push(storedVideo.id);
    removeIds.forEach((attachmentId) => form.append('removeAttachmentIds', attachmentId));

    const controller = new AbortController();
    uploading.current = controller;
    const withFiles = !!sendVideo || newFiles.length > 0;
    const opts = {
      signal: controller.signal,
      ...(withFiles && { onUploadProgress: (loaded: number, total: number) => setUpload({ loaded, total }) }),
    };
    setSaving(true);
    const ok = await act(() => (editing ? patch(`${conf.api}/${id}`, form, opts) : post(conf.api, form, opts)), editing ? tr.saved : tr.added);
    if (uploading.current === controller) uploading.current = null;
    setSaving(false);
    setUpload(null);
    if (ok) nav(conf.base);
    else if (controller.signal.aborted) notify(tr.uploadCancelled, 'info');
  };

  const cancel = async () => {
    if (dirty && !(await confirmAction({ title: tr.leaveTitle, message: tr.leaveText, confirmLabel: tr.leave, tone: 'danger' }))) return;
    nav(conf.base);
  };

  const header = (
    <PageHeader
      title={editing ? tr.editTitle : tr.newTitle} description={editing ? tr.editSubtitle : tr.newSubtitle}
      back={{ to: conf.base, label: tr.title }}
    />
  );
  if (editing && !review) {
    return (
      <div className="review-editor">
        {header}
        {loadingReview ? <Loading /> : (
          <EmptyState
            icon="alert-circle" title={t.errors.http[404]}
            action={<ButtonLink to={conf.base} variant="secondary" icon="arrow-left">{tr.title}</ButtonLink>}
          />
        )}
      </div>
    );
  }

  const percent = upload && upload.total ? Math.floor((upload.loaded / upload.total) * 100) : 0;
  const replaceVideoButton = (
    <Button variant="ghost" size="sm" icon="refresh" onClick={() => videoInputRef.current?.click()} disabled={saving}>{tr.replaceVideo}</Button>
  );
  return (
    <div className="review-editor">
      {header}
      <form className="card review-form" onSubmit={submit} noValidate aria-busy={saving || undefined}>
        <Field group label={tr.typeLabel}>
          <Segmented
            block label={tr.typeLabel} value={reviewType} onChange={changed(setReviewType)} className="review-types"
            options={TYPES.map((v) => ({ value: v, label: label(t.enums.ClientReviewType, v), icon: TYPE_ICONS[v] }))}
          />
          {!isVideoType && hasVideo && <Alert tone="warning" className="review-type-note">{tr.videoTypeNote}</Alert>}
        </Field>

        <Field label={tr.clientLabel} error={errors.clientName}>
          <Input
            ref={nameRef} value={clientName} maxLength={NAME_MAX} placeholder={tr.clientPh} autoComplete="off" dir="auto"
            aria-invalid={!!errors.clientName || undefined}
            onChange={(e) => { changed(setClientName)(e.target.value); if (errors.clientName) setErrors({ ...errors, clientName: undefined }); }}
          />
        </Field>

        {conf.category && (
          <Field label={t.works.categoryLabel} error={errors.category}>
            <Select
              ref={categoryRef} value={category} aria-invalid={!!errors.category || undefined}
              onChange={(e) => { changed(setCategory)(e.target.value); if (errors.category) setErrors({ ...errors, category: undefined }); }}
            >
              <option value="">{t.works.categoryPh}</option>
              {CATEGORIES.map((v) => <option key={v} value={v}>{label(t.enums.BlogCategory, v)}</option>)}
            </Select>
          </Field>
        )}

        {isVideoType && (
          <Field group label={tr.videoLabel} hint={tr.videoHint} error={errors.video}>
            {/* One input for the first pick and for "Replace": the drop area below is its label. */}
            <input
              ref={videoInputRef} id="review-video-input" className="review-video__input" type="file" accept={VIDEO_ACCEPT}
              aria-label={tr.videoDropTitle} aria-invalid={!!errors.video || undefined} disabled={saving}
              tabIndex={hasVideo ? -1 : undefined}
              onChange={(e) => { pickVideo(e.target.files); e.target.value = ''; }}
            />
            {newVideo ? (
              <div className="review-video">
                <VideoPlayer src={newVideo.url} fileName={newVideo.file.name} />
                <VideoMeta fileName={newVideo.file.name} sizeBytes={newVideo.file.size} isNew>
                  {replaceVideoButton}
                  <Button variant="ghost" size="sm" icon="x" onClick={removeNewVideo} disabled={saving}>{tr.removeVideo}</Button>
                </VideoMeta>
              </div>
            ) : storedVideo && review ? (
              <StoredVideo
                api={conf.api} reviewId={review.id} file={storedVideo}
                actions={<>
                  {replaceVideoButton}
                  <Button variant="ghost" size="sm" icon="x" disabled={saving}
                    onClick={() => { setRemoved([...removed, storedVideo.id]); setDirty(true); }}>{tr.removeVideo}</Button>
                </>}
              />
            ) : (
              <label
                htmlFor="review-video-input"
                className={cx('review-drop', 'review-drop--video', videoDragOver && 'is-over', errors.video && 'is-invalid')}
                onDragOver={(e) => { e.preventDefault(); setVideoDragOver(true); }}
                onDragLeave={() => setVideoDragOver(false)}
                onDrop={onVideoDrop}
              >
                <span className="icon-circle review-drop__plus"><Icon name="video" /></span>
                <span className="review-drop__title">{tr.videoDropTitle}</span>
                <span className="review-drop__text">{tr.videoDropText}</span>
              </label>
            )}
          </Field>
        )}

        <Field
          label={tr.contentLabel} error={errors.content} optional={isVideoType}
          hint={<>{isVideoType && <>{tr.contentVideoHint}<br /></>}{tr.charCount(fmtNumber(content.length), fmtNumber(CONTENT_MAX))}</>}
        >
          <Textarea
            ref={contentRef} rows={isVideoType ? 4 : 7} value={content} maxLength={CONTENT_MAX} dir="auto"
            placeholder={isVideoType ? tr.contentVideoPh : tr.contentPh}
            aria-invalid={!!errors.content || undefined}
            onChange={(e) => { changed(setContent)(e.target.value); if (errors.content) setErrors({ ...errors, content: undefined }); }}
          />
        </Field>

        <div className="stack-sm">
          <Field label={tr.keywordsLabel} optional hint={tr.keywordsHint(fmtNumber(keywords.length), fmtNumber(KEYWORDS_MAX))}>
            <Input
              value={keyword} maxLength={KEYWORD_MAX} placeholder={tr.keywordPh} disabled={keywords.length >= KEYWORDS_MAX}
              onChange={(e) => setKeyword(e.target.value)} onKeyDown={onKeywordKey} onBlur={commitKeyword}
            />
          </Field>
          {keywords.length > 0 && (
            <div className="keyword-chips">
              {keywords.map((k) => (
                <span key={k} className="chip">
                  <bdi>{k}</bdi>
                  <button type="button" aria-label={tr.removeKeyword(k)} title={tr.removeKeyword(k)}
                    onClick={() => { setKeywords(keywords.filter((x) => x !== k)); setDirty(true); }}>
                    <Icon name="x" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <Field
          group label={isVideoType ? tr.attachmentsVideoLabel : tr.attachmentsLabel} optional
          hint={isVideoType ? tr.attachmentsVideoHint(fmtNumber(FILES_MAX)) : tr.attachmentsHint(fmtNumber(FILES_MAX))}
        >
          <label
            className={cx('review-drop', dragOver && 'is-over', full && 'is-disabled')}
            onDragOver={(e) => { e.preventDefault(); if (!full) setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <input
              type="file" multiple accept={MIME_TYPES.join(',')} disabled={full || saving} aria-label={tr.dropTitle}
              onChange={(e) => { takeFiles(e.target.files); e.target.value = ''; }}
            />
            <span className="icon-circle review-drop__plus"><Icon name="plus" /></span>
            <span className="review-drop__title">{full ? tr.errors.tooMany(fmtNumber(FILES_MAX)) : tr.dropTitle}</span>
            {!full && <span className="review-drop__text">{tr.dropText}</span>}
          </label>
          {fileErrors.length > 0 && (
            <Alert tone="error" className="review-file-errors">
              {fileErrors.map((problem) => <div key={problem}><bdi>{problem}</bdi></div>)}
            </Alert>
          )}
          {docCount > 0 && (
            <ul className="file-tiles">
              {review && storedDocs.map((a) => (
                <StoredTile key={a.id} api={conf.api} reviewId={review.id} file={a} onRemove={() => { setRemoved([...removed, a.id]); setFileErrors([]); setDirty(true); }} />
              ))}
              {newFiles.map((f) => (
                <FileTile
                  key={f.key} name={f.file.name} mimeType={f.file.type} sizeBytes={f.file.size} previewUrl={f.previewUrl} isNew
                  onOpen={() => openNewFile(f)} onRemove={() => dropNewFile(f)}
                />
              ))}
            </ul>
          )}
        </Field>

        <div className="review-publish">
          <Switch label={tr.publishLabel} checked={isPublished} onChange={changed(setIsPublished)} />
          <p className="field__help">{tr.publishHint}</p>
        </div>

        <div className="review-form__actions">
          {upload && (
            <div className="review-upload" role="status" aria-live="polite">
              <div className="review-upload__head">
                <span>{tr.uploading(fmtPercent(percent))}</span>
                <bdi className="review-upload__bytes">{tr.uploadedOf(size(upload.loaded), size(upload.total))}</bdi>
              </div>
              <div className="progress" role="progressbar" aria-label={tr.uploading(fmtPercent(percent))}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                <span style={{ width: `${percent}%` }} />
              </div>
            </div>
          )}
          <Button type="submit" variant="primary" size="lg" block icon={editing ? 'check' : 'plus'} loading={saving}>
            {upload ? tr.uploading(fmtPercent(percent)) : editing ? tr.save : tr.create}
          </Button>
          {sending
            ? <Button variant="ghost" block icon="x" onClick={() => uploading.current?.abort()}>{tr.cancelUpload}</Button>
            : <Button variant="ghost" block onClick={cancel} disabled={saving}>{t.common.cancel}</Button>}
        </div>
      </form>
    </div>
  );
}

/** OWNER: the previous works (the same pages, the works' section). */
export const PreviousWorks = () => <ClientReviews section="works" />;
export const PreviousWorkForm = () => <ClientReviewForm section="works" />;
