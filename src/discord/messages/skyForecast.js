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
const SOURCE_NAMES = { meteoblue: 'meteoblue', tomorrow: 'Tomorrow.io' };

/** Monospace table, narrow enough for phones: one row per hour of the night. */
export function skyForecastMessage(night) {
  const rows = night.hours.map((item) => {
    const temperature = item.temperature === null ? '—' : `${item.temperature}`;
    const rain = item.rainShare > 0 ? `${Math.round(item.rainShare * 100)}%` : '—';
    const seeing = item.seeing === null ? '—' : `${item.seeing}/5`;
    const moon = item.moonlight ? `${item.moonlight}` : '—';
    const score = item.daylight
      ? '☀️'
      : `${marks[item.score]}${item.score}${item.uncertain ? '?' : ''}`;
    return `${hour(item.time).slice(0, 2).padEnd(4)}${temperature.padStart(3)}${item.layers.join('/').padStart(12)}${rain.padStart(5)}${seeing.padStart(4)}${moon.padStart(4)} ${score}`;
  });
  const best = bestWindow(night.hours);
  const sources = (night.sources || []).map((name) => SOURCE_NAMES[name] || name);
  return {
    content: [
      `**Niebo · ${night.place} · 24 h od zachodu ${date(night.start)} ${hour(night.start)}**`,
      `Zachód ${hour(night.start)} · wschód ${hour(night.end)}${night.nextSunset ? ` · kolejny zachód ${hour(night.nextSunset)}` : ''} · Księżyc ${Math.round(night.moon * 100)}%`,
      '```',
      `${'godz'.padEnd(4)}${'°C'.padStart(3)}${'N/Ś/W %'.padStart(12)}${'opad'.padStart(5)}${'see'.padStart(4)}${'Ks%'.padStart(4)} ocena`,
      ...rows,
      '```',
      best
        ? `Najlepiej: **${hour(best.start)}–${hour(best.end)}** (ocena ${best.score}).`
        : 'Tej nocy brak dobrych godzin do obserwacji.',
      'Ocena: 5 doskonale · 4 akceptowalnie · 3 mogą być trudności · 2 na własne ryzyko · 1 beznadzieja. N/Ś/W — chmury niskie/średnie/wysokie; wysokie (cirrus) obniżają ocenę o połowę słabiej. See — seeing 1–5. Ks% — światło Księżyca nad horyzontem. Opad — szansa opadu. „?” — źródła się różnią. ☀️ — dzień.',
      `-# Średnia ważona ${night.hours[0]?.models ?? 0} źródeł: ${[...sources, `${night.hours[0]?.models - sources.length || 0} modeli Open-Meteo (CC BY 4.0)`].join(', ')}${night.seeing ? '; seeing: 7Timer!' : ''}. Największa waga: ${sources.includes('meteoblue') ? 'meteoblue' : 'modele regionalne'}. To prognoza, nie pewnik.`,
    ].join('\n'),
    flags: 64,
    allowed_mentions: { parse: [] },
  };
}
