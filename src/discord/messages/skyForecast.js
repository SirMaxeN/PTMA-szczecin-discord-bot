import { forecastCredits } from '../../weather/forecastCredits.js';
import { bestWindow } from '../../weather/nightForecast.js';
import { nightLabel } from '../../weather/nightLabel.js';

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
    const temperature = item.temperature === null ? '—' : `${item.temperature}`;
    const rain = item.rainShare > 0 ? `${Math.round(item.rainShare * 100)}%` : '—';
    const seeing = item.seeing === null ? '—' : `${item.seeing}/5`;
    const moon = Number.isFinite(item.moonlight) ? String(item.moonlight) : '—';
    const score = item.daylight
      ? '☀️'
      : `${marks[item.score]}${item.score}${item.uncertain ? '?' : ''}`;
    return `${hour(item.time).slice(0, 2).padEnd(4)}${temperature.padStart(3)}${item.layers.join('/').padStart(12)}${rain.padStart(5)}${seeing.padStart(4)}${moon.padStart(4)} ${score}`;
  });
  const rolling = night.chartStart != null;
  const best = bestWindow(night.hours);
  return {
    content: [
      rolling
        ? `**Niebo · ${night.place} · 24 h od teraz**`
        : `**Niebo · ${night.place} · noc ${nightLabel(night.start, night.end)}**`,
      rolling
        ? `${date(night.chartStart)} ${hour(night.chartStart)} – ${date(night.until)} ${hour(night.until)}`
        : `Zachód ${hour(night.start)} · wschód ${hour(night.end)}${night.nextSunset ? ` · kolejny zachód ${hour(night.nextSunset)}` : ''} · Księżyc ${Math.round(night.moon * 100)}%`,
      '```',
      `${'godz'.padEnd(4)}${'°C'.padStart(3)}${'N/Ś/W %'.padStart(12)}${'opad'.padStart(5)}${'see'.padStart(4)}${'Ks%'.padStart(4)} ocena`,
      ...rows,
      '```',
      ...(best
        ? [`Najlepiej: **${hour(best.start)}-${hour(best.end)}** (ocena ${best.score}/5).`]
        : night.next
          ? [
              night.next.best
                ? `Tej nocy brak dobrego okna. Kolejna noc ${nightLabel(night.next.start, night.next.end)}: **${hour(night.next.best.start)}-${hour(night.next.best.end)}** (ocena ${night.next.best.score}/5).`
                : `Tej nocy brak dobrego okna, kolejnej (${nightLabel(night.next.start, night.next.end)}) też.`,
            ]
          : []),
      'Ocena: 5 doskonale · 4 akceptowalnie · 3 mogą być trudności · 2 na własne ryzyko · 1 beznadzieja. N/Ś/W — chmury niskie/średnie/wysokie; wysokie (cirrus) obniżają ocenę o połowę słabiej. See — seeing 1–5. Ks% — oświetlona część tarczy, nie jasność. Opad — szansa opadu. „?” — źródła się różnią. ☀️ — dzień.',
      creditLine(night),
    ].join('\n'),
    flags: 64,
    allowed_mentions: { parse: [] },
  };
}

function creditLine(night) {
  const { credits, processing } = forecastCredits(night);
  const links = credits.map(({ label, url }) => `[${label}](<${url}>)`);
  return `-# Źródła · ${links.join(' · ')} · ${processing}`;
}

export function skyForecastChartMessage(night, image, fallback) {
  const name = 'prognoza-obserwacyjna.png';
  const { credits } = forecastCredits(night);
  const links = credits.map(({ label, url }) => `[${label}](<${url}>)`);
  return {
    content: [
      night.chartStart != null
        ? `**Niebo · ${night.place}**`
        : `**Niebo · ${night.place} · noc ${nightLabel(night.start, night.end)}**`,
      `-# ${links.join(' · ')}`,
    ].join('\n'),
    embeds: [],
    attachments: [{ id: 0, filename: name, description: 'Godzinowa prognoza obserwacyjna' }],
    allowed_mentions: { parse: [] },
    files: [{ name, contentType: 'image/png', data: image }],
    fallback,
  };
}
