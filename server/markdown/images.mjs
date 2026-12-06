// Images pasted or dropped into the Markdown editor.
//
// Where they live: the private Supabase Storage bucket "markdown-images", one
// folder per document (<document id>/<yyyymmdd>-<random>.<ext>). Locally,
// without Supabase, the same layout sits under private/markdown/images/.
// The document only stores a site link (/api/markdown/images/<document id>/<file>),
// so the image is shown only after the same Owner check as the document itself.
import {randomUUID} from 'node:crypto';

export const IMAGE_BUCKET = 'markdown-images';
export const IMAGE_PREFIX = '/api/markdown/images/';
export const MAX_IMAGE_BYTES = 10_000_000;
// The PDF inlines images; this keeps one export within the function's memory.
export const MAX_PDF_IMAGE_BYTES = 40_000_000;
export const IMAGE_TYPES = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
});
const TYPE_OF = Object.fromEntries(Object.entries(IMAGE_TYPES).map(([type, ext]) => [ext, type]));
const UUID = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}';
const FILE = new RegExp(`^(\\d{8})-(${UUID})\\.(png|jpg|gif|webp)$`);
const PATH = new RegExp(`^(${UUID})/(\\d{8}-${UUID}\\.(?:png|jpg|gif|webp))$`);
// Links the editor inserted, as they appear in Markdown or rendered HTML.
const LINKS = new RegExp(
  `${IMAGE_PREFIX.replace(/\//g, '\\/')}${UUID}/\\d{8}-${UUID}\\.(?:png|jpg|gif|webp)`,
  'g',
);

/** Seoul date, so a file name matches the day the owner pasted it. */
function stamp(now) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(now)
    .replaceAll('-', '');
}

export function newImagePath(documentId, type, now = new Date()) {
  const ext = IMAGE_TYPES[type];
  if (!ext) throw new Error('Unsupported image type');
  return `${documentId}/${stamp(now)}-${randomUUID()}.${ext}`;
}

/** "<document id>/<file>" when the value is a path this feature made, else null. */
export function parseImagePath(value) {
  const match = typeof value === 'string' ? value.match(PATH) : null;
  if (!match || !FILE.test(match[2])) return null;
  return {documentId: match[1], file: match[2], path: value, type: TYPE_OF[value.split('.').pop()]};
}

export const imageLink = path => IMAGE_PREFIX + path;

/** Every distinct image link of this feature in a document, as storage paths. */
export function imagePathsIn(content) {
  return [...new Set(String(content || '').match(LINKS) || [])].map(link =>
    link.slice(IMAGE_PREFIX.length),
  );
}

/** The real format from the first bytes, so a renamed file is never served as an image. */
export function sniffImage(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'image/webp';
  return null;
}
