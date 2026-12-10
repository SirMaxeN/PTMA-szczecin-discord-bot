import { observingIcon } from './observingIcons.js';
import { accessSync, constants } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { forecastCredits } from '../../weather/forecastCredits.js';
import { bestWindow, MODELS } from '../../weather/nightForecast.js';
import { windImpact } from '../../weather/surfaceWind.js';
import { nightLabel, nightTiming } from '../../weather/nightLabel.js';

const zone = 'Europe/Warsaw';
const clock = new Intl.DateTimeFormat('pl-PL', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const day = new Intl.DateTimeFormat('pl-PL', { timeZone: zone, day: 'numeric', month: 'long' });
const shortDay = new Intl.DateTimeFormat('pl-PL', {
  timeZone: zone,
  day: 'numeric',
  month: 'numeric',
});
const timeLabel = (time) => clock.format(new Date(time * 1000));
const dateLabel = (time) => day.format(new Date(time * 1000));
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
      })[character],
  );

const palette = {
  background: '#0c1323',
  panel: '#131e32',
  line: '#2b3a56',
  text: '#eff4fc',
  muted: '#aebed5',
  accent: '#a5eac9',
  currentHour: '#d9efff',
  dayDivider: '#9ab4d8',
  temperature: '#ffcb82',
  score: ['#27334a', '#b74958', '#d97565', '#edbf69', '#85cf83', '#b6ee9b'],
};

const width = 1080;
const height = 778;
const plotLeft = 175;
const observingLabelLeft = 74;
const cloudPanel = { x: 32, y: 357, width: 132, height: 107, radius: 8, fill: '#141f32' };
const cloudRail = { x: 42, y: 365, width: 9, height: 91, radius: 4 };
const cloudMarkerY = (index) => 372 + index * 39;
const plotRight = width - 32;
const hourSeconds = 3600;
const displayedHours = 24;
const alertContextHours = 2;
const dateBandTop = 150;
const dateBandHeight = 24;
const cloudLayers = [
  { name: 'Wysokie', layer: 2, hue: 260, saturation: 0.18 },
  { name: 'Średnie', layer: 1, hue: 220, saturation: 0.05 },
  { name: 'Niskie', layer: 0, hue: 210, saturation: 0.22 },
];

function rectangle(x, y, w, h, fill, radius = 0, attributes = '') {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" ${attributes}/>`;
}

function valueColors(hue, fraction, saturation = 0.48) {
  const lightness = 0.6 - 0.41 * Math.max(0, Math.min(1, fraction));
  const amplitude = saturation * Math.min(lightness, 1 - lightness);
  const linearChannel = (offset) => {
    const position = (offset + hue / 30) % 12;
    const channel = lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1));
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * linearChannel(0) + 0.7152 * linearChannel(8) + 0.0722 * linearChannel(4);
  return {
    fill: `hsl(${hue}, ${saturation * 100}%, ${lightness * 100}%)`,
    foreground: luminance > 0.179 ? '#000000' : '#ffffff',
  };
}

function text(x, y, content, options = {}) {
  const { size = 16, fill = palette.text, weight = 400, anchor = 'start' } = options;
  // Give bold labels extra weight at Discord's preview size using the bundled font.
  const outline =
    weight === 700
      ? ` stroke="${fill}" stroke-width="${size * 0.035}" stroke-linejoin="round"`
      : '';
  return `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}"${outline}>${escape(content)}</text>`;
}

function line(x1, y1, x2, y2, stroke = palette.line, strokeWidth = 1) {
  return `<path d="M ${x1} ${y1} L ${x2} ${y2}" stroke="${stroke}" stroke-width="${strokeWidth}" />`;
}

export function sunIcon(x, y, scale = 1) {
  return `<g transform="translate(${x} ${y}) scale(${scale})" role="img" aria-label="Dzień">
    <circle r="4.25" fill="#ffdb83" />
    <path d="M 0 -7 V -10 M 0 7 V 10 M -7 0 H -10 M 7 0 H 10
      M -5 -5 L -7 -7 M 5 -5 L 7 -7 M -5 5 L -7 7 M 5 5 L 7 7"
      stroke="#ffdb83" stroke-width="1.5" stroke-linecap="round" />
  </g>`;
}

