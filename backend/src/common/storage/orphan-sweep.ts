import type { DataSource } from 'typeorm';
import {
  WEBSITE_UPLOAD_PREFIXES,
  type FileStorage,
  type StoredKey,
} from './file-storage.service.js';

const MINUTE_MS = 60_000;

const BLOG_COVERS =
  'SELECT cover_image_key AS key FROM blog_posts WHERE deleted_at IS NULL';
const REVIEW_FILES = `SELECT f.file_key AS key FROM client_review_attachments f
            JOIN client_reviews r ON r.id = f.review_id AND r.deleted_at IS NULL
           WHERE f.deleted_at IS NULL`;

/**
 * Where each kind of stored file is recorded. Only these prefixes are swept;
 * anything else under STORAGE_LOCAL_PATH or WEBSITE_UPLOADS_PATH is never
 * touched. The website media has two sets of prefixes: the legacy website's
 * (blog/, client-reviews/) and the one-folder-per-section uploads (blogs/,
 * reviews/, works/).
 * - Attachments: the patient_attachments row.
 * - Receipts: the current one on the expense, and every replaced one through
 *   the EXPENSE_RECEIPT_UPLOADED audit entry written in the same transaction
 *   (old receipts are kept on purpose, so they always count as referenced).
 * - Blog covers: the current cover of each post not deleted (replacing a
 *   cover or deleting a post deletes the old files).
 * - Client review and previous work attachments: the active attachments of
 *   entries not deleted (removing an attachment or deleting an entry deletes
 *   its files).
 * So a website file whose removal failed is found here.
 */
const REFERENCES: { prefix: string; sql: string }[] = [
  {
    prefix: 'patients/',
    sql: 'SELECT file_key AS key FROM patient_attachments',
  },
  {
    prefix: 'expenses/',
    sql: `SELECT receipt_file_key AS key FROM expenses WHERE receipt_file_key IS NOT NULL
          UNION
          SELECT new_values->>'receiptFileKey' FROM audit_logs
           WHERE action = 'EXPENSE_RECEIPT_UPLOADED' AND new_values ? 'receiptFileKey'
          UNION
          SELECT old_values->>'receiptFileKey' FROM audit_logs
           WHERE action = 'EXPENSE_RECEIPT_UPLOADED' AND old_values->>'receiptFileKey' IS NOT NULL`,
  },
  { prefix: 'blog/', sql: BLOG_COVERS },
  { prefix: WEBSITE_UPLOAD_PREFIXES.blog, sql: BLOG_COVERS },
  { prefix: 'client-reviews/', sql: REVIEW_FILES },
  { prefix: WEBSITE_UPLOAD_PREFIXES.review, sql: REVIEW_FILES },
  { prefix: WEBSITE_UPLOAD_PREFIXES.work, sql: REVIEW_FILES },
];

/**
 * Files that no committed row (or receipt audit entry) points to: left by
 * a crash between writing the file and committing its row. Files younger
 * than `minAgeMinutes` are skipped, since their upload may still be running.
 */
export async function findOrphans(
  storage: FileStorage,
  dataSource: DataSource,
  now: Date,
  minAgeMinutes: number,
): Promise<StoredKey[]> {
  const cutoff = now.getTime() - minAgeMinutes * MINUTE_MS;
  const orphans: StoredKey[] = [];
  for (const { prefix, sql } of REFERENCES) {
    const rows: { key: string }[] = await dataSource.query(sql);
    const referenced = new Set(rows.map((row) => row.key));
    for (const file of await storage.list(prefix)) {
      if (file.modifiedAt.getTime() < cutoff && !referenced.has(file.key)) {
        orphans.push(file);
      }
    }
  }
  return orphans;
}
