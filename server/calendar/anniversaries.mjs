// Dates that come back every year and never change, shown in Personal as read-only all-day events.
// They live here on the server, behind the owner-only events API, and not in the public page script,
// so the dates are not visible to anyone reading the site's source.
// They all go in the Personal category `t2` (기념일, pink by default; see PERSONAL_TAGS in routes.mjs).
export const ANNIVERSARY_TAG = 't2';
export const ANNIVERSARIES = [
  {id: 'wedding-anniversary', month: 5, day: 30, title: '결혼기념일'},
  {id: 'wife-birthday', month: 11, day: 8, title: '아내 생일'},
  {id: 'my-birthday', month: 11, day: 11, title: '내 생일'},
];

const pad = n => String(n).padStart(2, '0');
const DAY = 864e5;

/** Every anniversary whose day overlaps `from`..`to` (milliseconds), once per year. */
export function anniversaryEvents({from, to}) {
  const out = [];
  // Korea is UTC+9, so a Korean day can start up to a day before `from` in UTC terms; one spare year each side is plenty.
  for (
    let year = new Date(from - DAY).getUTCFullYear();
    year <= new Date(to + DAY).getUTCFullYear();
    year++
  ) {
    for (const a of ANNIVERSARIES) {
      const start = Date.UTC(year, a.month - 1, a.day) - 9 * 36e5; // midnight in Korea
      if (!(start < to && start + DAY > from)) continue;
      const next = new Date(Date.UTC(year, a.month - 1, a.day + 1));
      out.push({
        id: `anniversary:${a.id}-${year}`,
        cal: 'personal',
        tag: ANNIVERSARY_TAG,
        origin: 'anniversary',
        editable: false,
        allDay: true,
        title: a.title,
        start: `${year}-${pad(a.month)}-${pad(a.day)}`,
        end: `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`,
      });
    }
  }
  return out;
}