function observingPanel(preview, firstSlot, lastSlot, x, panelTop, right, continuous, ruler) {
  const rulerTop = panelTop + (!continuous && preview.note ? 56 : 35);
  const rowTop = rulerTop + 51;
  const rowHeight = 32;
  const inRange = (window) => window.start < lastSlot && window.end > firstSlot;
  const visiblePlanets = preview.planets.filter((planet) => planet.windows.some(inRange));
  const solar =
    preview.solar?.filter(
      (window) => inRange(window) && !window.blocked && !window.unknown && !window.conditional,
    ) ?? [];
  const rows = [
    {
      label: 'Księżyc',
      detail:
        !continuous && Number.isFinite(preview.illumination)
          ? `${preview.illumination}% tarczy`
          : '',
      icon: continuous ? 'moon' : preview.phaseIcon,
      windows: preview.moon,
      empty: preview.moonEmpty,
    },
    { label: 'Słońce', icon: 'sun', windows: solar, empty: 'Brak sprzyjającego okna' },
    ...visiblePlanets.map((planet) => ({
      label: planet.name,
      icon: planet.icon,
      windows: planet.windows,
    })),
    ...(visiblePlanets.length
      ? []
      : [{ label: 'Planety', windows: [], empty: 'Brak okna planetarnego' }]),
    {
      label: 'Głębokie niebo',
      icon: 'galaxy',
      windows: preview.deepSky,
      empty: 'Brak sprzyjającego okna',
    },
    {
      label: 'Astrofoto DS',
      icon: 'camera',
      windows: preview.imaging,
      empty: 'Brak sprzyjającego okna',
    },
  ];
  const offset = rowTop - panelTop + 75 + rows.length * rowHeight;
  const styles = {
    favorable: { fill: '#173930', outline: palette.accent, caption: 'Sprzyjające' },
    conditional: { fill: '#3d3125', outline: '#edbf69', caption: 'Ograniczone', dashed: true },
    blocked: { fill: '#402731', outline: '#f18b99', caption: 'Nad horyzontem · niesprzyjające' },
    unknown: { fill: palette.panel, outline: palette.muted, caption: 'Brak danych', dashed: true },
  };
  const border = ({ outline, dashed }) =>
    `stroke="${outline}"${dashed ? ' stroke-dasharray="4 3"' : ''}`;
  const bars = rows
    .map((row, index) => {
      const y = rowTop + index * rowHeight;
      const windows = row.windows.filter(inRange);
      return (
        (row.icon === 'sun'
          ? sunIcon(57, y + 13, 0.75)
          : row.icon
            ? observingIcon(row.icon, 57, y + 13)
            : '') +
        text(
          observingLabelLeft,
          y + (row.detail || (continuous && index === 0) ? 11 : 18),
          row.label,
          {
            size: 13,
            weight: 700,
          },
        ) +
        (row.detail
          ? text(observingLabelLeft, y + 24, row.detail, { size: 11, fill: palette.muted })
          : '') +
        rectangle(plotLeft, y, right - plotLeft, 26, palette.background, 5) +
        (windows.length
          ? windows
              .map((window) => {
                const start = Math.max(firstSlot, window.start);
                const end = Math.min(lastSlot, window.end);
                const left = x((start - firstSlot) / hourSeconds);
                const right = x((end - firstSlot) / hourSeconds);
                const style =
                  styles[
                    window.blocked
                      ? 'blocked'
                      : window.unknown
                        ? 'unknown'
                        : window.conditional
                          ? 'conditional'
                          : 'favorable'
                  ];
                const range = `${timeLabel(start)}–${timeLabel(end)}`;
                const note = window.note ? ` · ${window.note}` : '';
                return (
                  `<g><title>${escape(`${row.label} ${range} · ${style.caption}${note}`)}</title>` +
                  rectangle(left, y, right - left, 26, style.fill, 5, border(style)) +
                  (right - left >= 70
                    ? text((left + right) / 2, y + 18, range, {
                        size: 12,
                        weight: 700,
                        fill: style.outline,
                        anchor: 'middle',
                      })
                    : '') +
                  '</g>'
                );
              })
              .join('')
          : text(plotLeft + 10, y + 18, row.empty ?? 'Brak okna', {
              size: 12,
              fill: palette.muted,
            }))
      );
    })
    .join('');
  const legendY = rowTop + rows.length * rowHeight + 13;
  const legend = [
    ['moon', 'Księżyc'],
    ['saturn', 'Planety'],
    ['galaxy', 'Głębokie niebo · wizual'],
    ['camera', 'Astrofoto DS · długie ekspozycje'],
  ]
    .map(([icon, caption], index) => {
      const left = [52, 181, 309, 537][index];
      return (
        observingIcon(icon, left, legendY) +
        text(left + 15, legendY + 4, caption, { size: 12, fill: palette.muted })
      );
    })
    .join('');
  const stateLegend = Object.values(styles)
    .map((style, index) => {
      const left = [48, 177, 305, 545][index];
      return (
        rectangle(left, legendY + 15, 17, 12, style.fill, 3, border(style)) +
        text(left + 24, legendY + 25, style.caption, { size: 12, fill: palette.muted })
      );
    })
    .join('');
  const legendMarkup =
    legend +
    stateLegend +
    text(plotRight - 16, legendY + 25, 'Słońce · filtr słoneczny na przodzie optyki', {
      size: 12,
      fill: '#ffdb83',
      anchor: 'end',
    });
  const bottom = rowTop + rows.length * rowHeight + 4;
  const backdrop = {
    x: 32,
    y: panelTop,
    width: right - 32,
    height: continuous ? bottom - panelTop : offset - 10,
    fill: palette.panel,
    radius: 11,
  };
  return {
    offset,
    bottom,
    backdrop,
    labelBands: [
      [panelTop, rulerTop],
      ...rows.map((_, index) => {
        const top = rowTop + index * rowHeight;
        return [top, top + 26];
      }),
    ],
    rulerTop,
    moonDetailBaseline: rowTop + 24,
    legend: `<g transform="translate(0 ${18 - legendY})">${legendMarkup}</g>`,
    markup:
      rectangle(
        backdrop.x,
        backdrop.y,
        backdrop.width,
        backdrop.height,
        backdrop.fill,
        backdrop.radius,
      ) +
      text(48, panelTop + 24, 'Co obserwować', { size: continuous ? 16 : 17, weight: 700 }) +
      (continuous
        ? ''
        : text(48, panelTop + 44, preview.note, {
            size: 13,
            fill: preview.moonWarning ? '#edbf69' : palette.muted,
          })) +
      ruler(rulerTop) +
      bars +
      (continuous ? '' : legendMarkup),
  };
}

