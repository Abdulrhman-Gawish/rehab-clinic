# Website media uploaded in the app

When the OWNER adds or edits website content in the staff app, its pictures and videos are saved here, in the
project folder, one folder per section:

| Folder | What | Added by |
|---|---|---|
| `blogs/` | Blog post covers (JPG, PNG, WEBP) | a new blog post, or a replaced cover |
| `reviews/` | Client review files: pictures, PDFs, videos (MP4, MOV, WEBM) | a new client review, or files added to one |
| `works/` | Previous work files: pictures, PDFs, videos | a new previous work, or files added to one |

The Docker backend writes here (`docker-compose.yml` mounts this folder at `/app/uploads`, `WEBSITE_UPLOADS_PATH`).
A file's name is a random id; the database row of its post, review or work records it as `blogs/<id>.jpg`,
`reviews/<id>.mp4`, and so on: that key is the file's path in this folder. The website and the staff app reach the
files only through the API, never directly from here.

- **Not in git.** Everything here except this README is git-ignored (`backend/.gitignore`): the content belongs to
  the clinic's database, not to the code.
- **Never rename, move or delete a file by hand.** Its row points to it by its path, so the picture or video would
  disappear from the website.
- **Deleting in the app deletes the files.** Replacing a blog cover deletes the old cover from here; taking a file
  off a review or previous work deletes that file; deleting a blog post, review or previous work deletes all its
  files. Only files still in use stay.
- **Back it up** with the database (docs/DOCKER.md, section 7): the rows without these files, or these files without
  the rows, are incomplete. `docker compose down -v` does not delete this folder.

## What is not here

- **The legacy website's content** (56 blog posts, 8 previous works, 13 client reviews) ships with the project in
  `backend/seed-data/media/` (`blog/` and `client-reviews/`), with its records: `backend/seed-data/README.md`.
- **Private files** (patient attachments, expense receipts) stay in the Docker volume `rehab-clinic_storage`, never in
  the project folder.
- **Without Docker** (`npm run start:dev`), uploads go under `STORAGE_LOCAL_PATH` (`backend/storage/`) unless
  `WEBSITE_UPLOADS_PATH` is set, so development never writes into the live app's folder.
