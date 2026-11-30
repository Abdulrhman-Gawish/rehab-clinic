// How a review is presented (the legacy website's review types): a written
// quote, one picture, several pictures, or a video of the client. The
// frontend translates the codes like every enum.
export enum ClientReviewType {
  TEXT = 'TEXT',
  IMAGE = 'IMAGE',
  GALLERY = 'GALLERY',
  VIDEO = 'VIDEO',
}
