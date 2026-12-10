import * as L from 'leaflet';
import { weatherFields } from './weather-field.js';

const get = (id) => document.getElementById(id);
const mapRoot = new URL(document.body.dataset.mapRoot || '/', location.href);
const asset = (path) => new URL(path, mapRoot).href;
const openFreeMap = 'https://tiles.openfreemap.org';
const clock = new Intl.DateTimeFormat('pl-PL', {
  timeZone: 'Europe/Warsaw',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const cloudNames = ['Chmury niskie', 'Chmury średnie', 'Chmury wysokie', 'Chmury łącznie'];

function node(tag, className = '', content = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = content;
  return element;
}

async function openMap() {
  if (document.body.dataset.mapRoot && window.parent === window) {
    location.replace(asset('../'));
    return;
  }
  const response = await fetch(asset('map.json'));
  if (!response.ok) throw new Error('Map unavailable');
  const data = await response.json();
  const date = new Intl.DateTimeFormat('pl-PL', {
    timeZone: 'Europe/Warsaw',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const showDataTime = () => {
    get('night-label').textContent =
      `${data.sample ? 'Dane testowe' : 'Dane pogodowe'} z ${date.format(data.updated)}`;
  };
  showDataTime();
  for (const note of document.querySelectorAll('[data-weather-field-credit]')) {
    note.textContent = data.sample
      ? 'Dane testowe · wygładzenie między obszarami'
      : 'Open-Meteo · wygładzenie między obszarami';
  }
  document.querySelector('.layout').hidden = false;
  // Leaflet draws vector layers only slightly beyond the view and repaints after a pan.
  // A wide margin keeps the dimmed mask, circle and areas drawn while members drag the map.
  L.Renderer.prototype.options.padding = 1.5;
  const map = L.map('map', {
    attributionControl: false,
    zoomSnap: 0.25,
    maxZoom: 12,
    maxBoundsViscosity: 1,
  });
  const stops = data.boundary.map(([lon, lat]) => [lat, lon]);
  const extent = L.latLngBounds(stops);
  // Unchecking "Pokaż 300 km" opens the wider European view of the light atlas.
  const europe = L.latLngBounds([
    [34, -12],
    [71, 42],
  ]);
  const scope = get('scope-300');
  let wide = false;
  const fitMap = () => {
    map.invalidateSize();
    if (wide) return;
    map.setMinZoom(1);
    map.fitBounds(extent, { padding: [20, 20], animate: false });
    // Members may pan into the dimmed area around the circle, about half its width.
    map.setMaxBounds(extent.pad(0.75));
    map.setMinZoom(map.getZoom());
    map.dragging.enable();
  };
  fitMap();
  new ResizeObserver(([entry]) => {
    if (!entry.contentRect.width || !entry.contentRect.height) return;
    if (!wide && map.getZoom() <= map.getMinZoom() + 0.01) fitMap();
    else map.invalidateSize();
  }).observe(get('map'));
  const pane = (name, z, interactive = false) => {
    const element = map.createPane(name);
    element.style.zIndex = z;
    if (!interactive) element.style.pointerEvents = 'none';
    return name;
  };
  L.geoJSON(data.base, {
    pane: pane('land', 220),
    interactive: false,
    style: { color: '#607691', weight: 1, fillColor: '#22354e', fillOpacity: 1 },
  }).addTo(map);
  const streetPane = pane('streets', 230);
  import('@maplibre/maplibre-gl-leaflet')
    .then(({ maplibreGL }) => {
      const layer = maplibreGL({
        style: openFreeMap + '/styles/dark',
        transformRequest: (url) => ({
          url:
            document.body.dataset.mapRoot && url.startsWith(openFreeMap + '/')
              ? asset('basemap' + url.slice(openFreeMap.length))
              : url,
        }),
        pane: streetPane,
        interactive: false,
        attributionControl: false,
        renderWorldCopies: false,
      }).addTo(map);
      layer.getMaplibreMap().once('idle', () => {
        get('street-credit').hidden = false;
      });
    })
    .catch((error) => console.warn('Street basemap unavailable', error));
  const weatherPane = pane('weather', 340);
  const lightPane = pane('sky-light', 280);
  const maskPane = pane('scope-mask', 380);
  const regionPane = pane('forecast-areas', 410, true);
  const siteAreaPane = pane('site-areas', 420, true);
  const world = [
    [84, -179],
    [84, 179],
    [-84, 179],
    [-84, -179],
  ];
  const mask = L.polygon([world, stops], {
    pane: maskPane,
    stroke: false,
    fillColor: '#0c1323',
    fillOpacity: 0.48,
    interactive: false,
  }).addTo(map);
  const outline = L.polyline(stops, {
    pane: maskPane,
    color: '#b3c2d8',
    opacity: 0.8,
    weight: 1.3,
    dashArray: '5 5',
    interactive: false,
  }).addTo(map);
  // The 300 km circle scaled about its centre in Web Mercator, for the reveal animation.
  const crs = L.CRS.EPSG3857;
  const middle = crs.project(L.latLng(data.center.lat, data.center.lon));
  const projectedStops = stops.map((point) => crs.project(L.latLng(point)));
  const scaledStops = (factor) =>
    projectedStops.map((point) => {
      const { lat, lng } = crs.unproject(point.subtract(middle).multiplyBy(factor).add(middle));
      return [Math.max(-84, Math.min(84, lat)), lng];
    });
  let scopeFactor = 1;
  // The light pane is clipped only while the circle grows or shrinks.
  let clipping = false;
  const lightToggle = get('light-layer');
  const lightPaneElement = map.getPane(lightPane);
  // Clips the light pane to the scaled circle while the reveal animation runs.
  function clipLight() {
    if (!clipping || scopeFactor === null) {
      lightPaneElement.style.clipPath = '';
      return;
    }
    const points = scaledStops(scopeFactor).map((point) => {
      const { x, y } = map.latLngToLayerPoint(point);
      return `${x.toFixed(1)}px ${y.toFixed(1)}px`;
    });
    lightPaneElement.style.clipPath = `polygon(${points.join(',')})`;
  }
  let regionalLight = null;
  let europeanLight = null;
  let showLight = () => {};
  if (data.light) {
    const defaultOpacity = 0.43;
    // The regional image has its alpha reduced to 72 % on the server; match it for tiles.
    const tileAlpha = 0.72;
    const lightControl = get('light-control');
    const lightOpacity = get('light-opacity');
    const { west, north, east, south } = data.light.bounds;
    regionalLight = L.imageOverlay(
      asset('light.png'),
      [
        [south, west],
        [north, east],
      ],
      { pane: lightPane, opacity: defaultOpacity },
    );
    regionalLight.addTo(map);
    const projection = L.CRS.EPSG3857;
    const start = projection.project(L.latLng(north, west));
    const end = projection.project(L.latLng(south, east));
    const path = stops.map((point) => {
      const { x, y } = projection.project(L.latLng(point));
      return `${((x - start.x) / (end.x - start.x)) * 100}% ${((y - start.y) / (end.y - start.y)) * 100}%`;
    });
    regionalLight.getElement().style.clipPath = `polygon(${path.join(',')})`;
    // Atlas tiles are 1024 px at resolutions 3 to 6, which match map zooms 5 to 8.
    europeanLight = L.tileLayer(asset('light/') + '{z}/{x}/{y}.png', {
      pane: lightPane,
      tileSize: 1024,
      zoomOffset: -2,
      minNativeZoom: 5,
      maxNativeZoom: 8,
      bounds: europe,
      opacity: defaultOpacity * tileAlpha,
    });
    get('light-credit').href = data.light.legend;
    get('light-credit').textContent = data.light.credit;
    showLight = () => {
      const visible = lightToggle.checked;
      const active = wide ? europeanLight : regionalLight;
      const inactive = wide ? regionalLight : europeanLight;
      if (inactive !== active && map.hasLayer(inactive)) inactive.remove();
      if (visible) active.addTo(map);
      else active.remove();
      lightControl.hidden = !visible;
      get('light-legend').hidden = !visible;
    };
    function setLightOpacity() {
      const offset = (Number(lightOpacity.value) - 50) / 50;
      const span = offset < 0 ? defaultOpacity : 1 - defaultOpacity;
      const opacity = defaultOpacity + offset * span;
      regionalLight.setOpacity(opacity);
      europeanLight.setOpacity(opacity * tileAlpha);
    }
    lightToggle.addEventListener('change', showLight);
    lightOpacity.addEventListener('input', setLightOpacity);
    setLightOpacity();
    showLight();
  } else {
    lightToggle.checked = false;
    lightToggle.disabled = true;
    get('light-credit').textContent = 'Atlas jasności nieba chwilowo niedostępny';
    get('light-legend').querySelector('.brightness-scale').hidden = true;
  }

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let animation = 0;
  function drawScope() {
    if (scopeFactor === null) return;
    const ring = scaledStops(scopeFactor);
    mask.setLatLngs([world, ring]);
    outline.setLatLngs(ring);
    clipLight();
  }
  // Scale that makes the circle cover the whole visible map.
  function coveringFactor() {
    const size = map.getSize();
    const centre = map.latLngToContainerPoint([data.center.lat, data.center.lon]);
    const edge = map.latLngToContainerPoint(stops[0]);
    const radius = centre.distanceTo(edge) || 1;
    const corners = [
      [0, 0],
      [size.x, 0],
      [0, size.y],
      [size.x, size.y],
    ];
    const farthest = Math.max(...corners.map(([x, y]) => centre.distanceTo([x, y])));
    return Math.max(1.05, (farthest / radius) * 1.05);
  }
  function animateScope(from, to, done) {
    const id = ++animation;
    const duration = reducedMotion ? 0 : 900;
    const started = performance.now();
    const step = (now) => {
      if (id !== animation) return;
      const progress = duration ? Math.min(1, (now - started) / duration) : 1;
      // Ease in and out so the circle starts and settles gently.
      const eased = progress < 0.5 ? 2 * progress ** 2 : 1 - (-2 * progress + 2) ** 2 / 2;
      scopeFactor = from + (to - from) * eased;
      drawScope();
      if (progress < 1) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  }
  map.on('zoomend viewreset', clipLight);
  function whenTilesReady(layer, ready) {
    if (!layer || !map.hasLayer(layer) || !layer.isLoading()) return ready();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      layer.off('load', finish);
      ready();
    };
    layer.on('load', finish);
    setTimeout(finish, 2500);
  }
  scope.addEventListener('change', () => {
    // The view jumps under the pointer, so hover labels would otherwise stay open.
    map.eachLayer((layer) => layer.closeTooltip?.());
    if (!scope.checked) {
      wide = true;
      scopeFactor = 1;
      clipping = true;
      clipLight();
      showLight();
      if (regionalLight && lightToggle.checked) regionalLight.addTo(map);
      map.setMaxBounds(europe.pad(0.05));
      map.setMinZoom(3);
      map.dragging.enable();
      whenTilesReady(europeanLight, () => {
        if (!wide) return;
        regionalLight?.remove();
        animateScope(1, coveringFactor(), () => {
          mask.remove();
          outline.remove();
          scopeFactor = null;
          clipping = false;
          clipLight();
        });
      });
    } else {
      wide = false;
      fitMap();
      scopeFactor = coveringFactor();
      clipping = true;
      mask.addTo(map);
      outline.addTo(map);
      drawScope();
      animateScope(scopeFactor, 1, () => {
        if (wide) return;
        showLight();
        scopeFactor = 1;
        clipping = false;
        clipLight();
      });
    }
  });
  const townPane = pane('towns', 445);
  for (const town of data.towns) {
    L.marker([town.lat, town.lon], {
      icon: L.divIcon({
        className: 'map-town',
        html: node('span', '', town.name),
        iconSize: [1, 1],
      }),
      pane: townPane,
      interactive: false,
      keyboard: false,
    }).addTo(map);
  }

  const regions = new Map(data.regions.map((region) => [region.id, region]));
  const sitesByArea = new Map();
  for (const site of data.sites) {
    if (regions.get(site.regionId)?.siteArea && !sitesByArea.has(site.regionId))
      sitesByArea.set(site.regionId, site);
  }
  const regionLayers = new Map();
  const areaScores = get('area-scores');
  const scorePane = pane('area-scores', 460);
  const scoreLabels = L.layerGroup().addTo(map);
  const areaMarkers = new Map();
  const siteNodes = new Map();
  const sitePins = new Map();
  const siteMarkers = new Map();
  const directions = get('navigate-site');
  if (window.parent !== window && document.body.dataset.mapRoot) {
    directions.addEventListener('click', (event) => {
      event.preventDefault();
      window.parent.postMessage(
        { type: 'ptma:navigate-site', url: directions.href },
        location.origin,
      );
    });
  }
  const skyBrightness = get('sqm-value');
  skyBrightness.hidden = !data.sqm;
  const brightnessFormat = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 });
  let selectedRegion;
  let selectedSite;
  const normalStyle = {
    color: '#c4d2e7',
    weight: 1,
    opacity: 0.65,
    dashArray: '4 5',
  };
  const selectedStyle = { color: '#f4ffe4', opacity: 1, weight: 2.4, dashArray: null };
  const color = (summary) => data.scoreColors[summary.score ?? 0];
  const regionStyle = (region, selected = false) => {
    const outline = selected
      ? selectedStyle
      : region.siteArea
        ? { color: '#edf4ff', weight: 1.6, opacity: 0.9, dashArray: null }
        : normalStyle;
    return {
      ...outline,
      fillOpacity: 0,
      ...(areaScores.checked && {
        color: color(region.summary),
        weight: selected ? 3.8 : region.siteArea ? 2.7 : 2.2,
        opacity: 1,
        dashArray: null,
      }),
    };
  };
  const name = () => selectedSite?.name ?? selectedRegion.name;
  const regionLabel = () =>
    selectedRegion.siteArea
      ? 'Obszar wokół punktu PTMA'
      : selectedSite
        ? 'Wspólna prognoza regionalna · ' + selectedRegion.name
        : selectedRegion.local
          ? 'Zagęszczona siatka wokół Szczecina'
          : 'Obszar prognozy regionalnej';
  function badge(summary) {
    if (summary.type === 'daylight') {
      const chip = node('span', 'score-chip daylight-chip', '☀');
      chip.title = summary.label;
      chip.setAttribute('role', 'img');
      chip.setAttribute('aria-label', summary.label);
      return chip;
    }
    const chip = node('span', 'score-chip', summary.label);
    chip.style.setProperty('--score-color', color(summary));
    chip.classList.toggle('low-contrast', !summary.score || summary.score === 1);
    return chip;
  }
  function updateAreaBadge(region, marker) {
    const width =
      region.summary.type === 'daylight' ? 34 : Math.max(34, region.summary.label.length * 7 + 12);
    marker.setIcon(
      L.divIcon({
        className: 'area-score-label',
        html: badge(region.summary),
        iconSize: [width, 22],
        iconAnchor: [width / 2, 11],
      }),
    );
    return width;
  }
  function showAreaLabels() {
    scoreLabels.clearLayers();
    if (!areaScores.checked) return;
    const size = map.getSize();
    const occupied = data.sites.map((site) => {
      const { x, y } = map.latLngToContainerPoint([site.lat, site.lon]);
      return { x, y, halfWidth: 17, halfHeight: 17 };
    });
    const order = selectedRegion
      ? [selectedRegion, ...data.regions.filter((region) => region !== selectedRegion)]
      : data.regions;
    for (const region of order) {
      const { marker, width } = areaMarkers.get(region.id) ?? {};
      if (!marker) continue;
      const { x, y } = map.latLngToContainerPoint(marker.getLatLng());
      const position = { x, y, halfWidth: width / 2 + 3, halfHeight: 13 };
      if (x < position.halfWidth || x > size.x - position.halfWidth) continue;
      if (position.y < 68 || position.y > size.y - position.halfHeight) continue;
      if (
        occupied.some(
          (other) =>
            Math.abs(other.x - x) < other.halfWidth + position.halfWidth &&
            Math.abs(other.y - position.y) < other.halfHeight + position.halfHeight,
        )
      )
        continue;
      scoreLabels.addLayer(marker);
      occupied.push(position);
    }
  }
  function select(region, site = sitesByArea.get(region.id)) {
    if (selectedRegion) regionLayers.get(selectedRegion.id).setStyle(regionStyle(selectedRegion));
    sitePins.get(selectedSite?.id)?.classList.remove('is-selected');
    siteMarkers.get(selectedSite?.id)?.setZIndexOffset(0);
    siteNodes.get(selectedSite?.id)?.setAttribute('aria-pressed', 'false');
    selectedRegion = region;
    selectedSite = site;
    regionLayers.get(region.id).setStyle(regionStyle(region, true)).bringToFront();
    sitePins.get(site?.id)?.classList.add('is-selected');
    siteMarkers.get(site?.id)?.setZIndexOffset(1000);
    siteNodes.get(site?.id)?.setAttribute('aria-pressed', 'true');
    const summary = site?.summary ?? region.summary;
    get('selection-kind').textContent = site ? 'Stanowisko PTMA' : 'Obszar prognozy';
    get('selected-name').textContent = name();
    get('selected-source').textContent = regionLabel();
    const selectedSummary = get('selected-summary');
    selectedSummary.replaceChildren(badge(summary));
    if (summary.type === 'daylight') {
      selectedSummary.append(node('span', 'muted', summary.label));
    } else if (Number.isFinite(summary.score)) {
      selectedSummary.append(
        node(
          'span',
          'muted',
          summary.type === 'window'
            ? 'Najlepsze dostępne okno'
            : 'Średnia ocena pozostałych godzin nocy',
        ),
      );
    }
    showBrightness(site ?? region);
    get('open-forecast').textContent = `Pokaż pogodę · ${data.days} dni`;
    directions.hidden = !site;
    if (site) {
      const url = new URL('https://www.google.com/maps/dir/');
      url.search = new URLSearchParams({
        api: '1',
        // Without dir_action=navigate, Google Maps shows the route instead of starting guidance.
        destination: `${site.lat},${site.lon}`,
      });
      directions.href = url.href;
    } else {
      directions.removeAttribute('href');
    }
    showSelectedWeather();
    showAreaLabels();
  }
  function showBrightness(target) {
    if (!data.sqm) return;
    const result = data.sqmReadings?.[target.id];
    if (!Number.isFinite(result?.sqm)) {
      skyBrightness.textContent = 'Brak danych o jasności nieba.';
      return;
    }
    const source = node('a', '', 'DarkSkySites.com');
    source.href = 'https://darkskysites.com';
    source.target = '_blank';
    source.rel = 'noopener';
    const magnitude = brightnessFormat.format(result.sqm);
    const date = result.year && result.month ? ` · ${result.month}/${result.year}` : '';
    skyBrightness.replaceChildren(`SQM ${magnitude} mag/arcsec² · model zenitu${date} · `, source);
  }
  for (const region of data.regions) {
    const layer = L.geoJSON(region.geometry, {
      pane: region.siteArea ? siteAreaPane : regionPane,
      style: regionStyle(region),
    }).addTo(map);
    layer.on('click', () => select(region));
    layer.bindTooltip(
      () =>
        node(
          'span',
          '',
          areaScores.checked ? `${region.name} · ${region.summary.label}` : region.name,
        ),
      { sticky: true },
    );
    if (!sitesByArea.has(region.id))
      layer.eachLayer((path) => {
        const element = path.getElement();
        element.setAttribute('tabindex', '0');
        element.setAttribute('role', 'button');
        element.setAttribute('aria-label', region.name);
        element.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            select(region);
          }
        });
      });
    regionLayers.set(region.id, layer);
    if (sitesByArea.has(region.id)) continue;
    const marker = L.marker([region.lat, region.lon], {
      pane: scorePane,
      interactive: false,
      keyboard: false,
    });
    const width = updateAreaBadge(region, marker);
    areaMarkers.set(region.id, { marker, width });
  }
  areaScores.addEventListener('change', () => {
    for (const [id, layer] of regionLayers) {
      layer.setStyle(regionStyle(regions.get(id), id === selectedRegion?.id));
      layer.closeTooltip();
    }
    showAreaLabels();
  });
  // Hover labels follow the pointer; dragging passes over many areas without mouseout.
  map.on('zoomstart dragstart drag', () => {
    for (const layer of regionLayers.values()) layer.closeTooltip();
  });
  map.on('moveend', showAreaLabels);
  for (const site of data.sites) {
    const region = regions.get(site.regionId);
    const pin = node('span', 'map-pin', String(site.number));
    pin.style.setProperty('--score-color', color(site.summary));
    const marker = L.marker([site.lat, site.lon], {
      icon: L.divIcon({ html: pin, className: '', iconSize: [28, 28], iconAnchor: [14, 14] }),
      title: site.name,
      alt: site.name,
      riseOnHover: true,
    })
      .addTo(map)
      .on('click', () => select(region, site));
    sitePins.set(site.id, pin);
    siteMarkers.set(site.id, marker);

    const item = node('li');
    const button = node('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.append(
      node('span', 'site-number', String(site.number)),
      node('span', '', site.name),
      badge(site.summary),
    );
    button.addEventListener('click', () => {
      select(region, site);
      const zoom = Math.max(map.getZoom(), map.getMinZoom() + 1.25);
      map.setView([site.lat, site.lon], zoom, { animate: false });
    });
    item.append(button);
    get('site-list').append(item);
    siteNodes.set(site.id, button);
  }
  let fields;
  const hour = get('map-hour');
  const showClouds = get('cloud-layer');
  const cloudHeight = get('cloud-height');
  const cloudChoices = [...document.querySelectorAll('[data-cloud-height]')];
  const showRain = get('rain-layer');
  hour.max = data.times.length - 1;
  function showSelectedWeather() {
    const index = Number(hour.value);
    const stamp = clock.format(data.times[index]);
    const weatherText = (id, checked, value, label) => {
      const line = get(id);
      line.hidden = !checked;
      if (checked)
        line.textContent = `${label} · ${Number.isFinite(value) ? value + '%' : 'brak danych'} o ${stamp}`;
    };
    weatherText(
      'selected-cloud',
      showClouds.checked,
      selectedRegion?.cloudLayers[index]?.[Number(cloudHeight.value)],
      cloudNames[Number(cloudHeight.value)],
    );
    weatherText('selected-rain', showRain.checked, selectedRegion?.rain[index], 'Ryzyko opadu');
  }
  function showWeather() {
    const index = Number(hour.value);
    get('hour-label').textContent = clock.format(data.times[index]);
    if (showClouds.checked || showRain.checked) {
      fields ??= weatherFields(L, map, data.regions, weatherPane);
    }
    fields?.cloud(
      data.regions.map(({ cloudLayers }) => cloudLayers[index]?.[Number(cloudHeight.value)]),
      showClouds.checked,
    );
    fields?.rain(
      data.regions.map(({ rain }) => rain[index]),
      showRain.checked,
    );
    showSelectedWeather();
  }
  hour.addEventListener('input', showWeather);
  showClouds.addEventListener('change', () => {
    get('cloud-control').hidden = !showClouds.checked;
    get('cloud-legend').hidden = !showClouds.checked;
    showWeather();
  });
  cloudHeight.addEventListener('input', () => {
    cloudHeight.setAttribute('aria-valuetext', cloudNames[Number(cloudHeight.value)]);
    for (const button of cloudChoices) {
      button.setAttribute('aria-pressed', String(button.dataset.cloudHeight === cloudHeight.value));
    }
    showWeather();
  });
  for (const button of cloudChoices) {
    button.addEventListener('click', () => {
      cloudHeight.value = button.dataset.cloudHeight;
      cloudHeight.dispatchEvent(new Event('input'));
    });
  }
  showRain.addEventListener('change', () => {
    get('rain-legend').hidden = !showRain.checked;
    showWeather();
  });
  select(regions.get(data.defaultRegionId));
  showWeather();

  if (!data.sample) {
    let checking = false;
    async function checkForWeatherUpdate() {
      if (document.hidden || checking) return;
      checking = true;
      try {
        const query = new URLSearchParams({
          since: data.updated,
          clock: data.clock,
          sqm: data.sqmVersion ?? '',
        });
        const response = await fetch(asset(`map.json?${query}`));
        if (!response.ok || response.status === 204) return;
        const next = await response.json();
        if (next.sqmVersion !== data.sqmVersion) {
          data.sqmVersion = next.sqmVersion;
          data.sqmReadings = next.sqmReadings;
          showBrightness(selectedSite ?? selectedRegion);
        }
        if (
          (next.updated <= data.updated && next.clock <= data.clock) ||
          !next.times.length ||
          next.regions.length !== regions.size ||
          next.sites.length !== data.sites.length ||
          next.regions.some(({ id }) => !regions.has(id)) ||
          next.sites.some(({ id }) => !siteNodes.has(id))
        )
          return;
        const stamp = data.times[Number(hour.value)];
        Object.assign(data, {
          updated: next.updated,
          clock: next.clock,
          night: next.night,
          times: next.times,
        });
        for (const { id, summary, cloudLayers, rain } of next.regions) {
          const region = regions.get(id);
          Object.assign(region, { summary, cloudLayers, rain });
          regionLayers.get(id).setStyle(regionStyle(region, region === selectedRegion));
          const entry = areaMarkers.get(id);
          if (entry) entry.width = updateAreaBadge(region, entry.marker);
        }
        for (const site of data.sites) {
          site.summary = next.sites.find(({ id }) => id === site.id).summary;
          sitePins.get(site.id).style.setProperty('--score-color', color(site.summary));
          siteNodes.get(site.id).lastElementChild.replaceWith(badge(site.summary));
        }
        hour.max = data.times.length - 1;
        hour.value = Math.max(0, data.times.indexOf(stamp));
        showDataTime();
        select(selectedRegion, selectedSite);
        showWeather();
      } catch {
        // Keep the last complete forecast available while the server recovers.
      } finally {
        checking = false;
      }
    }
    const checkInterval = 5 * 60000;
    setTimeout(
      () => {
        void checkForWeatherUpdate();
        setInterval(checkForWeatherUpdate, checkInterval);
      },
      checkInterval - (Date.now() % checkInterval),
    );
    document.addEventListener('visibilitychange', checkForWeatherUpdate);
  }

  get('open-forecast').addEventListener('click', () => {
    get('forecast-name').textContent = name();
    get('forecast-source').textContent = regionLabel();
    get('forecast-view').hidden = false;
    get('map-view').hidden = true;
    get('forecast-frame').src = asset(`forecast/${selectedRegion.id}/`);
    get('back-to-map').focus();
  });
  get('back-to-map').addEventListener('click', () => {
    get('forecast-view').hidden = true;
    get('map-view').hidden = false;
    map.invalidateSize();
    get('open-forecast').focus();
  });
  get('map-status').hidden = true;
  get('map-sources').hidden = false;
  get('open-forecast').disabled = false;
}

openMap().catch((error) => {
  console.error(error);
  get('map-status').textContent = 'Mapa jest chwilowo niedostępna.';
});
