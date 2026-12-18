// `npm run build`: what Vercel runs before every deployment.
//
// 1. Builds the Resume (resume/ -> public/resume/).
// 2. Type-checks the access policy.
// 3. Bundles the research journal into one script and one stylesheet, then
//    regenerates its neutral colour layer.
// 4. Checks syntax, required assets, demo files and the travel region list, so a
//    broken deployment fails here instead of in production.
import {execFileSync} from 'node:child_process';
import {readFile, readdir, access, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const node = (...args) => execFileSync(process.execPath, args, {cwd: root, stdio: 'inherit'});
const exists = files => Promise.all(files.map(file => access(path.join(root, file))));
const listModules = async dir =>
  (await readdir(path.join(root, dir), {recursive: true}))
    .filter(name => name.endsWith('.mjs'))
    .map(name => path.posix.join(dir, name.split(path.sep).join('/')));

// 1-2. Resume and types
node('scripts/build-resume.mjs');
node('node_modules/typescript/lib/tsc.js', '--noEmit');

// 3. Research journal bundle
const journal = 'work/app';
const journalScripts = [
  'papers.js',
  'taxonomy.js',
  'notebook.js',
  'periods.js',
  'date-picker.js',
  'hierarchy.js',
  'timeline.js',
  'calendar.js',
  'resources.js',
  'annual-plan.js',
  'workspace-sync.js',
  'app.js',
];
const journalStyles = [
  'styles.css',
  'details.css',
  'planning.css',
  'hierarchy.css',
  'taxonomy.css',
  'integration.css',
  'features.css',
  'date-picker.css',
  'resources.css',
  'annual-plan.css',
  'page-actions.css',
];
const read = file => readFile(path.join(root, journal, file), 'utf8');
const scripts = await Promise.all(journalScripts.map(read));
const styles = await Promise.all(journalStyles.map(read));
await writeFile(
  path.join(root, journal, 'workspace.bundle.js'),
  'window.startResearchAtlas = function () {\n' +
    scripts.join('\n;\n') +
    '\n};\n' +
    (await read('bootstrap.js')),
);
await writeFile(path.join(root, journal, 'workspace.bundle.css'), styles.join('\n'));
node('scripts/build-research-tone.mjs');
// The neutral tone, the polish and the lab styles load last and in this order, so they ship as one
// file: /work/app/* answers through an authenticated function, and each file is a request.
await writeFile(
  path.join(root, journal, 'workspace.late.css'),
  (await Promise.all(['research-tone.css', 'refine.css', 'lab.css'].map(read))).join('\n'),
);
console.log('Research journal bundled.');

// 4. Checks
const serverModules = [
  ...(await listModules('server')),
  ...(await listModules('views')),
  'api/index.mjs',
];
const browserScripts = [
  'public/theme.js',
  'public/kh-util.js',
  'public/kh-datepicker.js',
  'public/auth.js',
  'public/loading.js',
  'public/session-activity.js',
  'public/background.js',
  'public/appearance-settings.js',
  'public/settings.js',
  'public/storage-usage.js',
  'public/paper.js',
  'public/paper-library.js',
  'public/paper-deadlines.js',
  'public/today/today.js',
  'public/calendar/calendar.js',
  'public/calendar/calendar-settings.js',
  'public/calendar/google-settings.js',
  'public/travel/travel.js',
  'public/travel-settings.js',
  'public/gallery/gallery.js',
  'public/team-resources.js',
  'public/work-shell.js',
  'work/expenses/app.js',
  'work/expenses/core.js',
  `${journal}/workspace.bundle.js`,
];
for (const file of [...serverModules, ...browserScripts]) node('--check', file);

const handler = await readFile(path.join(root, 'api/index.mjs'), 'utf8');
if (!handler.includes('localPreview: false'))
  throw new Error('Production preview guard missing in api/index.mjs');

const mascots = [
  'selectstar-idle',
  'selectstar-hover',
  'personal-idle',
  'personal-build',
  'resume-hover',
  'journal',
  'demo',
  'ontology',
  'parsing',
  'expenses',
  'galaxy',
  'travel-globe',
  'personal-coming-one',
  'personal-coming-two',
];
await exists([
  'public/resume/index.html',
  'public/auth.css',
  'public/site.css',
  'public/paper.css',
  'public/settings.css',
  'public/background.css',
  'public/personal.css',
  'public/team-resources.css',
  'public/work-shell.css',
  'public/kh-datepicker.css',
  'public/travel/travel.css',
  'public/gallery/gallery.css',
  'public/travel/world-regions.topo.bin',
  'public/travel/d3.min.js',
  'public/travel/topojson-client.min.js',
  'public/icons/ui-log-in.svg',
  'public/icons/ui-settings.svg',
  'public/icons/venues/acl.svg',
  'public/mascot/resume.png',
  'public/mascot/login-mascots.png',
  'public/mascot/login-required.png',
  'public/mascot/work.png',
  'public/mascot/selectstar-logo.png',
  'public/mascot/paper.png',
  'public/mascot/paper-hover.png',
  'public/mascot/personal-t1.png',
  'public/mascot/team-resources.png',
  ...mascots.map(name => `public/mascot/${name}.webp`),
  'views/gallery.html',
  'views/team-resources.html',
  `${journal}/refine.css`,
  'work/demos/ontology/index.html',
  'work/demos/document-parsing/index.html',
  'work/demos/ax-k2/index.html',
  'work/demos/ontology/outputs/evaluation_results.html',
  'work/demos/ontology/outputs/hits5_case_analysis.html',
]);

// Every demo image and data file, byte for byte, through the real demo route.
await import('./check-demo-resources.mjs');

const regions = JSON.parse(await readFile(path.join(root, 'public/travel/regions.json'), 'utf8'));
if (
  regions.length < 4500 ||
  regions.some(r => !/^[A-Z]{3}-[0-9]+$/.test(r.id)) ||
  new Set(regions.map(r => r.id)).size !== regions.length
) {
  throw new Error('Travel region registry is incomplete');
}

// The static Work pages must carry the same sidebar and top bar as the server-rendered ones.
node('scripts/sync-work-shell.mjs', '--check');

console.log('Build passed.');
