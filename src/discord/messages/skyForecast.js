import { bestWindow } from '../../weather/nightForecast.js';

const zone = { timeZone: 'Europe/Warsaw' };
const hour = (time) =>
  new Intl.DateTimeFormat('pl-PL', { ...zone, hour: '2-digit', minute: '2-digit' }).format(
    new Date(time * 1000),
  );
const date = (time) =>
  new Intl.DateTimeFormat('pl-PL', { ...zone, day: 'numeric', month: 'numeric' }).format(
    new Date(time * 1000),
  );
const marks = ['', '🔴', '🟠', '🟡', '🟢', '🟢'];

/** Monospace table, narrow enough for phones: one row per hour of the night. */
export function skyForecastMessage(night) {
  const rows = night.hours.map((item) => {
    const rain = item.rainShare > 0 ? `${Math.round(item.rainShare * 100)}%` : '—';
    const seeing = item.seeing === null ? '—' : `${item.seeing}/5`;
    const score = item.daylight
      ? '☀️'
      : `${marks[item.score]}${item.score}${item.uncertain ? '?' : ''}`;
    return `${hour(item.time).slice(0, 2).padEnd(4)} ${`${item.cloud}%`.padStart(6)} ${rain.padStart(6)} ${seeing.padStart(6)} ${score}`;
  });
  const best = bestWindow(night.hours);
  return {
    content: [
      `**Niebo · ${night.place} · 24 h od zachodu ${date(night.start)} ${hour(night.start)}**`,
      `Zachód ${hour(night.start)} · wschód ${hour(night.end)}${night.nextSunset ? ` · kolejny zachód ${hour(night.nextSunset)}` : ''} · Księżyc ${Math.round(night.moon * 100)}%`,
      '```',
      'godz chmury deszcz seeing ocena',
      ...rows,
      '```',
      best
        ? `Najlepiej: **${hour(best.start)}–${hour(best.end)}** (ocena ${best.score}).`
        : 'Tej nocy brak dobrych godzin do obserwacji.',
      'Ocena: 5 doskonale · 4 akceptowalnie · 3 mogą być trudności · 2 na własne ryzyko · 1 beznadzieja. „?” — modele się różnią. ☀️ — dzień. Deszcz: odsetek modeli z opadem.',
      `-# Średnia ważona ${night.hours[0]?.models ?? 0} modeli (Open-Meteo, CC BY 4.0)${night.seeing ? ', seeing: 7Timer!' : ', seeing chwilowo niedostępny'}. To prognoza, nie pewnik.`,
    ].join('\n'),
    flags: 64,
    allowed_mentions: { parse: [] },
  };
}
