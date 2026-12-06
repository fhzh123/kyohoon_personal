// asset('/home.js') -> '/home.js?v=3f2a9c1b7e04'
// Every script and stylesheet link carries a short hash of the file's content, so a browser can
// keep the file for a week (vercel.json) and still gets the new one the moment it changes.
// Nobody has to bump a version number by hand.
import {readFileSync, statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const cache = new Map(); // path -> {modified, url}

/** Short content hash used in ?v= (also by the research journal's own files). */
export const contentVersion = data => createHash('sha256').update(data).digest('hex').slice(0, 12);

// A deployment's files never change, so Vercel hashes each one once; the local server checks the
// modified time so an edit shows up on the next reload.
const DEPLOYED = Boolean(process.env.VERCEL);

export function asset(urlPath) {
  if (urlPath.includes('..')) return urlPath;
  const known = cache.get(urlPath);
  if (DEPLOYED && known) return known.url;
  const file = PUBLIC_DIR + urlPath;
  let modified;
  try {
    modified = statSync(file).mtimeMs;
  } catch {
    cache.set(urlPath, {modified: null, url: urlPath});
    return urlPath; // A missing file keeps its plain address; the build checks required files.
  }
  if (known?.modified === modified) return known.url;
  const url = `${urlPath}?v=${contentVersion(readFileSync(file))}`;
  cache.set(urlPath, {modified, url});
  return url;
}

// Rewrites every local script and stylesheet link in a page to its current hashed address.
// Pages can therefore link plain paths ("/home.js"), and old hand-written ?v= values are ignored.
const LOCAL_ASSET = /\b(href|src)="(\/[^"?#]+\.(?:css|js))(?:\?v=[^"]*)?"/g;
export const versionAssetLinks = html =>
  html.replace(LOCAL_ASSET, (all, attribute, urlPath) => {
    const url = asset(urlPath);
    return url === urlPath ? all : `${attribute}="${url}"`;
  });