function buildSkyChart(forecast, now, alert, duration = displayedHours, continuous = false) {
  const chartPlotRight = continuous
    ? Math.ceil(plotLeft + ((plotRight - plotLeft) * duration) / displayedHours)
    : plotRight;
  const savedHours = new Map(forecast.hours.map((hour) => [hour.time, hour]));
  const rolling = forecast.chartStart != null;
  const forecastStart =
    forecast.chartStart ?? Math.floor(forecast.start / hourSeconds) * hourSeconds;
  const forecastEnd = forecastStart + duration * hourSeconds;
  const context = alertContextHours * hourSeconds;
  const firstSlot = alert ? Math.max(forecastStart, alert.start - context) : forecastStart;
  const lastSlot = alert ? Math.min(forecastEnd, alert.end + context) : forecastEnd;
  if (
    !Number.isFinite(firstSlot) ||
    !Number.isFinite(forecast.end) ||
    forecast.end <= forecast.start
  )
    throw new Error('Invalid forecast night.');
  const hours = Array.from({ length: (lastSlot - firstSlot) / hourSeconds }, (_, index) => {
    const time = firstSlot + index * hourSeconds;
    const saved = savedHours.get(time);
    const daylight = saved?.daylight ?? (!rolling && time >= forecast.end);
    return { ...saved, time, daylight, score: daylight ? null : (saved?.score ?? null) };
  });
  const showWind = hours.some((slot) => slot.wind);
  const weatherOffset = showWind ? 39 : 0;
  const weatherBottom = 607 + weatherOffset;
  const best = continuous ? null : (alert ?? bestWindow(hours));
  const step = (chartPlotRight - plotLeft) / hours.length;
  const x = (index) => plotLeft + index * step;
  const center = (index) => x(index + 0.5);
  const currentHour = now ? Math.floor((now.getTime() / 1000 - firstSlot) / hourSeconds) : -1;
  const showCurrentHour = currentHour >= 0 && currentHour < hours.length;
  const timeRange = (start, end) => `${timeLabel(start)}–${timeLabel(end)}`;
  const windowTitle = alert?.test ? 'OKNO TESTOWE' : alert ? 'DOBRE WARUNKI' : 'NAJLEPSZE OKNO';
  const nightRange = alert
    ? `Fragment prognozy · ${dateLabel(firstSlot)} ${timeLabel(firstSlot)} – ${dateLabel(lastSlot)} ${timeLabel(lastSlot)}`
    : rolling
      ? `24 godziny od teraz · do ${dateLabel(lastSlot)} ${timeLabel(lastSlot)}`
      : `Noc ${nightLabel(forecast.start, forecast.end)} · ${nightTiming(forecast.start, forecast.end, forecast.chartUpdatedAt ?? now?.getTime() ?? Date.now())} · zachód ${timeLabel(forecast.start)} · wschód ${timeLabel(forecast.end)}`;
  const bestRange = alert
    ? timeRange(alert.start, alert.end)
    : best
      ? timeRange(
          rolling ? best.start : Math.max(best.start, forecast.start),
          rolling ? best.end : Math.min(best.end, forecast.end),
        )
      : 'Brak dobrego okna';

  // A poor night points to the next one, so the card and the map do not seem to disagree.
  const next = !alert && !rolling && !best ? forecast.next : null;
  const nextNightLine = next
    ? next.best
      ? `Kolejna noc: ${timeRange(next.best.start, next.best.end)} · ${next.best.score}/5`
      : 'Kolejna noc: też bez okna'
    : '';

  const label = (name, y, detail) =>
    text(32, y, name, { size: 15, weight: 700 }) +
    (detail ? text(32, y + 17, detail, { size: 12, fill: palette.muted }) : '');

  const cell = (index, y, cellHeight, caption, fill, foreground = palette.text) =>
    rectangle(x(index) + 2, y, step - 4, cellHeight, fill, 5) +
    text(center(index), y + cellHeight / 2 + 5, caption, {
      anchor: 'middle',
      fill: foreground,
      size: cellHeight > 30 ? 18 : caption === '100%' && step < 41 ? 11 : 13,
      weight: 700,
    });

  const scores = hours
    .map((hour, index) => {
      if (hour.daylight)
        return (
          rectangle(x(index) + 2, 204, step - 4, 42, '#4c596b', 5) + sunIcon(center(index), 225)
        );
      return cell(
        index,
        204,
        42,
        hour.score === null ? '–' : `${hour.score}${hour.uncertain ? '?' : ''}`,
        palette.score[hour.score ?? 0],
        hour.score >= 2 ? palette.background : palette.text,
      );
    })
    .join('');
  const bestOutline = best
    ? rectangle(
        x((best.start - firstSlot) / hourSeconds) + 1,
        201,
        best.length * step - 2,
        48,
        'none',
        7,
        `stroke="${palette.accent}" stroke-width="2"`,
      )
    : '';

  const hourLabels = (top) =>
    hours
      .map((hour, index) =>
        text(center(index), top + 40, timeLabel(hour.time).slice(0, 2), {
          anchor: 'middle',
          size: 14,
          weight: 700,
          fill: index === currentHour ? palette.background : palette.muted,
        }),
      )
      .join('');
  const dates = hours.flatMap((hour, index) =>
    index === 0 || dateLabel(hour.time) !== dateLabel(hours[index - 1].time)
      ? [{ index, time: hour.time }]
      : [],
  );
  const dateLabels = (top) =>
    dates
      .map(({ index, time }) => {
        const caption =
          chartPlotRight - x(index) < 75 ? shortDay.format(time * 1000) : dateLabel(time);
        return text(x(index) + 7, top + 16, caption, { size: 12, weight: 700 });
      })
      .join('');
  const ruler = (top) =>
    rectangle(plotLeft, top, chartPlotRight - plotLeft, dateBandHeight, '#1b2940', 5) +
    (showCurrentHour
      ? rectangle(
          x(currentHour) + 1,
          top,
          step - 2,
          dateBandHeight,
          palette.currentHour,
          5,
          'fill-opacity="0.22"',
        ) +
        rectangle(x(currentHour) + 1, top + dateBandHeight, step - 2, 23, palette.currentHour, 5)
      : '') +
    dateLabels(top) +
    hourLabels(top);

  const temperatures = hours.map((hour) => hour.temperature).filter(Number.isFinite);
  const minimum = Math.min(0, ...temperatures) - 1;
  const maximum = Math.max(0, ...temperatures) + 1;
  const temperatureY = (value) => 329 - ((value - minimum) / (maximum - minimum)) * 55;
  const temperatureBottom = 340;
  const temperatureRuns = [];
  let run = [];
  hours.forEach((hour, index) => {
    if (!Number.isFinite(hour.temperature)) {
      run = [];
      return;
    }
    if (!run.length) temperatureRuns.push(run);
    const y = temperatureY(hour.temperature);
    if (index === 0) run.push([plotLeft, y]);
    run.push([center(index), y]);
    if (index === hours.length - 1) run.push([chartPlotRight, y]);
  });
  const temperaturePaths = temperatureRuns.map((points) => {
    const trace = `M ${points.map(([x, y]) => `${x} ${y}`).join(' L ')}`;
    const area = `${trace} L ${points.at(-1)[0]} ${temperatureBottom} H ${points[0][0]} Z`;
    return { trace, area };
  });
  const temperatureStops = [
    [22, '#eab95f'],
    [12, '#7bc779'],
    [5, '#35b68f'],
    [0, '#7edfde'],
    [-2, '#4bb7ee'],
    [-6, '#3376d8'],
    [-12, '#264da8'],
  ];
  const temperatureValues = hours
    .map((hour, index) => {
      if (!Number.isFinite(hour.temperature)) return '';
      const y = temperatureY(hour.temperature);
      return (
        `<circle cx="${center(index)}" cy="${y}" r="3" fill="${palette.temperature}"/>` +
        text(center(index), y - 10, hour.temperature, {
          anchor: 'middle',
          size: 13,
          weight: 700,
          fill: palette.temperature,
        })
      );
    })
    .join('');

  const scoreLegend = ['bardzo słabo', 'słabo', 'tak sobie', 'dobrze', 'bardzo dobrze']
    .map((caption, index) => {
      const score = index + 1;
      const left = 201 + index * 165;
      return (
        rectangle(left, 633, 154, 30, '#1c2a43', 7) +
        rectangle(left + 5, 637, 22, 22, palette.score[score], 5) +
        text(left + 16, 653, score, {
          size: 13,
          weight: 700,
          anchor: 'middle',
          fill: score === 1 ? palette.text : palette.background,
        }) +
        text(left + 34, 653, caption, { size: 13 })
      );
    })
    .join('');

  const { credits, processing } = forecastCredits(forecast);
  const sourceLink = ({ label, url }) =>
    `<a href="${escape(url)}" text-decoration="underline">${escape(label)}</a>`;
  const sourcesLine = [
    'Źródła',
    credits.map(sourceLink).join(' · '),
    forecast.regionalPreview ? 'Open-Meteo Best Match' : `${MODELS.length} modeli Open-Meteo`,
    escape(processing),
  ].join(' · ');

  const stripTop = (index) => 357 + index * 39 + (index > 2 ? 13 : 0);
  const weatherStrips = [
    ...cloudLayers.map(({ name, layer, hue, saturation }) => ({
      name,
      value: (hour) => hour.layers?.[layer],
      scale: 100,
      hue,
      saturation,
    })),
    {
      name: 'Ryzyko opadu (%)',
      value: (hour) => Math.round(hour.rainShare * 100),
      scale: 100,
      hue: 178,
    },
    ...(showWind ? [{ wind: true }] : []),
    { name: 'Stabilność obrazu', value: (hour) => hour.seeing, scale: 5, hue: 150 },
    {
      name: 'Blask Księżyca',
      value: (hour) => 100 * (hour.moonBrightness ?? NaN),
      scale: 100,
      hue: 264,
      brightness: true,
    },
  ];
  const strips = weatherStrips
    .map((strip, row) => {
      const y = stripTop(row);
      if (strip.wind) {
        const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
        const values = hours
          .map((slot, index) => {
            const wind = slot.wind ?? {};
            const impact = windImpact(wind);
            const outline = {
              favorable: palette.score[4],
              limited: palette.score[3],
              poor: palette.score[1],
            }[impact];
            const hasWind = Number.isFinite(wind.speed) || Number.isFinite(wind.gust);
            const { fill, foreground } = hasWind
              ? valueColors(224, Math.max(wind.speed ?? 0, wind.gust ?? 0) / 80, 0.16)
              : { fill: palette.panel, foreground: palette.muted };
            const value = hasWind ? `${wind.speed ?? '–'}/${wind.gust ?? '–'}` : '–';
            const direction = Number.isFinite(wind.direction)
              ? compass[Math.round(wind.direction / 45) % 8]
              : '–';
            const left = x(index) + 2;
            return (
              rectangle(
                left,
                y,
                step - 4,
                33,
                fill,
                5,
                outline ? `stroke="${outline}" stroke-width="2.5"` : '',
              ) +
              text(center(index), y + 13, value, {
                size: 11,
                fill: foreground,
                anchor: 'middle',
                weight: 700,
              }) +
              text(center(index), y + 27, direction, {
                size: 10,
                fill: foreground,
                anchor: 'middle',
              })
            );
          })
          .join('');
        return label('Wiatr / porywy', y + 13, 'km/h · kierunek z') + values;
      }
      return (
        (row < 3
          ? text(72, y + 18, strip.name, { size: 15, weight: 700 })
          : label(strip.name, y + 18)) +
        hours
          .map((hour, index) => {
            const value = strip.value(hour);
            if (!Number.isFinite(value))
              return cell(index, y, 29, '–', palette.panel, palette.muted);
            const { fill, foreground } = valueColors(
              strip.hue,
              value / strip.scale,
              strip.saturation,
            );
            const caption =
              strip.scale === 5
                ? `${value}/5`
                : strip.brightness && value > 0 && value < 1
                  ? '<1%'
                  : `${Math.round(value)}%`;
            return cell(index, y, 29, caption, fill, foreground);
          })
          .join('')
      );
    })
    .join('');

  const windows = forecast.observingWindows;
  const preview = windows
    ? {
        ...windows,
        note: !windows.weatherAvailable
          ? 'Brak wystarczających danych pogodowych do oceny okien.'
          : windows.moonWarning
            ? 'Blask Księżyca może utrudniać obserwacje słabych obiektów.'
            : '',
        moonEmpty: windows.illumination < 3 ? 'Nów · brak okna do obserwacji tarczy' : undefined,
      }
    : forecast.observingPreview;
  const panel = preview
    ? observingPanel(
        preview,
        firstSlot,
        lastSlot,
        x,
        619 + weatherOffset,
        chartPlotRight,
        continuous,
        ruler,
      )
    : null;
  const chartBottom = panel?.bottom ?? weatherBottom;
  const dateDividers = dates
    .slice(1)
    .map(({ index }) => line(x(index), dateBandTop, x(index), chartBottom, palette.dayDivider, 3))
    .join('');
  const extraHeight = weatherOffset + (panel?.offset ?? 0);
  const chartHeight = height + extraHeight;
  const chartWidth = chartPlotRight + 32;
  const stamp = (milliseconds) =>
    `${dateLabel(milliseconds / 1000)} o ${timeLabel(milliseconds / 1000)}`;
  const timestamps = [
    Number.isFinite(forecast.chartUpdatedAt) ? `Wykres z ${stamp(forecast.chartUpdatedAt)}` : '',
    Number.isFinite(forecast.forecastFetchedAt)
      ? `Dane Open-Meteo pobrano · ${stamp(forecast.forecastFetchedAt)}${forecast.forecastStale ? ' · ostatnia zapisana prognoza' : ''}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const scorePanel = `
    ${rectangle(32, 619, plotRight - 32, 125, palette.panel, 11)}
    ${text(48, 653, 'Ocena obserwacji', { weight: 700, size: 14 })}
    ${scoreLegend}
    ${line(48, 671, plotRight - 16, 671)}
    ${sunIcon(59, 690, 0.75)}
    ${text(76, 694, 'Dzień', { size: 13 })}
    ${rectangle(201, 680, 22, 20, palette.score[0], 5)}
    ${text(212, 694, '–', { size: 13, weight: 700, anchor: 'middle' })}
    ${text(232, 694, 'Brak danych', { size: 13 })}
    ${rectangle(370, 680, 22, 20, palette.score[0], 5)}
    ${text(381, 694, '?', { size: 13, weight: 700, anchor: 'middle' })}
    ${text(401, 694, 'Rozbieżność modeli', { size: 13 })}
    ${showCurrentHour ? rectangle(581, 680, 22, 20, palette.currentHour, 5) + text(613, 694, 'Bieżąca godzina', { size: 13 }) : ''}
    ${text(plotRight - 19, 694, '1 kolumna = 1 godzina', { size: 13, fill: palette.muted, anchor: 'end' })}
    ${text(48, 722, 'Opad · wskaźnik z prognoz', { size: 12, fill: palette.muted })}
    ${showWind ? text(48, 736, 'Wiatr · obramowanie ocenia warunki', { size: 11, fill: palette.muted }) : ''}
    ${text(305, 722, 'Stabilność obrazu · 5/5 to najmniejsze rozmycie', { size: 12, fill: palette.muted })}
    ${text(305, 736, 'Ciemniejsza komórka = większa wartość', { size: 11, fill: palette.muted })}
    ${text(655, 722, 'Blask Księżyca · szacunek jasności z kąta fazowego', { size: 12, fill: palette.muted })}
    ${text(655, 736, 'Krisciunas–Schaefer · 100% = pełnia · – pod horyzontem lub brak danych', { size: 11, fill: palette.muted })}
    <g>
      <title>${escape(forecast.regionalPreview ? 'Open-Meteo Best Match' : `Modele w konfiguracji Open-Meteo: ${MODELS.join(', ')}`)}</title>
      <text x="32" y="763" font-size="10" fill="${palette.muted}">${sourcesLine}</text>
    </g>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${chartWidth}" height="${chartHeight}" viewBox="0 0 ${chartWidth} ${chartHeight}" role="img" aria-labelledby="chart-title chart-desc">
  <title id="chart-title">${escape(`Prognoza obserwacyjna · ${forecast.place}`)}</title>
  <desc id="chart-desc">${escape(`${windowTitle}: ${bestRange}. ${nightRange}.`)}</desc>
  <defs>
    <linearGradient id="cloud-altitude" x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox">
      ${cloudLayers.map(({ hue, saturation }, index) => `<stop offset="${index / 2}" stop-color="hsl(${hue}, ${saturation * 100}%, 54%)"/>`).join('')}
    </linearGradient>
    <linearGradient id="temperature-fill" gradientUnits="userSpaceOnUse" x1="0" x2="0"
      y1="${temperatureY(22)}" y2="${temperatureY(-12)}">
      ${temperatureStops.map(([degrees, color]) => `<stop offset="${(22 - degrees) / 34}" stop-color="${color}" />`).join('')}
    </linearGradient>
    <clipPath id="temperature-panel">
      ${rectangle(plotLeft, 252, chartPlotRight - plotLeft, temperatureBottom - 252, 'white', 8)}
    </clipPath>
  </defs>
  <g font-family="Liberation Sans" font-weight="400">
    ${rectangle(0, 0, chartWidth, chartHeight, palette.background)}
    ${text(32, 34, 'PTMA SZCZECIN', { size: 13, weight: 700, fill: palette.accent })}
    ${text(32, 74, `Niebo · ${forecast.place}`, { size: 32, weight: 700 })}
    ${text(32, 103, nightRange, { size: 15, fill: palette.muted })}
    ${rectangle(plotRight - 228, 24, 228, 90, '#15332d', 11)}
    ${text(plotRight - 212, 51, windowTitle, { size: 12, weight: 700, fill: palette.accent })}
    ${text(plotRight - 212, 82, bestRange, { size: best ? 25 : 19, weight: 700 })}
    ${best ? text(plotRight - 212, 103, alert ? `${best.length} godz.` : `Ocena ${best.score}/5`, { size: 12, fill: palette.accent }) : nextNightLine ? text(plotRight - 212, 103, nextNightLine, { size: 12, fill: palette.accent }) : ''}
    ${timestamps ? text(32, 127, timestamps, { size: 13, fill: palette.muted }) : ''}
    ${forecast.sample ? text(32, 140, 'Dane przykładowe · nie jest to aktualna prognoza', { size: 13, fill: palette.muted }) : ''}
    ${rectangle(plotLeft, 252, chartPlotRight - plotLeft, 88, palette.panel, 8)}
    ${ruler(dateBandTop)}
    ${label('Obserwacje', 221, 'ocena 1–5')}
    ${scores}
    ${bestOutline}
    ${label('Temperatura', 284, '°C')}
    <g clip-path="url(#temperature-panel)">
      ${temperaturePaths.map(({ area }) => `<path d="${area}" fill="url(#temperature-fill)" fill-opacity="0.84" />`).join('')}
      <path d="M ${plotLeft} ${temperatureY(0)} H ${chartPlotRight}" stroke="#d7efff" stroke-opacity="0.65" stroke-dasharray="4 5" />
      ${temperaturePaths.map(({ trace }) => `<path d="${trace}" fill="none" stroke="${palette.temperature}" stroke-width="2.5" stroke-linejoin="round" />`).join('')}
    </g>
    ${continuous ? '' : text(plotLeft - 8, temperatureY(0) + 4, '0 °C', { size: 12, fill: palette.muted, anchor: 'end' })}
    ${temperatureValues}
    ${text(32, 352, 'WARSTWY CHMUR', { size: 10, weight: 700, fill: palette.muted })}
    ${rectangle(cloudPanel.x, cloudPanel.y, cloudPanel.width, cloudPanel.height, cloudPanel.fill, cloudPanel.radius)}
    ${rectangle(cloudRail.x, cloudRail.y, cloudRail.width, cloudRail.height, 'url(#cloud-altitude)', cloudRail.radius)}
    <g stroke="#1b2b45" stroke-width="1.5">
      ${cloudLayers.map(({ hue, saturation }, index) => `<circle cx="46.5" cy="${cloudMarkerY(index)}" r="4" fill="hsl(${hue}, ${saturation * 100}%, 76%)"/>`).join('')}
    </g>
    <path d="M54 372h9m-9 39h9m-9 39h9" stroke="#617c9f" stroke-width="1" />
    ${strips}
    ${panel?.markup ?? ''}
    ${dateDividers}
    ${showCurrentHour ? rectangle(x(currentHour) + 1, dateBandTop, step - 2, chartBottom - dateBandTop, 'none', 5, `stroke="${palette.currentHour}" stroke-width="1.5"`) : ''}
    ${continuous ? '' : `<g transform="translate(0 ${extraHeight})">${scorePanel}</g>`}
  </g>
</svg>\n`;
  return {
    svg,
    panel,
    scorePanel,
    labelBands: [
      [200, 247],
      [248, 344],
      [344, 357],
      ...cloudLayers.map((_, index) => {
        const top = stripTop(index);
        return [top, top + 29, 66, cloudPanel.x + cloudPanel.width];
      }),
      ...weatherStrips.slice(3).map((_, index) => {
        const top = stripTop(index + 3);
        return [top, top + 33];
      }),
      ...(panel?.labelBands ?? []),
    ],
    cloudColors: cloudLayers.map(({ hue, saturation }) => ({
      track: `hsl(${hue}, ${saturation * 100}%, 54%)`,
      marker: `hsl(${hue}, ${saturation * 100}%, 76%)`,
    })),
    zeroReferenceY: temperatureY(0) + 4 - dateBandTop,
    plot: {
      x: plotLeft,
      y: dateBandTop,
      width: chartPlotRight - plotLeft,
      height: (panel?.bottom ?? weatherBottom + 1) - dateBandTop,
    },
  };
}

export function renderSkyChart(forecast, now = new Date(), alert = null) {
  return buildSkyChart(forecast, now, alert).svg;
}

async function renderSkySvg(svg) {
  const { Resvg } = await import('@resvg/resvg-js');
  const fontFiles = ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf'].map((name) => {
    const path = fileURLToPath(new URL(`./fonts/${name}`, import.meta.url));
    accessSync(path, constants.R_OK);
    return path;
  });
  return new Resvg(svg, {
    font: { fontFiles, loadSystemFonts: false, defaultFontFamily: 'Liberation Sans' },
  }).render();
}

export async function rasterizeSkyChart(svg) {
  return (await renderSkySvg(svg)).asPng();
}

export async function renderSkyChartPng(forecast, now, alert) {
  const chart = { ...forecast, chartUpdatedAt: forecast.chartUpdatedAt ?? Date.now() };
  return rasterizeSkyChart(renderSkyChart(chart, now, alert));
}

export async function renderSkyTimelinePng(forecast, now) {
  const duration = (forecast.hours.at(-1)?.time - forecast.chartStart) / hourSeconds + 1;
  // Up to 16 forecast days plus the previous evening.
  if (!Number.isInteger(duration) || duration < 1 || duration > 17 * displayedHours)
    throw new Error('Invalid forecast timeline.');

  const { svg, panel, scorePanel, plot, labelBands, cloudColors, zeroReferenceY } = buildSkyChart(
    forecast,
    now,
    null,
    duration,
    true,
  );
  const svgContents = svg.slice(svg.indexOf('>') + 1);
  const region = (x, y, w, h) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">${svgContents}`;
  const scoreTop = panel ? 59 : 0;
  const legendHeight = scoreTop + 155;
  const background = rectangle(0, 0, width, legendHeight, palette.background);
  const legend = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${legendHeight}" viewBox="0 0 ${width} ${legendHeight}">
    <g font-family="Liberation Sans">
      ${background}
      ${panel ? rectangle(32, 0, plotRight - 32, 50, palette.panel, 11) + panel.legend : ''}
      <g transform="translate(0 ${scoreTop - 619})">${scorePanel}</g>
    </g>
  </svg>`;
  const [labelImage, timeline, legends] = await Promise.all([
    renderSkySvg(region(0, plot.y, plot.x, plot.height)),
    rasterizeSkyChart(region(plot.x, plot.y, plot.width, plot.height)),
    rasterizeSkyChart(legend),
  ]);
  const pixels = labelImage.pixels;
  const sidebarBands = labelBands
    .map(([start, end, left = 0, right = plot.x]) => {
      const top = start - plot.y;
      const bottom = end - plot.y;
      let inkLeft = right;
      let inkRight = left;
      let inkTop = bottom;
      let inkBottom = top;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const pixel = (y * labelImage.width + x) * 4;
          const isInk = pixels[pixel] > 65 || pixels[pixel + 1] > 75 || pixels[pixel + 2] > 86;
          if (isInk) {
            inkLeft = Math.min(inkLeft, x);
            inkRight = Math.max(inkRight, x + 1);
            inkTop = Math.min(inkTop, y);
            inkBottom = Math.max(inkBottom, y + 1);
          }
        }
      }
      if (inkRight <= inkLeft) return null;
      const paddedLeft = Math.max(left, inkLeft - 1);
      return {
        top,
        bottom,
        inkTop: Math.max(top, inkTop - 1),
        inkBottom: Math.min(bottom, inkBottom + 1),
        inkLeft: paddedLeft,
        inkWidth: Math.min(right, inkRight + 2) - paddedLeft,
        right,
      };
    })
    .filter(Boolean);
  return {
    labels: labelImage.asPng(),
    timeline,
    legends,
    sidebarBands,
    sidebarPanels: [cloudPanel, panel?.backdrop].filter(Boolean).map((panel) => ({
      ...panel,
      y: panel.y - plot.y,
      width: Math.min(panel.width, plot.x - panel.x),
    })),
    cloudAltitude: {
      ...cloudRail,
      y: cloudRail.y - plot.y,
      colors: cloudColors.map(({ track }) => track),
      markers: cloudColors.map(({ marker }, index) => ({
        y: cloudMarkerY(index) - plot.y,
        color: marker,
      })),
    },
    zeroReferenceY,
    moonDetailX: observingLabelLeft,
    moonDetailBaseline: panel ? panel.moonDetailBaseline - plot.y : null,
    hourRulers: [dateBandTop, panel?.rulerTop]
      .filter(Number.isFinite)
      .map((top) => top + dateBandHeight - plot.y),
  };
}
