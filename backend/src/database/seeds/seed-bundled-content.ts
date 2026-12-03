import type { DataSource, EntityManager } from 'typeorm';
import {
  AuditAction,
  AuditEntityType,
} from '../../modules/audit/audit.constants.js';
import { ClientReviewSection } from '../../modules/client-reviews/client-reviews.enums.js';
import {
  checkBundledFiles,
  loadBundledContent,
  seedDataPath,
  type BundledBlogPost,
  type BundledContent,
  type BundledEntry,
  type BundledFile,
} from './bundled-content.js';
import {
  BundledContentKind,
  BundledContentOutcome,
} from './bundled-content.entity.js';

type Item =
  | { kind: BundledContentKind.BLOG_POST; post: BundledBlogPost }
  | {
      kind: BundledContentKind.PREVIOUS_WORK | BundledContentKind.CLIENT_REVIEW;
      entry: BundledEntry;
    };

export interface BundledSeedResult {
  inserted: number;
  adopted: number;
  appliedEarlier: number;
}

const SECTIONS = {
  [BundledContentKind.PREVIOUS_WORK]: ClientReviewSection.PREVIOUS_WORK,
  [BundledContentKind.CLIENT_REVIEW]: ClientReviewSection.CLIENT_REVIEW,
};

/**
 * Adds the bundled website content (seed-data/) to the database, each item
 * once in the database's life: bundled_content remembers every item applied,
 * so an item the OWNER edited or deleted is never changed or added back, and
 * no other row is ever touched. An item already there (its id, or its title
 * in its section, deleted ones too) is only recorded, as adopted.
 *
 * A new item keeps its bundled ids, dates and publishing status, belongs to
 * the first active OWNER, and is audited as a system action. Its files stay
 * in the bundle: FileStorage reads them from there. One transaction, behind
 * an advisory lock; files are checked first (sizes on every run, contents
 * before they are used). Throws, writing nothing, when something is wrong.
 */
export async function seedBundledContent(
  dataSource: DataSource,
  root = seedDataPath(),
): Promise<BundledSeedResult> {
  const bundle = await loadBundledContent(root);
  const problems = await checkBundledFiles(bundle);
  if (problems.length > 0) {
    throw new Error(`the bundle is incomplete:\n- ${problems.join('\n- ')}`);
  }
  const items: Item[] = [
    ...bundle.blogPosts.map((post) => ({
      kind: BundledContentKind.BLOG_POST as const,
      post,
    })),
    ...bundle.previousWorks.map((entry) => ({
      kind: BundledContentKind.PREVIOUS_WORK as const,
      entry,
    })),
    ...bundle.clientReviews.map((entry) => ({
      kind: BundledContentKind.CLIENT_REVIEW as const,
      entry,
    })),
  ];

  const result = await dataSource.transaction(async (manager) => {
    await manager.query(
      `SELECT pg_advisory_xact_lock(hashtext('bundled_content'))`,
    );
    const rows: { id: string }[] = await manager.query(
      'SELECT id FROM bundled_content',
    );
    const applied = new Set(rows.map((row) => row.id));
    const pending = items.filter((item) => !applied.has(idOf(item)));
    const counts: BundledSeedResult = {
      inserted: 0,
      adopted: 0,
      appliedEarlier: items.length - pending.length,
    };
    let ownerId: string | undefined;
    for (const item of pending) {
      const existing = await findExisting(manager, item);
      if (existing) {
        await record(manager, item, BundledContentOutcome.ADOPTED, existing);
        counts.adopted++;
        continue;
      }
      ownerId ??= await firstActiveOwner(manager);
      if ('post' in item) {
        await insertBlogPost(manager, bundle, item.post, ownerId);
      } else {
        await insertEntry(manager, bundle, item.kind, item.entry, ownerId);
      }
      await record(manager, item, BundledContentOutcome.INSERTED, idOf(item));
      counts.inserted++;
    }
    return counts;
  });
  console.log(
    `Bundled website content: ${result.inserted} added, ${result.adopted} already present, ` +
      `${result.appliedEarlier} applied earlier (${items.length} in the bundle).`,
  );
  return result;
}

const idOf = (item: Item) => ('post' in item ? item.post.id : item.entry.id);

