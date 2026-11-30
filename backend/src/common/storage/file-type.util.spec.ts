import {
  checkFileType,
  checkUpload,
  claimsVideo,
  detectFileType,
  DOCUMENT_AND_VIDEO_TYPES,
  extensionMatches,
  IMAGE_TYPES,
  isVideo,
} from './file-type.util.js';

const bytes = (...values: number[]) => Buffer.from(values);
const text = (value: string) => Buffer.from(value, 'ascii');
// An ISO media file's first box: size, "ftyp", the major brand.
const ftyp = (brand: string) =>
  Buffer.concat([
    bytes(0, 0, 0, 0x20),
    text('ftyp'),
    text(brand),
    bytes(0, 0, 2, 0),
  ]);
// EBML header with the DocType element (0x4282).
const ebml = (docType: string) =>
  Buffer.concat([
    bytes(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82),
    bytes(0x80 | docType.length),
    text(docType),
  ]);

describe('detectFileType', () => {
  it.each([
    ['jpg', bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0)],
    ['png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)],
    [
      'webp',
      Buffer.concat([text('RIFF'), bytes(1, 2, 3, 4), text('WEBPVP8 ')]),
    ],
    ['pdf', text('%PDF-1.7\n')],
  ])('recognizes %s', (extension, buffer) => {
    expect(detectFileType(buffer)?.extension).toBe(extension);
  });

  it.each([
    ['plain text', text('hello world')],
    ['Windows executable', text('MZ\x90\x00')],
    [
      'RIFF that is not WEBP',
      Buffer.concat([text('RIFF'), bytes(0, 0, 0, 0), text('WAVE')]),
    ],
    ['empty', Buffer.alloc(0)],
    ['truncated png', bytes(0x89, 0x50, 0x4e)],
    ['HEIC picture', ftyp('heic')],
    ['AVIF picture', ftyp('avif')],
    ['M4A audio', ftyp('M4A ')],
    ['ftyp without a brand', Buffer.concat([bytes(0, 0, 0, 8), text('ftyp')])],
    ['Matroska (not WebM)', ebml('matroska')],
  ])('rejects %s', (_label, buffer) => {
    expect(detectFileType(buffer)).toBeNull();
  });

  it('checks the declared extension against the content', () => {
    const pdf = detectFileType(text('%PDF-1.4'))!;
    expect(extensionMatches('receipt.pdf', pdf)).toBe(true);
    expect(extensionMatches('receipt.PDF', pdf)).toBe(true);
    expect(extensionMatches('receipt.png', pdf)).toBe(false);
    const jpg = detectFileType(bytes(0xff, 0xd8, 0xff))!;
    expect(extensionMatches('photo.jpeg', jpg)).toBe(true);
    expect(extensionMatches('photo', jpg)).toBe(true);
    const mp4 = detectFileType(ftyp('isom'))!;
    expect(extensionMatches('clip.MP4', mp4)).toBe(true);
    expect(extensionMatches('clip.m4v', mp4)).toBe(true);
    expect(extensionMatches('clip.mov', mp4)).toBe(false);
    expect(
      extensionMatches('IMG_0001.MOV', detectFileType(ftyp('qt  '))!),
    ).toBe(true);
  });

  it('tells videos apart', () => {
    expect(isVideo(detectFileType(ebml('webm'))!)).toBe(true);
    expect(isVideo(detectFileType(text('%PDF-1.4'))!)).toBe(false);
    expect(claimsVideo('clip.mov')).toBe(true);
    expect(claimsVideo('clip', 'video/x-matroska')).toBe(true);
    expect(claimsVideo('photo.png', 'image/png')).toBe(false);
    expect(claimsVideo('noextension')).toBe(false);
  });
});

describe('checkFileType', () => {
  it('accepts videos only where asked', () => {
    expect(
      checkFileType(ftyp('isom'), 'a.mp4', DOCUMENT_AND_VIDEO_TYPES).mimeType,
    ).toBe('video/mp4');
    expect(() => checkFileType(ftyp('isom'), 'a.mp4')).toThrow(
      'Only JPG, PNG, WEBP or PDF files are accepted',
    );
    expect(() =>
      checkFileType(ftyp('qt  '), 'a.mp4', DOCUMENT_AND_VIDEO_TYPES),
    ).toThrow('Only JPG, PNG, WEBP, PDF, MP4, MOV or WEBM files are accepted');
  });
});

describe('checkUpload', () => {
  const upload = (originalname: string, buffer: Buffer) => ({
    originalname,
    size: buffer.length,
    buffer,
  });
  const pdf = upload('labs.pdf', text('%PDF-1.4'));
  const png = upload(
    'cover.png',
    bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  );

  it('accepts every supported type by default', () => {
    expect(checkUpload(pdf).type.extension).toBe('pdf');
  });

  it('limits the types when asked (images only)', () => {
    expect(checkUpload(png, IMAGE_TYPES).type.mimeType).toBe('image/png');
    expect(() => checkUpload(pdf, IMAGE_TYPES)).toThrow(
      'Only JPG, PNG or WEBP files are accepted',
    );
  });
});
