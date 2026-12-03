import { observingIcon } from './observingIcons.js';
import { accessSync, constants } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { forecastCredits } from '../../weather/forecastCredits.js';
import { bestWindow, MODELS } from '../../weather/nightForecast.js';

const zone = 'Europe/Warsaw';
const clock = new Intl.DateTimeFormat('pl-PL', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const day = new Intl.DateTimeFormat('pl-PL', { timeZone: zone, day: 'numeric', month: 'long' });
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
  dayDivider: '#8198ba',
  temperature: '#ffcb82',
  score: ['#27334a', '#b74958', '#d97565', '#edbf69', '#77d4b8', '#b6ee9b'],
};

const width = 1080;
const height = 778;
const plotLeft = 175;
const plotRight = width - 32;
const hourSeconds = 3600;
const displayedHours = 24;
const alertContextHours = 2;

function rectangle(x, y, w, h, fill, radius = 0, attributes = '') {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" ${attributes}/>`;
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

function sunIcon(x, y, scale = 1) {
  return `<g transform="translate(${x} ${y}) scale(${scale})" role="img" aria-label="Dzień">
    <circle r="4.25" fill="#ffdb83" />
    <path d="M 0 -7 V -10 M 0 7 V 10 M -7 0 H -10 M 7 0 H 10
      M -5 -5 L -7 -7 M 5 -5 L 7 -7 M -5 5 L -7 7 M 5 5 L 7 7"
      stroke="#ffdb83" stroke-width="1.5" stroke-linecap="round" />
  </g>`;
}

function observingPanel(preview, firstSlot, lastSlot, x) {
  const panelTop = 619;
  const rowTop = panelTop + 72;
  const rowHeight = 32;
  const inRange = (window) => window.start < lastSlot && window.end > firstSlot;
  const visiblePlanets = preview.planets.filter((planet) => planet.windows.some(inRange));
  const solar = preview.solar?.filter(inRange) ?? [];
  const rows = [
    { label: 'Księżyc', icon: preview.phaseIcon, windows: preview.moon, empty: preview.moonEmpty },
    ...(solar.length ? [{ label: 'Słońce', icon: 'sun', windows: solar }] : []),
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
  const offset = 147 + rows.length * rowHeight;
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
        text(74, y + 18, row.label, { size: 13, weight: 700 }) +
        rectangle(plotLeft, y, plotRight - plotLeft, 26, palette.background, 5) +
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
  const timeTicks = Array.from({ length: (lastSlot - firstSlot) / hourSeconds }, (_, index) =>
    index % 3 === 0
      ? text(x(index + 0.5), rowTop - 8, timeLabel(firstSlot + index * hourSeconds).slice(0, 2), {
          size: 11,
          fill: palette.muted,
          anchor: 'middle',
        })
      : '',
  ).join('');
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
  return {
    offset,
    markup:
      rectangle(32, panelTop, plotRight - 32, offset - 10, palette.panel, 11) +
      text(48, panelTop + 24, 'Co obserwować', { size: 17, weight: 700 }) +
      text(48, panelTop + 44, preview.note, {
        size: 13,
        fill: preview.moonWarning ? '#edbf69' : palette.muted,
      }) +
      timeTicks +
      bars +
      legend +
      stateLegend +
      (solar.length
        ? text(plotRight - 16, legendY + 25, 'Słońce · filtr słoneczny na przodzie optyki', {
            size: 12,
            fill: '#ffdb83',
            anchor: 'end',
          })
        : ''),
  };
}

export function renderSkyChart(forecast, now = new Date(), alert = null) {
  const savedHours = new Map(forecast.hours.map((hour) => [hour.time, hour]));
  const rolling = forecast.chartStart != null;
  const forecastStart =
    forecast.chartStart ?? Math.floor(forecast.start / hourSeconds) * hourSeconds;
  const forecastEnd = forecastStart + displayedHours * hourSeconds;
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
  const best = alert ?? bestWindow(hours);
  const step = (plotRight - plotLeft) / hours.length;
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
      : `24 godziny od zachodu · ${dateLabel(forecast.start)} ${timeLabel(forecast.start)} · Wschód ${timeLabel(forecast.end)}`;
  const bestRange = alert
    ? timeRange(alert.start, alert.end)
    : best
      ? timeRange(
          rolling ? best.start : Math.max(best.start, forecast.start),
          rolling ? best.end : Math.min(best.end, forecast.end),
        )
      : 'Brak dobrego okna';

  const label = (name, y, detail) =>
    text(32, y, name, { size: 15, weight: 700 }) +
    (detail ? text(32, y + 17, detail, { size: 12, fill: palette.muted }) : '');

  const cell = (index, y, cellHeight, caption, fill, foreground = palette.text) =>
    rectangle(x(index) + 2, y, step - 4, cellHeight, fill, 5) +
    text(center(index), y + cellHeight / 2 + 5, caption, {
      anchor: 'middle',
      fill: foreground,
      size: cellHeight > 30 ? 18 : 13,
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

  const hourLabels = hours
    .map((hour, index) =>
      text(center(index), 190, timeLabel(hour.time).slice(0, 2), {
        anchor: 'middle',
        size: 14,
        weight: 700,
        fill: index === currentHour ? palette.background : palette.muted,
      }),
    )
    .join('');
  const dateDividers = hours
    .map((hour, index) => {
      if (index === 0 || dateLabel(hour.time) === dateLabel(hours[index - 1].time)) return '';
      return (
        line(x(index), 173, x(index), 607, palette.dayDivider, 2) +
        text(x(index) + 7, 167, dateLabel(hour.time), { size: 12, weight: 700 })
      );
    })
    .join('');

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
    if (index === hours.length - 1) run.push([plotRight, y]);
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
    `${MODELS.length} modeli Open-Meteo`,
    escape(processing),
  ].join(' · ');

  const strips = [
    { name: 'Chmury niskie', value: (hour) => hour.layers?.[0], scale: 100, hue: 216 },
    { name: 'Chmury średnie', value: (hour) => hour.layers?.[1], scale: 100, hue: 216 },
    { name: 'Chmury wysokie', value: (hour) => hour.layers?.[2], scale: 100, hue: 216 },
    {
      name: 'Ryzyko opadu (%)',
      value: (hour) => Math.round(hour.rainShare * 100),
      scale: 100,
      hue: 191,
    },
    { name: 'Stabilność obrazu', value: (hour) => hour.seeing, scale: 5, hue: 163 },
    { name: 'Blask Księżyca', value: (hour) => hour.moonlight, scale: 100, hue: 266 },
  ]
    .map((strip, row) => {
      const y = 357 + row * 39 + (row > 2 ? 13 : 0);
      return (
        label(strip.name, y + 18) +
        hours
          .map((hour, index) => {
            const value = strip.value(hour);
            if (!Number.isFinite(value))
              return cell(index, y, 29, '–', palette.panel, palette.muted);
            const stronger = value / strip.scale;
            const fill = `hsl(${strip.hue}, 48%, ${17 + stronger * 41}%)`;
            const caption = strip.scale === 5 ? `${value}/5` : `${value}%`;
            return cell(
              index,
              y,
              29,
              caption,
              fill,
              stronger > 0.78 ? palette.background : palette.text,
            );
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
          : `Tarcza Księżyca: ${windows.illumination}%${windows.moonWarning ? ' · Blask nad horyzontem może utrudniać obserwacje słabych obiektów.' : ''}`,
        moonEmpty: windows.illumination < 3 ? 'Nów · brak okna do obserwacji tarczy' : undefined,
      }
    : forecast.observingPreview;
  const panel = preview ? observingPanel(preview, firstSlot, lastSlot, x) : null;
  const extraHeight = panel?.offset ?? 0;
  const chartHeight = height + extraHeight;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${chartHeight}" viewBox="0 0 ${width} ${chartHeight}" role="img" aria-labelledby="chart-title chart-desc">
  <title id="chart-title">${escape(`Prognoza obserwacyjna · ${forecast.place}`)}</title>
  <desc id="chart-desc">${escape(`${windowTitle}: ${bestRange}. ${nightRange}.`)}</desc>
  <defs>
    <linearGradient id="temperature-fill" gradientUnits="userSpaceOnUse" x1="0" x2="0"
      y1="${temperatureY(22)}" y2="${temperatureY(-12)}">
      ${temperatureStops.map(([degrees, color]) => `<stop offset="${(22 - degrees) / 34}" stop-color="${color}" />`).join('')}
    </linearGradient>
    <clipPath id="temperature-panel">
      ${rectangle(plotLeft, 252, plotRight - plotLeft, temperatureBottom - 252, 'white', 8)}
    </clipPath>
  </defs>
  <g font-family="Liberation Sans" font-weight="400">
    ${rectangle(0, 0, width, chartHeight, palette.background)}
    ${text(32, 34, 'PTMA SZCZECIN', { size: 13, weight: 700, fill: palette.accent })}
    ${text(32, 74, `Niebo · ${forecast.place}`, { size: 32, weight: 700 })}
    ${text(32, 103, nightRange, { size: 15, fill: palette.muted })}
    ${rectangle(plotRight - 228, 24, 228, 90, '#15332d', 11)}
    ${text(plotRight - 212, 51, windowTitle, { size: 12, weight: 700, fill: palette.accent })}
    ${text(plotRight - 212, 82, bestRange, { size: best ? 25 : 19, weight: 700 })}
    ${best ? text(plotRight - 212, 103, alert ? `${best.length} godz.` : `Ocena ${best.score}/5`, { size: 12, fill: palette.accent }) : ''}
    ${
      Number.isFinite(forecast.forecastFetchedAt)
        ? text(
            32,
            127,
            `Dane Open-Meteo pobrano · ${dateLabel(forecast.forecastFetchedAt / 1000)} o ${timeLabel(forecast.forecastFetchedAt / 1000)}${forecast.forecastStale ? ' · ostatnia zapisana prognoza' : ''}`,
            { size: 13, fill: palette.muted },
          )
        : ''
    }
    ${forecast.sample ? text(32, 140, 'Dane przykładowe · nie jest to aktualna prognoza', { size: 13, fill: palette.muted }) : ''}
    ${rectangle(plotLeft, 252, plotRight - plotLeft, 88, palette.panel, 8)}
    ${showCurrentHour ? rectangle(x(currentHour) + 1, 174, step - 2, 23, palette.currentHour, 5) : ''}
    ${hourLabels}
    ${label('Obserwacje', 221, 'ocena 1–5')}
    ${scores}
    ${bestOutline}
    ${label('Temperatura', 284, '°C')}
    <g clip-path="url(#temperature-panel)">
      ${temperaturePaths.map(({ area }) => `<path d="${area}" fill="url(#temperature-fill)" fill-opacity="0.84" />`).join('')}
      <path d="M ${plotLeft} ${temperatureY(0)} H ${plotRight}" stroke="#d7efff" stroke-opacity="0.65" stroke-dasharray="4 5" />
      ${temperaturePaths.map(({ trace }) => `<path d="${trace}" fill="none" stroke="${palette.temperature}" stroke-width="2.5" stroke-linejoin="round" />`).join('')}
    </g>
    ${text(plotLeft - 8, temperatureY(0) + 4, '0 °C', { size: 12, fill: palette.muted, anchor: 'end' })}
    ${temperatureValues}
    ${strips}
    ${dateDividers}
    ${showCurrentHour ? rectangle(x(currentHour) + 1, 175, step - 2, 432, 'none', 5, `stroke="${palette.currentHour}" stroke-width="1.5"`) : ''}
    ${panel?.markup ?? ''}
    <g transform="translate(0 ${extraHeight})">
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
    ${text(305, 722, 'Stabilność obrazu · 5/5 to najmniejsze rozmycie', { size: 12, fill: palette.muted })}
    ${text(655, 722, 'Blask Księżyca · oświetlona część tarczy nad horyzontem', { size: 12, fill: palette.muted })}
    <g>
      <title>${escape(`Modele w konfiguracji Open-Meteo: ${MODELS.join(', ')}`)}</title>
      <text x="32" y="763" font-size="10" fill="${palette.muted}">${sourcesLine}</text>
    </g>
    </g>
  </g>
</svg>\n`;
}

export async function renderSkyChartPng(forecast, now, alert) {
  const { Resvg } = await import('@resvg/resvg-js');
  const fontFiles = ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf'].map((name) => {
    const path = fileURLToPath(new URL(`./fonts/${name}`, import.meta.url));
    accessSync(path, constants.R_OK);
    return path;
  });
  return new Resvg(renderSkyChart(forecast, now, alert), {
    font: { fontFiles, loadSystemFonts: false, defaultFontFamily: 'Liberation Sans' },
  })
    .render()
    .asPng();
}