// The row that already holds the item: its id, else the same title in its
// section (active rows first, then deleted ones, so a deletion is kept).
async function findExisting(
  manager: EntityManager,
  item: Item,
): Promise<string | null> {
  const [table, title, params] =
    'post' in item
      ? ['blog_posts', 'title = $1', [item.post.title]]
      : [
          'client_reviews',
          'client_name = $1 AND section = $2',
          [item.entry.clientName, SECTIONS[item.kind]],
        ];
  const byId: { id: string }[] = await manager.query(
    `SELECT id FROM ${table} WHERE id = $1`,
    [idOf(item)],
  );
  if (byId[0]) return byId[0].id;
  const byTitle: { id: string }[] = await manager.query(
    `SELECT id FROM ${table} WHERE ${title}
      ORDER BY deleted_at IS NOT NULL, created_at LIMIT 1`,
    params,
  );
  return byTitle[0]?.id ?? null;
}

async function firstActiveOwner(manager: EntityManager): Promise<string> {
  const rows: { id: string }[] = await manager.query(
    `SELECT id FROM users WHERE role = 'OWNER' AND is_active
      ORDER BY created_at LIMIT 1`,
  );
  if (!rows[0]) {
    throw new Error('no active OWNER yet to own the bundled content');
  }
  return rows[0].id;
}

// Contents are checked right before a row starts pointing at them.
async function checkContents(
  bundle: BundledContent,
  files: BundledFile[],
): Promise<void> {
  const problems = await checkBundledFiles(bundle, { files, hashes: true });
  if (problems.length > 0) throw new Error(problems.join('; '));
}

async function insertBlogPost(
  manager: EntityManager,
  bundle: BundledContent,
  post: BundledBlogPost,
  ownerId: string,
): Promise<void> {
  await checkContents(bundle, [post.cover]);
  await manager.query(
    `INSERT INTO blog_posts (id, title, description, keywords, category, content, cover_image_key,
       cover_image_mime_type, author_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      post.id,
      post.title,
      post.description,
      post.keywords,
      post.category,
      post.content,
      post.cover.fileKey,
      post.cover.mimeType,
      ownerId,
      post.createdAt,
      post.updatedAt,
    ],
  );
  await audit(
    manager,
    AuditAction.BLOG_POST_CREATED,
    AuditEntityType.BLOG_POST,
    post.id,
    {
      title: post.title,
      category: post.category,
      coverImageKey: post.cover.fileKey,
    },
  );
}

async function insertEntry(
  manager: EntityManager,
  bundle: BundledContent,
  kind: BundledContentKind.PREVIOUS_WORK | BundledContentKind.CLIENT_REVIEW,
  entry: BundledEntry,
  ownerId: string,
): Promise<void> {
  await checkContents(bundle, entry.attachments);
  const work = kind === BundledContentKind.PREVIOUS_WORK;
  await manager.query(
    `INSERT INTO client_reviews (id, section, review_type, client_name, category, content, keywords,
       is_published, created_by_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      entry.id,
      SECTIONS[kind],
      entry.reviewType,
      entry.clientName,
      entry.category ?? null,
      entry.content,
      entry.keywords,
      entry.isPublished,
      ownerId,
      entry.createdAt,
      entry.updatedAt,
    ],
  );
  for (const file of entry.attachments) {
    await manager.query(
      `INSERT INTO client_review_attachments (id, review_id, file_name, file_key, mime_type,
         size_bytes, uploaded_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        file.id,
        entry.id,
        file.fileName,
        file.fileKey,
        file.mimeType,
        file.sizeBytes,
        ownerId,
        file.createdAt,
      ],
    );
  }
  await audit(
    manager,
    work
      ? AuditAction.PREVIOUS_WORK_CREATED
      : AuditAction.CLIENT_REVIEW_CREATED,
    work ? AuditEntityType.PREVIOUS_WORK : AuditEntityType.CLIENT_REVIEW,
    entry.id,
    {
      reviewType: entry.reviewType,
      clientName: entry.clientName,
      ...(work && { category: entry.category }),
      isPublished: entry.isPublished,
      attachmentsAdded: entry.attachments.map((file) => file.fileName),
    },
  );
}

// A system action (no user), marked as coming from the bundle.
async function audit(
  manager: EntityManager,
  action: AuditAction,
  entityType: AuditEntityType,
  entityId: string,
  newValues: Record<string, unknown>,
): Promise<void> {
  await manager.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, new_values)
     VALUES (NULL, $1, $2, $3, $4)`,
    [
      action,
      entityType,
      entityId,
      JSON.stringify({ ...newValues, source: 'bundled-content' }),
    ],
  );
}

async function record(
  manager: EntityManager,
  item: Item,
  outcome: BundledContentOutcome,
  rowId: string,
): Promise<void> {
  await manager.query(
    `INSERT INTO bundled_content (id, kind, outcome, row_id) VALUES ($1, $2, $3, $4)`,
    [idOf(item), item.kind, outcome, rowId],
  );
}
