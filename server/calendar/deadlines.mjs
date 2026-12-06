// AI conference deadlines shown in the Calendar as read-only Paper events.
// They are built from server/deadlines/deadlines.json on every request, the same file the
// Paper deadline page reads. The weekly workflow rewrites that file and the deploy ships it,
// so the Calendar always shows the same dates as the deadline page and nothing is copied.
import {CONFERENCES, KINDS} from '../deadlines/catalog.mjs';

const ZONE = 'Asia/Seoul';
export const KIND_NAMES = {
  abstract: 'Abstract',
  submission: 'Submission',
  supplementary: 'Supplementary',
  reviews: 'Reviews',
  rebuttal: 'Rebuttal',
  commitment: 'Commitment',
  notification: 'Notification',
  camera_ready: 'Camera-ready',
  other: 'Other',
};
export const DEFAULT_DEADLINE_SETTINGS = {enabled: true, hiddenConferences: [], hiddenKinds: []};

/** Settings keep what is turned off, so a conference added to the catalog later shows up on its own.
    Ids the catalog no longer has are dropped instead of failing the whole settings row. */
export function cleanDeadlineSettings(value, fail) {
  if (value == null) return structuredClone(DEFAULT_DEADLINE_SETTINGS);
  if (typeof value !== 'object' || typeof value.enabled !== 'boolean') throw fail();
  const ids = (list, known) => {
    if (list == null) return [];
    if (!Array.isArray(list) || list.length > 100 || list.some(x => typeof x !== 'string'))
      throw fail();
    return [...new Set(list)].filter(x => known.includes(x));
  };
  return {
    enabled: value.enabled,
    hiddenConferences: ids(
      value.hiddenConferences,
      CONFERENCES.map(c => c.id),
    ),
    hiddenKinds: ids(value.hiddenKinds, KINDS),
  };
}

const kstDate = instant => new Date(instant).toLocaleDateString('sv-SE', {timeZone: ZONE});
const kstTime = instant =>
  new Date(instant).toLocaleTimeString('en-GB', {
    timeZone: ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
const nextDate = date => {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
// "Rebuttal period start" and "Rebuttal period end" would read the same in a short title.
const phase = label =>
  /\b(begins?|starts?|opens?)\b/i.test(label)
    ? ' 시작'
    : /\b(ends?|closes?)\b/i.test(label)
      ? ' 종료'
      : '';
const zoneLabel = zone =>
  /^aoe$/i.test(zone) || /^utc\s*-\s*12(:?00)?$/i.test(zone) ? 'AoE (UTC-12)' : zone;

/** The deadlines between `from` and `to` (milliseconds) as Calendar events in Korea time. */
export function deadlineEvents(data, {from, to, settings = DEFAULT_DEADLINE_SETTINGS} = {}) {
  if (!data?.conferences || !settings.enabled) return [];
  const out = [];
  for (const conf of data.conferences) {
    if (settings.hiddenConferences.includes(conf.id)) continue;
    for (const edition of conf.editions || []) {
      const seen = new Map();
      for (const d of edition.deadlines || []) {
        if (!d.at || settings.hiddenKinds.includes(d.kind)) continue;
        const at = Date.parse(d.at);
        if (!(at >= from && at < to)) continue;
        const date = kstDate(at),
          time = kstTime(at);
        const base = `deadline:${conf.id}-${edition.year}-${d.kind}-${date}`;
        const n = (seen.get(base) || 0) + 1;
        seen.set(base, n);
        const kind = KIND_NAMES[d.kind] || d.kind;
        out.push({
          id: n > 1 ? `${base}-${n}` : base,
          cal: 'paper',
          origin: 'deadline',
          editable: false,
          allDay: true,
          // Short enough for a month cell; the year, the label and the time sit in `deadline`.
          // A date with no announced time is 23:59 in the conference's zone (AoE unless it says
          // otherwise); server/deadlines/time.mjs already turned it into that moment in `at`.
          title: `${conf.name} ${kind}${phase(d.label)}`,
          start: date,
          end: nextDate(date),
          deadline: {
            conference: conf.id,
            name: conf.name,
            year: edition.year,
            kind: d.kind,
            kindName: kind + phase(d.label),
            label: d.label,
            at: d.at,
            kst: time,
            original: `${d.dateOnly ? d.date.slice(0, 10) + ' 23:59' : d.date.slice(0, 16)} ${zoneLabel(d.timezone)}`,
            ...(/^https?:\/\//i.test(edition.link || '') ? {link: edition.link} : {}),
            ...(edition.place ? {place: edition.place} : {}),
            ...(d.note ? {note: d.note} : {}),
            ...(d.disagreement ? {disagreement: true} : {}),
          },
        });
      }
    }
  }
  return out;
}

export const deadlineCatalog = data => ({
  conferences: (data?.conferences || CONFERENCES).map(c => ({
    id: c.id,
    name: c.name,
    categories: c.categories,
  })),
  categories: data?.categories || [],
  kinds: KINDS.map(id => ({id, name: KIND_NAMES[id]})),
  generatedAt: data?.generatedAt || null,
});
