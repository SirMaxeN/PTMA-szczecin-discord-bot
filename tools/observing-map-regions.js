import polygonClipping from 'polygon-clipping';
import {
  center,
  containsLocation,
  forecastGrid,
  siteFootprint,
  toKilometers,
} from '../src/activity/observingMap.js';

const { difference, intersection, union } = polygonClipping;
const omitted = new Set([
  '-225,150',
  '-225,75',
  '-225,-75',
  '-225,-150',
  '-150,-225',
  '-75,-225',
  '150,-225',
  '225,-150',
  '300,0',
  '-300,0',
  '-225,0',
  '0,-300',
]);
const regionalNames = {
  '-150,150': 'Ribnitz-Damgarten i okolice',
  '-75,150': 'Rugia',
  '150,150': 'Ustka i okolice',
  '225,150': 'Lębork i okolice',
  '-150,75': 'Rostock i okolice',
  '-75,75': 'Greifswald i okolice',
  '0,75': 'Wolin i Kamień Pomorski',
  '75,75': 'Kołobrzeg i okolice',
  '150,75': 'Koszalin i okolice',
  '225,75': 'Bytów i okolice',
  '-150,0': 'Parchim i okolice',
  '75,0': 'Łobez i Drawsko Pomorskie',
  '150,0': 'Szczecinek i okolice',
  '225,0': 'Chojnice i okolice',
  '-150,-75': 'Wittstock i okolice',
  '-75,-75': 'Eberswalde i okolice',
  '0,-75': 'Chojna i okolice',
  '75,-75': 'Gorzów Wielkopolski i okolice',
  '150,-75': 'Piła i okolice',
  '225,-75': 'Nakło nad Notecią i okolice',
  '-150,-150': 'Wittenberg i okolice',
  '-75,-150': 'Luckenwalde i okolice',
  '0,-150': 'Frankfurt nad Odrą i Słubice',
  '75,-150': 'Świebodzin i okolice',
  '150,-150': 'Poznań i okolice',
  '0,-225': 'Gubin i Guben',
  '75,-225': 'Zielona Góra i okolice',
};
const localGroups = {
  '0,0': {
    rows: [
      ['Nowe Warpno i okolice', 'Police i Trzebież', 'Goleniów i okolice'],
      ['Löcknitz i okolice', 'Szczecin', 'Stargard i Kobylanka'],
      ['Penkun i okolice', 'Gryfino i okolice', 'Pyrzyce i okolice'],
    ],
  },
  '-75,0': {
    rows: [['Friedland i okolice'], ['Strasburg (Uckermark) i okolice']],
  },
};

function landSample(region) {
  if (containsLocation(region.geometry, region)) return region;
  let widest = 0;
  let sample = null;
  for (const rings of region.geometry.coordinates) {
    const latitudes = rings[0].map((point) => point[1]);
    const middle = (Math.min(...latitudes) + Math.max(...latitudes)) / 2;
    const crossings = [];
    for (const ring of rings) {
      for (let index = 1; index < ring.length; index++) {
        const [x1, y1] = ring[index - 1];
        const [x2, y2] = ring[index];
        if (y1 > middle !== y2 > middle)
          crossings.push(x1 + ((x2 - x1) * (middle - y1)) / (y2 - y1));
      }
    }
    crossings.sort((left, right) => left - right);
    for (let index = 0; index + 1 < crossings.length; index += 2) {
      if (crossings[index + 1] - crossings[index] <= widest) continue;
      widest = crossings[index + 1] - crossings[index];
      sample = { lon: (crossings[index + 1] + crossings[index]) / 2, lat: middle };
    }
  }
  return sample ? { ...region, ...sample, xy: toKilometers(sample) } : null;
}

function subdivide(region, coverage, group) {
  const [outline] = region.geometry.coordinates;
  const columns = group.rows[0].length;
  const xs = outline.map(([x]) => x);
  const ys = outline.map(([, y]) => y);
  const west = Math.min(...xs);
  const north = Math.max(...ys);
  const dx = (Math.max(...xs) - west) / columns;
  const dy = (north - Math.min(...ys)) / group.rows.length;
  const area = intersection(region.geometry.coordinates, coverage);
  if (!area.length) return [];
  return group.rows.flatMap((row, rowIndex) =>
    row
      .map((name, columnIndex) => {
        const left = west + dx * columnIndex;
        const top = north - dy * rowIndex;
        const right = left + dx;
        const bottom = top - dy;
        const coordinates = intersection(area, [
          [
            [left, top],
            [right, top],
            [right, bottom],
            [left, bottom],
            [left, top],
          ],
        ]);
        if (!coordinates.length) return null;
        const point = name === 'Szczecin' ? center : { lon: left + dx / 2, lat: top - dy / 2 };
        return landSample({
          id: `${region.id}-${rowIndex}-${columnIndex}`,
          name,
          local: true,
          xy: toKilometers(point),
          ...point,
          geometry: { type: 'MultiPolygon', coordinates },
        });
      })
      .filter(Boolean),
  );
}

export function observingRegions(coverage) {
  const regions = forecastGrid(75).flatMap((region) => {
    const key = region.xy.join(',');
    if (omitted.has(key)) return [];
    if (localGroups[key]) return subdivide(region, coverage, localGroups[key]);
    const coordinates = intersection(region.geometry.coordinates, coverage);
    if (!coordinates.length) return [];
    const adjusted = landSample({
      ...region,
      name: regionalNames[key] ?? 'Okolice Szczecina',
      local: false,
      geometry: { type: 'MultiPolygon', coordinates },
    });
    return adjusted ? [adjusted] : [];
  });
  const greifswald = regions.find(({ id }) => id === 'region-75--75-75');
  const rugia = regions.find(({ id }) => id === 'region-75--75-150');
  if (!greifswald || !rugia) return regions;
  const coordinates = union(greifswald.geometry.coordinates, rugia.geometry.coordinates);
  return regions
    .filter((region) => region !== rugia)
    .map((region) =>
      region === greifswald
        ? { ...region, geometry: { type: 'MultiPolygon', coordinates } }
        : region,
    );
}

export function addSiteAreas(regions, sites) {
  const byId = new Map(regions.map((region) => [region.id, region]));
  const localSites = sites.filter((site) =>
    containsLocation(byId.get(site.regionId).geometry, site),
  );
  if (!localSites.length) return regions;
  const neighbors = localSites.map(toKilometers);
  const coverage = union(...regions.map(({ geometry }) => geometry.coordinates));
  const areaIds = new Map();
  const areas = localSites.flatMap((site, index) => {
    const xy = neighbors[index];
    const key = xy.join(',');
    if (areaIds.has(key)) {
      site.regionId = areaIds.get(key);
      return [];
    }
    const coordinates = intersection(coverage, siteFootprint(xy, neighbors, 8));
    if (!coordinates.length) return [];
    const id = `region-ptma-${site.id.slice(5)}`;
    areaIds.set(key, id);
    site.regionId = id;
    return [
      {
        id,
        name: site.name,
        lat: site.lat,
        lon: site.lon,
        xy,
        local: true,
        siteArea: true,
        geometry: { type: 'MultiPolygon', coordinates },
      },
    ];
  });
  if (!areas.length) return regions;
  const cutouts = union(...areas.map(({ geometry }) => geometry.coordinates));
  const remaining = regions.flatMap((region) => {
    const coordinates = difference(region.geometry.coordinates, cutouts);
    const remainder = coordinates.length
      ? landSample({ ...region, geometry: { type: 'MultiPolygon', coordinates } })
      : null;
    return remainder ? [remainder] : [];
  });
  return [...remaining, ...areas];
}
