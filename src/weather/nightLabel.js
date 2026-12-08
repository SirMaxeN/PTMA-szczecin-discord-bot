const zone = 'Europe/Warsaw';
const dayMonth = new Intl.DateTimeFormat('pl-PL', {
  timeZone: zone,
  day: 'numeric',
  month: 'long',
});
const dayOnly = new Intl.DateTimeFormat('pl-PL', { timeZone: zone, day: 'numeric' });
const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: zone });
const clock = new Intl.DateTimeFormat('pl-PL', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const month = (time) => dayMonth.format(new Date(time * 1000)).replace(/^\d+\s*/, '');

/** "7/8 grudnia", or "30 listopada/1 grudnia" across months. Times are Unix seconds. */
export function nightLabel(start, end) {
  const first = new Date(start * 1000);
  const last = new Date(end * 1000);
  return month(start) === month(end)
    ? `${dayOnly.format(first)}/${dayMonth.format(last)}`
    : `${dayMonth.format(first)}/${dayMonth.format(last)}`;
}

/** Where the night stands at `now` (milliseconds): in progress, tonight or a later date. */
export function nightTiming(start, end, now) {
  const current = now / 1000;
  if (current >= start && current < end) return 'trwa teraz';
  if (current >= end) return 'zakończona';
  const from = clock.format(new Date(start * 1000));
  return calendar.format(new Date(start * 1000)) === calendar.format(new Date(now))
    ? `dziś od ${from}`
    : `od ${dayMonth.format(new Date(start * 1000))} ${from}`;
}
