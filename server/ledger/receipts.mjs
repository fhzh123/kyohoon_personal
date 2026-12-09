// Receipts attached to ledger transactions (사진이나 PDF).
//
// Where they live: the private Supabase Storage bucket "ledger-receipts", one folder per month
// (<yyyymm>/<yyyymmdd>-<random>.<ext>). Locally, without Supabase, the same layout sits under
// private/ledger/receipts/. A transaction stores only {path, name}; the file is shown through
// /api/ledger/receipts/<path>, after the same owner check as the rest of the ledger.
import {randomUUID} from 'node:crypto';
import {sniffImage} from '../markdown/images.mjs';

export const RECEIPT_BUCKET = 'ledger-receipts';
export const RECEIPT_PREFIX = '/api/ledger/receipts/';
export const MAX_RECEIPT_BYTES = 10_000_000;
export const MAX_RECEIPTS = 5;
export const RECEIPT_TYPES = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
});
const TYPE_OF = Object.fromEntries(Object.entries(RECEIPT_TYPES).map(([type, ext]) => [ext, type]));
const UUID = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}';
const PATH = new RegExp(`^(\\d{6})/(\\d{8})-${UUID}\\.(png|jpg|gif|webp|pdf)$`);

/** Seoul date as yyyymmdd, so a file name matches the day it was attached. */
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

export function newReceiptPath(type, now = new Date()) {
  const ext = RECEIPT_TYPES[type];
  if (!ext) throw new Error('Unsupported receipt type');
  const day = stamp(now);
  return `${day.slice(0, 6)}/${day}-${randomUUID()}.${ext}`;
}

/** {path, type} when the value is a path this feature made, else null. */
export function parseReceiptPath(value) {
  const match = typeof value === 'string' ? value.match(PATH) : null;
  if (!match || match[2].slice(0, 6) !== match[1]) return null;
  return {path: value, type: TYPE_OF[match[3]]};
}

export const receiptLink = path => RECEIPT_PREFIX + path;

/** The real format from the first bytes, so a renamed file is never served as something else. */
export function sniffReceipt(bytes) {
  if (bytes && bytes.length >= 5 && bytes.subarray(0, 5).toString('latin1') === '%PDF-')
    return 'application/pdf';
  return sniffImage(bytes);
}

/** Every receipt path any transaction points at. */
export const receiptPathsIn = transactions =>
  new Set((transactions || []).flatMap(t => (t.attachments || []).map(a => a.path)));
