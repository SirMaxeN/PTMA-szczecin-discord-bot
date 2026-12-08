import { observingIcon } from './observingIcons.js';
import { rasterizeSkyChart } from './skyChart.js';
import { forecastCredits } from '../../weather/forecastCredits.js';
import { nightLabel, nightTiming } from '../../weather/nightLabel.js';

/** Good-weather alert card for Szczecin: the window, hour by hour, what is up and where it is clear. */
const zone = 'Europe/Warsaw';
const clock = new Intl.DateTimeFormat('pl-PL', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const stampFormat = new Intl.DateTimeFormat('pl-PL', {
  timeZone: zone,
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const time = (seconds) => clock.format(new Date(seconds * 1000));
const hour = 3600;
const width = 1080;
const pad = 40;
const inner = width - 2 * pad;

const palette = {
  background: '#0c1323',
  panel: '#131e32',
  line: '#2b3a56',
  text: '#eff4fc',
  muted: '#aebed5',
  accent: '#a5eac9',
  highlight: '#15332d',
  score: ['#27334a', '#b74958', '#d97565', '#edbf69', '#85cf83', '#b6ee9b'],
  scoreInk: ['#eff4fc', '#fff', '#1b1010', '#2a1d05', '#0d2410', '#0d2410'],
};

const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character],
  );

function text(x, y, content, { size = 24, weight = 400, fill = palette.text, anchor } = {}) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor ? ` text-anchor="${anchor}"` : ''}>${escape(content)}</text>`;
}

function rect(x, y, w, h, fill, radius = 0, extra = '') {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" ${extra}/>`;
}

const icon = (name, x, y, scale = 1.6) =>
  `<g transform="translate(${x} ${y}) scale(${scale})">${observingIcon(name, 0, 0)}</g>`;

const statusOf = (window) =>
  window.blocked || window.unknown ? null : window.conditional ? 'conditional' : 'favorable';

/** One row per target: the part of its windows inside the alert, favorable if any part is. */
function targetRow(label, iconName, windows, alert) {
  const parts = (windows ?? [])
    .map((window) => ({
      start: Math.max(window.start, alert.start),
      end: Math.min(window.end, alert.end),
      status: statusOf(window),
    }))
    .filter((part) => part.status && part.end > part.start);
  if (!parts.length) return null;
  return {
    label,
    icon: iconName,
    start: Math.min(...parts.map((part) => part.start)),
    end: Math.max(...parts.map((part) => part.end)),
    status: parts.some((part) => part.status === 'favorable') ? 'favorable' : 'conditional',
  };
}

export function alertTargets(night, alert) {
  const windows = night.observingWindows;
  if (!windows) return [];
  return [
    targetRow(
      `Księżyc · ${windows.illumination}%`,
      windows.phaseIcon ?? 'moon',
      windows.illumination >= 3 ? windows.moon : [],
      alert,
    ),
    ...(windows.planets ?? []).map((planet) =>
      targetRow(planet.name, planet.icon, planet.windows, alert),
    ),
    targetRow('Głębokie niebo', 'galaxy', windows.deepSky, alert),
    targetRow('Astrofotografia DS', 'camera', windows.imaging, alert),
  ].filter(Boolean);
}

function scoreCell(slot) {
  const score = slot && !slot.daylight && Number.isFinite(slot.score) ? slot.score : 0;
  return { score, label: score ? String(score) : slot?.daylight ? '☀' : '–' };
}

const totalCloud = (slot) =>
  slot?.hasCloudLayers && Array.isArray(slot.layers)
    ? Math.round(100 * (1 - slot.layers.reduce((clear, cover) => clear * (1 - cover / 100), 1)))
    : null;

