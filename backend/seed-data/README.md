# Bundled website content

The website content that ships with the project: the legacy website's (rehabeg.clinic) **56 blog posts, 8 previous
works and 13 client reviews**, exactly as they were in the clinic's database on 2026-12-03 (imported there on
2026-12-02), with their **98 media files** (~904 MB). A fresh installation gets them on its first start; an existing
one keeps what it has.

## Layout

| Path | What |
|---|---|
| `blog-posts.json` | The blog posts: id, title, description, category, keywords, dates, cover, sanitized HTML content |
| `previous-works.json` | The previous works: id, type, title (`clientName`), category, keywords, text, `isPublished`, dates, attachments |
| `client-reviews.json` | The client reviews: the same fields, without a category |
| `media/blog/` | The blog covers |
| `media/client-reviews/` | The files of previous works and client reviews (videos and their poster pictures) |

Every id is the item's id in the clinic's database, kept everywhere, so website links stay the same. Times are UTC to
the microsecond. A file's `fileKey` is both its storage key in the database and its path under `media/`; each file
also has its `sizeBytes` and `sha256`.

The media is stored with **Git LFS** (`.gitattributes`): two videos are larger than GitHub's 100 MB limit. Clone with
Git LFS installed (`git lfs install`, once per machine). A clone made without it has small text pointers instead of
the files: `git lfs pull` fetches them. The Docker build checks every file and stops if one is missing or a pointer.

## How it is used

**Seeding.** On every container start, after the migrations and the first-OWNER seed
(`backend/docker-entrypoint.sh`, or `npm run seed`), `src/database/seeds/seed-bundled-content.ts` adds the items this
database never had, in one transaction:

- Each item is applied **once in a database's life**. The table `bundled_content` records every item applied
  (`INSERTED`, or `ADOPTED` when it was already there), and an item recorded there is never touched again.
- A new item keeps its bundled ids, dates, categories and publishing status, belongs to the first active OWNER, and is
  audited as a system action (`source: bundled-content`).
- An item already in the database, by its id or by its title in its section (deleted ones included, e.g. from the
  legacy import), is only recorded as `ADOPTED`: its row is left exactly as it is.
- Nothing else is ever read or written: no update, no delete, no other table.
- File sizes are checked on every start, and each file's SHA-256 before a new row points to it. If anything is wrong,
  nothing is written, the problem is logged ("Bundled website content NOT seeded: ..."), the API starts anyway, and
  the seed tries again on the next start.

**Files.** The media is never copied into the uploads volume: the API reads it in place, read-only, from the image
(`/app/seed-data/media`, `SEED_DATA_PATH`). `FileStorage` looks for a key in the uploads (`STORAGE_LOCAL_PATH`, the
`storage` volume) first, then, for the bundle's keys only (`blog/`, `client-reviews/`), here. Everything goes through the
same endpoints and permission checks as uploaded files: the website gets blog covers and the pictures and video of
published entries; PDFs and unpublished entries stay with the OWNER; nothing is served statically.

## Bundled content and content changed in the app

The bundle is the starting point; the database is what the website shows. After the seed:

- **Edits** in the staff app (text, keywords, publishing) change the database rows only. A replaced cover or a new
  file is uploaded to the project folder `backend/uploads/` (`blogs/`, `reviews/`, `works/`: its README). A bundled
  file that is replaced or taken off just stops being used: the bundle never changes at run time.
- **Deletions** stay: the row keeps its `deleted_at`, and `bundled_content` keeps the item from being added again
  (even if its row were removed by hand). Deleting an item deletes its files from the uploads (`backend/uploads/`,
  the `storage` volume), never from the bundle: the bundled media is read-only.
- **New content** written in the app is ordinary runtime content (rows + `backend/uploads/`), never mixed with the
  bundle.

So restarts, rebuilds and new deployments never undo what the OWNER did. Back up the database, the `storage` volume
and `backend/uploads/` (docs/DOCKER.md): the bundle restores the original content, the backups restore everything
changed since.

## Changing the bundle

- **Add** an item: add its record (a new id) and its files (new keys); every database gets it on its next start.
- **Changing** an existing record here does not change databases that already have it (by design: theirs may have
  been edited). Change it in the staff app instead.
- **Never change or remove a media file in place:** database rows point to it by its key. Add a file with a new key.
- Check after any change: `npm run seed-data:check -- --hashes` (in `backend/`).
