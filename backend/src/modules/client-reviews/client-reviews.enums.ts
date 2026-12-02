// How a review is presented (the legacy website's review types): a written
// quote, one picture, several pictures, or a video of the client. The
// frontend translates the codes like every enum.
export enum ClientReviewType {
  TEXT = 'TEXT',
  IMAGE = 'IMAGE',
  GALLERY = 'GALLERY',
  VIDEO = 'VIDEO',
}

// Which website page an entry belongs to. The legacy website kept its client
// reviews and its previous works (cases the clinic shows, "سابقة أعمالنا")
// in the same shape, so both live here; a previous work also has a category.
// Each section has its own endpoints and never sees the other's entries.
export enum ClientReviewSection {
  CLIENT_REVIEW = 'CLIENT_REVIEW',
  PREVIOUS_WORK = 'PREVIOUS_WORK',
}
