import { nightLabel, nightTiming } from '../../weather/nightLabel.js';
import { PNG } from 'pngjs';
import { rasterizeSkyChart, sunIcon } from './skyChart.js';

const width = 1280;
const background = '#0c1323';
const panel = '#131f31';
const line = '#2c3c53';
const muted = '#aebed4';
const ink = '#eef4fc';
const accent = '#a5eac9';

const escape = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const rect = (x, y, w, h, fill, r = 0, stroke = 'none') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" rx="${r}" stroke="${stroke}"/>`;
const label = (x, y, value, size, fill = ink, weight = 400, anchor = 'start') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}">${escape(value)}</text>`;
const circle = (x, y, radius, fill, stroke = 'none', strokeWidth = 1) =>
  `<circle cx="${x}" cy="${y}" r="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`;
const mercator = ([lon, lat]) => [
  lon,
  (-Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI,
];

function insideMap(plot, x, y, padding = 0) {
  return Math.hypot(x - plot.cx, y - plot.cy) <= plot.radius - padding;
}

function projectSites(sites, center, plot) {
  const points = [center, ...sites].map(({ lon, lat }) => mercator([lon, lat]));
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
  const extent = Math.max(0.325, ...points.map(([x, y]) => Math.hypot(x - midX, y - midY)));
  const scale = (plot.radius - 42) / extent;
  return (coordinate) => {
    const [x, y] = mercator(coordinate);
    return [Math.round(plot.cx + (x - midX) * scale), Math.round(plot.cy + (y - midY) * scale)];
  };
}

function numberedPins(sites, colors, project, plot, reserved) {
  const anchors = sites.map((site) => project([site.lon, site.lat]));
  const placed = [];
  const leaders = [];
  const pins = [];
  for (const [index, site] of sites.entries()) {
    const [px, py] = anchors[index];
    let position;
    for (const radius of [0, 27, 45, 68]) {
      for (let step = 0; step < (radius ? 12 : 1); step++) {
        const angle = (step * Math.PI) / 6;
        const x = Math.round(px + radius * Math.cos(angle));
        const y = Math.round(py + radius * Math.sin(angle));
        const inside = insideMap(plot, x, y, 17);
        const overCity =
          x + 17 > reserved.x &&
          x - 17 < reserved.x + reserved.w &&
          y + 17 > reserved.y &&
          y - 17 < reserved.y + reserved.h;
        const overPin = placed.some(([otherX, otherY]) => Math.hypot(x - otherX, y - otherY) < 34);
        const overAnchor = anchors.some(
          ([otherX, otherY], other) => other !== index && Math.hypot(x - otherX, y - otherY) < 17,
        );
        if (inside && !overCity && !overPin && !overAnchor) {
          position = [x, y];
          break;
        }
      }
      if (position) break;
    }
    const [x, y] = position ?? [px, py];
    placed.push([x, y]);
    const color = colors[site.summary.score ?? 0];
    const numberInk = site.summary.score > 1 ? background : ink;
    if (x !== px || y !== py) {
      leaders.push(
        `<path d="M${px} ${py}L${x} ${y}" stroke="#c4d2e7" stroke-width="1.5"/>`,
        circle(px, py, 3, color, background),
      );
    }
    pins.push(
      circle(x, y, 14, color, background, 2),
      label(x, y + 6, site.number, 17, numberInk, 700, 'middle'),
    );
  }
  return [...leaders, ...pins].join('');
}

function lightImage(light, project, plot) {
  const { west, north, east, south } = light.bounds;
  const [x, y] = project([west, north]);
  const [right, bottom] = project([east, south]);
  const source = PNG.sync.read(light.image);
  const scaleX = (right - x) / source.width;
  const scaleY = (bottom - y) / source.height;
  const left = Math.max(0, Math.floor((plot.x - x) / scaleX));
  const top = Math.max(0, Math.floor((plot.y - y) / scaleY));
  const endX = Math.min(source.width, Math.ceil((plot.x + plot.w - x) / scaleX));
  const endY = Math.min(source.height, Math.ceil((plot.y + plot.h - y) / scaleY));
  if (endX <= left || endY <= top) return '';
  const crop = new PNG({ width: endX - left, height: endY - top });
  PNG.bitblt(source, crop, left, top, crop.width, crop.height, 0, 0);
  for (let alpha = 3; alpha < crop.data.length; alpha += 4) {
    crop.data[alpha] = Math.round(crop.data[alpha] * 0.32);
  }
  const encoded = PNG.sync.write(crop).toString('base64');
  return `<image x="${x + left * scaleX}" y="${y + top * scaleY}" width="${crop.width * scaleX}" height="${crop.height * scaleY}" preserveAspectRatio="none" href="data:image/png;base64,${encoded}"/>`;
}

function geometryPath({ type, coordinates }, project) {
  const polygon = type === 'Polygon' || type === 'MultiPolygon';
  const parts =
    type === 'MultiPolygon'
      ? coordinates.flat()
      : type === 'LineString'
        ? [coordinates]
        : coordinates;
  return parts
    .map(
      (part) =>
        'M' + part.map((point) => project(point).join(',')).join('L') + (polygon ? 'Z' : ''),
    )
    .join('');
}

function mapCities(places, project, plot, reserved, sites) {
  const occupied = [
    reserved,
    ...sites.map(({ lon, lat }) => {
      const [x, y] = project([lon, lat]);
      return { x: x - 30, y: y - 25, w: 60, h: 50 };
    }),
  ];
  const labels = [];
  for (const { name, coordinates } of places) {
    if (name === 'Szczecin') continue;
    const [x, y] = project(coordinates);
    const box = { x: x - 4, y: y - 14, w: name.length * 8 + 14, h: 24 };
    if (
      ![box.x, box.x + box.w].every((x) =>
        [box.y, box.y + box.h].every((y) => insideMap(plot, x, y, 7)),
      ) ||
      occupied.some(
        (other) =>
          box.x < other.x + other.w &&
          box.x + box.w > other.x &&
          box.y < other.y + other.h &&
          box.y + box.h > other.y,
      )
    )
      continue;
    occupied.push(box);
    labels.push(circle(x, y, 2, muted), label(x + 6, y + 5, name, 15, muted, 700));
    if (labels.length >= 12) break;
  }
  return labels.join('');
}

/** "Noc 8/9 grudnia", the same night as the Szczecin forecast card. */
export function nightTitle(data) {
  return Number.isFinite(data.nightStart)
    ? `Noc ${nightLabel(data.nightStart, data.nightEnd)}`
    : 'Nadchodząca noc';
}

function nightSubtitle(data) {
  if (!Number.isFinite(data.nightStart)) return `${data.night} · czas lokalny`;
  const timing = nightTiming(data.nightStart, data.nightEnd, data.clock ?? Date.now());
  return `${timing[0].toUpperCase()}${timing.slice(1)} · czas lokalny`;
}

export async function renderObservingMapCard(data, light = null, streets = null) {
  const contentTop = 117;
  const rowTop = 171;
  const rowHeight = 48;
  const contentBottom = Math.max(415, rowTop + data.sites.length * rowHeight + 15);
  const height = contentBottom + 109;
  const diameter = Math.min(570, contentBottom - 179);
  const plot = {
    x: 368 - diameter / 2,
    y: 163,
    w: diameter,
    h: diameter,
    cx: 368,
    cy: 163 + diameter / 2,
    radius: diameter / 2,
  };
  const project = projectSites(data.sites, data.center, plot);
  const [cityX, cityY] = project([data.center.lon, data.center.lat]);
  const city = { x: cityX - 6, y: cityY - 17, w: 93, h: 33 };
  const lands = data.base.features
    .map(
      ({ geometry }) =>
        `<path d="${geometryPath(geometry, project)}" fill="#24354a" fill-rule="evenodd" stroke="#7990aa" stroke-width="1.5"/>`,
    )
    .join('');
  const water =
    streets?.water
      .map(
        (geometry) =>
          `<path d="${geometryPath(geometry, project)}" fill="#152639" fill-rule="evenodd"/>`,
      )
      .join('') ?? '';
  const roads =
    streets?.roads
      .map(
        (geometry) =>
          `<path d="${geometryPath(geometry, project)}" fill="none" stroke="#8091a6" stroke-opacity=".50" stroke-width="1.25"/>`,
      )
      .join('') ?? '';
  const areas = data.regions
    .map(
      ({ geometry, siteArea, summary }) =>
        `<path d="${geometryPath(geometry, project)}" fill="none" stroke="${data.scoreColors[summary.score ?? 0]}" stroke-opacity="${siteArea ? 1 : 0.8}" stroke-width="${siteArea ? 2.8 : 2}" ${siteArea ? '' : 'stroke-dasharray="5 4"'}/>`,
    )
    .join('');
  const lighting = light ? lightImage(light, project, plot) : '';
  const ratingLegend = data.scoreColors
    .slice(1)
    .map((color, index) => {
      const x = 172 + index * 56;
      return (
        rect(x, contentBottom + 22, 17, 3, color, 1) +
        label(x + 24, contentBottom + 30, index + 1, 16, ink, 700)
      );
    })
    .join('');
  const rows = data.sites
    .map((site, index) => {
      const y = rowTop + index * rowHeight;
      const best = site.summary.type === 'window';
      const scoreColor = data.scoreColors[site.summary.score ?? 0];
      const numberInk = site.summary.score > 1 ? background : ink;
      return (
        rect(733, y, 502, 1, line) +
        circle(752, y + 25, 13, scoreColor) +
        label(752, y + 31, site.number, 16, numberInk, 700, 'middle') +
        label(776, y + 32, site.name, site.name.length > 27 ? 19 : 23, ink, 700) +
        (best ? rect(1094, y + 8, 141, 33, '#19372f', 6) : '') +
        (site.summary.type === 'daylight'
          ? sunIcon(1164, y + 25)
          : label(1164, y + 32, site.summary.label, 22, best ? scoreColor : ink, 700, 'middle'))
      );
    })
    .join('');
  return rasterizeSkyChart(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>
      <clipPath id="local-map">${circle(plot.cx, plot.cy, plot.radius, '#fff')}</clipPath>
      <linearGradient id="light-scale">
        <stop stop-color="#34343a"/><stop offset=".2" stop-color="#244dba"/>
        <stop offset=".4" stop-color="#218732"/><stop offset=".6" stop-color="#d6a838"/>
        <stop offset=".8" stop-color="#e85839"/><stop offset="1" stop-color="#fff"/>
      </linearGradient>
    </defs>
    ${rect(0, 0, width, height, background)}
    <g font-family="Liberation Sans">
      ${label(28, 33, 'PTMA SZCZECIN', 16, accent, 700)}
      ${label(28, 77, nightTitle(data), 43, ink, 700)}
      ${label(30, 103, nightSubtitle(data), 21, muted)}
      ${label(1252, 67, data.sample ? 'Pogoda testowa' : 'Open-Meteo · ' + new Intl.DateTimeFormat('pl-PL', { timeZone: 'Europe/Warsaw', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(data.updated), 20, muted, 400, 'end')}
      ${rect(28, contentTop, 680, contentBottom - contentTop, panel, 14)}
      ${label(49, 153, 'Mapa stanowisk i obszarów', 23, ink, 700)}
      ${rect(719, contentTop, 533, contentBottom - contentTop, panel, 14)}
      ${label(735, 153, 'Stanowisko PTMA', 23, ink, 700)}
      ${label(1164, 153, 'Okno / ocena', 21, muted, 700, 'middle')}
      ${rows}
      <g clip-path="url(#local-map)">
        ${rect(plot.x, plot.y, plot.w, plot.h, '#17293c')}
        ${lands}${water}${lighting}${roads}${areas}
        ${mapCities(streets?.places ?? [], project, plot, city, data.sites)}
        ${circle(cityX, cityY, 3, ink, background, 1.5)}
        ${label(cityX + 9, cityY + 6, 'Szczecin', 17, ink, 700)}
        ${numberedPins(data.sites, data.scoreColors, project, plot, city)}
      </g>
      <circle cx="${plot.cx}" cy="${plot.cy}" r="${plot.radius}" fill="none" stroke="#90a5bd" stroke-width="1.5" stroke-dasharray="4 5"/>
      ${label(29, contentBottom + 31, 'Oceny obszarów', 18, muted)}${ratingLegend}
      ${
        light
          ? [
              label(724, contentBottom + 31, 'Jasność nieba', 18, muted),
              label(868, contentBottom + 31, 'ciemniej', 16, muted),
              rect(936, contentBottom + 19, 132, 11, 'url(#light-scale)', 5),
              label(1081, contentBottom + 31, 'jaśniej', 16, muted),
            ].join('')
          : ''
      }
      ${label(29, contentBottom + 57, 'Godziny · najlepsze dostępne okno (4–5/5)     /     Ocena · średnia z pozostałych godzin nocy', 19, muted)}
      ${data.sites.some(({ summary }) => summary.type === 'daylight') ? sunIcon(1010, contentBottom + 50, 0.8) + label(1028, contentBottom + 57, 'Po lokalnym wschodzie', 18, muted) : ''}
      ${label(29, contentBottom + 83, (data.sample ? '' : 'Open-Meteo · CC BY 4.0 · ') + (streets ? 'OpenFreeMap · © OpenMapTiles · © OpenStreetMap · ' : '') + 'Natural Earth' + (light ? ' · ' + light.credit : ''), 15, muted)}
    </g>
  </svg>`);
}