export function renderAlertCard({ night, window, sites = [], now = Date.now() }) {
  const parts = [];
  let y = 0;

  // Header.
  const kicker = window.test ? 'PTMA SZCZECIN · ALERT TESTOWY' : 'PTMA SZCZECIN · ALERT POGODOWY';
  parts.push(text(pad, 56, kicker, { size: 20, weight: 700, fill: palette.accent }));
  parts.push(
    text(pad, 114, window.test ? 'Testowe okno obserwacyjne' : 'Dobre warunki do obserwacji', {
      size: 48,
      weight: 700,
    }),
  );
  parts.push(
    text(
      pad,
      156,
      `${night.place ?? 'Szczecin'} · noc ${nightLabel(night.start, night.end)} · ${nightTiming(night.start, night.end, now)}`,
      { size: 26, fill: palette.muted },
    ),
  );

  // The window.
  y = 186;
  parts.push(rect(pad, y, inner, 120, palette.highlight, 16));
  parts.push(
    text(pad + 28, y + 80, `${time(window.start)} – ${time(window.end)}`, {
      size: 66,
      weight: 700,
    }),
  );
  parts.push(
    text(width - pad - 28, y + 54, `${window.length} godz.`, {
      size: 34,
      weight: 700,
      fill: palette.accent,
      anchor: 'end',
    }),
  );
  parts.push(
    text(width - pad - 28, y + 92, window.test ? 'fragment prognozy' : 'ocena 4–5/5', {
      size: 24,
      fill: palette.muted,
      anchor: 'end',
    }),
  );
  y += 120 + 46;

  // Hour by hour: the window with up to two hours of context on each side, at most 16 columns.
  const bySlot = new Map(night.hours.map((slot) => [slot.time, slot]));
  let first = Math.floor(window.start / hour) * hour - 2 * hour;
  let last = Math.ceil(window.end / hour) * hour + 2 * hour;
  while (first < window.start && !bySlot.has(first)) first += hour;
  while (last > window.end && !bySlot.has(last - hour)) last -= hour;
  const count = Math.max(1, Math.min(16, (last - first) / hour));
  if ((last - first) / hour > 16) first = Math.max(first, window.start - hour);
  const cellWidth = inner / count;
  parts.push(text(pad, y, 'Godzina po godzinie', { size: 26, weight: 700 }));
  parts.push(
    text(width - pad, y, 'ocena 1–5 · zachmurzenie', {
      size: 20,
      fill: palette.muted,
      anchor: 'end',
    }),
  );
  y += 22;
  const hoursTop = y;
  for (let index = 0; index < count; index++) {
    const slotTime = first + index * hour;
    const slot = bySlot.get(slotTime);
    const { score, label } = scoreCell(slot);
    const x = pad + index * cellWidth;
    const center = x + cellWidth / 2;
    const inWindow = slotTime >= window.start && slotTime + hour <= window.end;
    parts.push(
      text(center, y + 26, time(slotTime).slice(0, 2), {
        size: 22,
        weight: inWindow ? 700 : 400,
        fill: inWindow ? palette.text : palette.muted,
        anchor: 'middle',
      }),
    );
    parts.push(rect(x + 3, y + 38, cellWidth - 6, 60, palette.score[score], 8));
    parts.push(
      text(center, y + 78, label, {
        size: 28,
        weight: 700,
        fill: palette.scoreInk[score],
        anchor: 'middle',
      }),
    );
    const cloud = totalCloud(slot);
    parts.push(
      text(center, y + 128, cloud === null ? '–' : `${cloud}%`, {
        size: 19,
        fill: palette.muted,
        anchor: 'middle',
      }),
    );
  }
  const windowLeft = pad + ((window.start - first) / hour) * cellWidth;
  const windowRight = pad + ((window.end - first) / hour) * cellWidth;
  parts.push(
    rect(
      Math.max(pad - 2, windowLeft - 1),
      hoursTop + 33,
      Math.min(width - pad + 2, windowRight + 1) - Math.max(pad - 2, windowLeft - 1),
      70,
      'none',
      11,
      `stroke="${palette.accent}" stroke-width="3"`,
    ),
  );
  y = hoursTop + 128 + 46;

  // What is up.
  const targets = alertTargets(night, window);
  const targetsHeight = 82 + Math.max(1, targets.length) * 58;
  parts.push(rect(pad, y, inner, targetsHeight, palette.panel, 16));
  parts.push(text(pad + 24, y + 44, 'Co będzie widać', { size: 28, weight: 700 }));
  if (!targets.length)
    parts.push(
      text(pad + 24, y + 100, 'Brak planet i Księżyca nad horyzontem w tym oknie.', {
        size: 24,
        fill: palette.muted,
      }),
    );
  targets.forEach((target, index) => {
    const rowY = y + 70 + index * 58;
    const favorable = target.status === 'favorable';
    if (index) parts.push(rect(pad + 20, rowY - 4, inner - 40, 1, palette.line));
    parts.push(icon(target.icon, pad + 44, rowY + 26));
    parts.push(text(pad + 80, rowY + 36, target.label, { size: 26, weight: 700 }));
    parts.push(
      text(pad + 560, rowY + 36, `${time(target.start)}–${time(target.end)}`, { size: 26 }),
    );
    parts.push(rect(width - pad - 214, rowY + 8, 190, 40, favorable ? '#173930' : '#3d3125', 20));
    parts.push(
      text(width - pad - 119, rowY + 36, favorable ? 'sprzyjające' : 'ograniczone', {
        size: 21,
        weight: 700,
        fill: favorable ? palette.accent : '#edbf69',
        anchor: 'middle',
      }),
    );
  });
  y += targetsHeight + 30;

  // Where it is clear.
  if (sites.length) {
    const sitesHeight = 80 + sites.length * 54;
    parts.push(rect(pad, y, inner, sitesHeight, palette.panel, 16));
    parts.push(
      text(pad + 24, y + 44, 'Gdzie będzie ładnie · stanowiska PTMA', { size: 28, weight: 700 }),
    );
    sites.forEach((site, index) => {
      const rowY = y + 66 + index * 54;
      const score = Math.max(0, Math.min(5, site.score ?? 0));
      if (index) parts.push(rect(pad + 20, rowY - 2, inner - 40, 1, palette.line));
      parts.push(
        `<circle cx="${pad + 44}" cy="${rowY + 25}" r="17" fill="${palette.score[score]}"/>`,
      );
      parts.push(
        text(pad + 44, rowY + 33, site.number, {
          size: 20,
          weight: 700,
          fill: palette.scoreInk[score],
          anchor: 'middle',
        }),
      );
      parts.push(
        text(pad + 76, rowY + 34, site.name, {
          size: site.name.length > 28 ? 22 : 25,
          weight: 700,
        }),
      );
      parts.push(text(width - pad - 120, rowY + 34, site.label, { size: 25, anchor: 'end' }));
      parts.push(rect(width - pad - 100, rowY + 6, 76, 38, palette.score[score], 19));
      parts.push(
        text(width - pad - 62, rowY + 33, `${score}/5`, {
          size: 21,
          weight: 700,
          fill: palette.scoreInk[score],
          anchor: 'middle',
        }),
      );
    });
    y += sitesHeight + 30;
  }

  // Sources.
  const { credits, processing } = forecastCredits(night);
  const fetched = Number.isFinite(night.forecastFetchedAt)
    ? ` · dane z ${stampFormat.format(new Date(night.forecastFetchedAt))}`
    : '';
  parts.push(
    text(pad, y + 6, `Źródła: ${credits.map(({ label }) => label).join(' · ')}${fetched}`, {
      size: 17,
      fill: palette.muted,
    }),
  );
  parts.push(text(pad, y + 30, processing, { size: 15, fill: palette.muted }));
  if (night.sample)
    parts.push(
      text(width - pad, y + 30, 'Dane przykładowe', {
        size: 15,
        fill: palette.muted,
        anchor: 'end',
      }),
    );
  const height = y + 56;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">
  <title>${escape(`${kicker}: ${time(window.start)}–${time(window.end)}`)}</title>
  <g font-family="Liberation Sans">
    ${rect(0, 0, width, height, palette.background)}
    ${parts.join('\n    ')}
  </g>
</svg>`;
}

export async function renderAlertCardPng(options) {
  return rasterizeSkyChart(renderAlertCard(options));
}
