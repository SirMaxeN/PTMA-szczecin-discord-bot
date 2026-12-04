export async function openForecast(data, statusLabel = null) {
  const {
    start,
    end,
    now,
    sunset,
    lastNightEnd,
    fetchedAt,
    assets,
    illumination,
    scores,
    minimumGoodScore,
    moonDetailBaseline,
    moonDetailX,
    sidebarBands,
    sidebarPanels,
    cloudAltitude,
    zeroReferenceY,
    hourRulers,
  } = data;
  const timeline = document.querySelector('.timeline');
  const slider = document.querySelector('#position');
  const overview = document.querySelector('.overview');
  const selectedTime = document.querySelector('#selected-time');
  const thumb = document.querySelector('.timeline-thumb');
  const moonDetail = document.querySelector('.moon-detail');
  const nightButton = document.querySelector('#last-night');
  const nowButton = document.querySelector('#now-label');
  const date = new Intl.DateTimeFormat('pl-PL', {
    timeZone: 'Europe/Warsaw',
    weekday: 'short',
    day: 'numeric',
    month: 'long',
  });
  const shortDate = new Intl.DateTimeFormat('pl-PL', {
    timeZone: 'Europe/Warsaw',
    day: 'numeric',
    month: 'short',
  });
  const clock = new Intl.DateTimeFormat('pl-PL', {
    timeZone: 'Europe/Warsaw',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const hourMs = 3600000;
  const hours = (end - start) / hourMs;
  const sliderMax = Number(slider.max);
  const expansion = 9;
  const curve = Math.log1p(expansion);
  const scoreColors = ['#2a3a53', '#b74958', '#d97565', '#edbf69', '#85cf83', '#b6ee9b'];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const bestTime = document.querySelector('#best-window-time');
  const bestScore = document.querySelector('#best-window-score');
  const observingRuns = [];
  for (const [index, score] of scores.entries()) {
    if (!(score >= minimumGoodScore)) continue;
    const previous = observingRuns.at(-1);
    if (previous?.score === score && previous.end === index) previous.end++;
    else observingRuns.push({ start: index, end: index + 1, score });
  }
  let displayedBest;
  function showBestWindow(referenceHour, visibleStart, visibleEnd) {
    const next = observingRuns.findIndex((window) => window.end > referenceHour);
    const first = next === -1 ? observingRuns.length : next;
    let best = observingRuns[first];
    if (best?.start >= visibleEnd) best = undefined;
    const previous = observingRuns[first - 1];
    if (
      (!best || best.start > referenceHour) &&
      previous &&
      previous.end > visibleStart &&
      referenceHour - previous.end <= 2
    )
      best = previous;
    if (best && best.start > referenceHour + 2) {
      for (let index = first + 1; index < observingRuns.length; index += 1) {
        const window = observingRuns[index];
        if (window.start >= visibleEnd) break;
        if (
          window.score > best.score ||
          (window.score === best.score && window.end - window.start > best.end - best.start)
        )
          best = window;
      }
    }
    if (best === displayedBest) return;
    displayedBest = best;
    bestTime.textContent = best
      ? `${clock.format(start + best.start * hourMs)}–${clock.format(start + best.end * hourMs)}`
      : 'Brak dobrego okna';
    bestScore.hidden = !best;
    bestScore.textContent = best
      ? `${shortDate.format(start + best.start * hourMs)} · Ocena ${best.score}/5`
      : '';
  }

  function setImage(selector, asset) {
    const img = document.querySelector(selector);
    img.style.setProperty('--asset-width', `${asset.width}px`);
    img.style.setProperty('--asset-height', `${asset.height}px`);
    img.width = asset.width;
    img.height = asset.height;
    img.draggable = false;
    img.src = asset.image;
    return img;
  }
  const labels = setImage('.chart-labels', assets.labels);
  const sidebar = document.querySelector('.chart-sidebar');
  const sidebarArt = document.querySelector('.chart-sidebar-art');
  sidebarArt.style.setProperty('--zero-baseline', `${zeroReferenceY}px`);
  sidebar.style.setProperty('--label-width', `${assets.labels.width}px`);
  sidebarArt.style.setProperty('--sidebar-sheet', `url("${labels.src}")`);
  function sidebarDecoration(className) {
    const node = document.createElement('span');
    node.className = className;
    node.setAttribute('aria-hidden', 'true');
    sidebarArt.append(node);
    return node;
  }
  const panels = sidebarPanels.map((panel) => {
    const node = sidebarDecoration('sidebar-panel');
    node.style.backgroundColor = panel.fill;
    return { ...panel, node };
  });
  const cloudTrack = sidebarDecoration('cloud-track');
  cloudTrack.style.backgroundImage = `linear-gradient(${cloudAltitude.colors.join(', ')})`;
  const cloudMarkers = cloudAltitude.markers.map(({ y, color }) => {
    const node = sidebarDecoration('cloud-marker');
    node.style.backgroundColor = color;
    return { y, node };
  });
  const labelBands = sidebarBands.map((band) => {
    const node = document.createElement('span');
    node.className = 'label-band';
    const lunar = band.top <= moonDetailBaseline && moonDetailBaseline < band.bottom;
    if (lunar) node.append(moonDetail);
    sidebarArt.append(node);
    return { ...band, node, lunar };
  });
  const measure = document.createElement('canvas').getContext('2d');
  if (measure) measure.font = '11px Arial';
  const plot = setImage('.chart-data', assets.timeline);
  setImage('.chart-legends', assets.legends);
  let lastSidebarLayout;
  function layoutSidebar() {
    const zoom = plot.getBoundingClientRect().height / assets.timeline.height;
    const width = sidebar.getBoundingClientRect().width;
    const layout = `${zoom}:${width}:${moonDetail.textContent}`;
    if (layout === lastSidebarLayout) return;
    lastSidebarLayout = layout;
    const base = width / assets.labels.width;
    sidebarArt.style.setProperty('--sidebar-scale', base);
    for (const panel of panels) {
      const radius = `${panel.radius * Math.min(base, zoom)}px`;
      const hitsPlot = panel.x + panel.width === assets.labels.width;
      panel.node.style.left = `${panel.x * base}px`;
      panel.node.style.top = `${panel.y * zoom}px`;
      panel.node.style.width = `${panel.width * base}px`;
      panel.node.style.height = `${panel.height * zoom}px`;
      panel.node.style.borderRadius = hitsPlot ? `${radius} 0 0 ${radius}` : radius;
    }
    cloudTrack.style.left = `${cloudAltitude.x * base}px`;
    cloudTrack.style.top = `${cloudAltitude.y * zoom}px`;
    cloudTrack.style.width = `${cloudAltitude.width * base}px`;
    cloudTrack.style.height = `${cloudAltitude.height * zoom}px`;
    cloudTrack.style.borderRadius = `${cloudAltitude.radius * base}px`;
    for (const marker of cloudMarkers) {
      marker.node.style.left = `${(cloudAltitude.x + cloudAltitude.width / 2) * base}px`;
      marker.node.style.top = `${marker.y * zoom}px`;
    }
    for (const {
      top,
      bottom,
      inkTop,
      inkBottom,
      inkLeft,
      inkWidth,
      right,
      node,
      lunar,
    } of labelBands) {
      const withMoon = lunar && !!moonDetail.textContent;
      const firstInk = withMoon ? Math.min(inkTop, moonDetailBaseline - 9) : inkTop;
      const lastInk = withMoon ? Math.max(inkBottom, moonDetailBaseline + 2) : inkBottom;
      const inkHeight = lastInk - firstInk;
      const x = inkLeft * base;
      const moonWidth = withMoon
        ? moonDetailX - inkLeft + (measure?.measureText(moonDetail.textContent).width ?? 0) + 2
        : 0;
      const neededWidth = Math.max(inkWidth, moonWidth);
      const desired = Math.max(zoom, base);
      const availableWidth = (right - inkLeft - 4) * base;
      const fit = Math.min(
        desired,
        availableWidth / neededWidth,
        ((bottom - top) * zoom) / inkHeight,
      );
      const halfHeight = (inkHeight * fit) / 2;
      const center = Math.max(
        top * zoom + halfHeight,
        Math.min(bottom * zoom - halfHeight, ((firstInk + lastInk) / 2) * zoom),
      );
      node.style.left = `${x}px`;
      node.style.top = `${center}px`;
      node.style.width = `${neededWidth * fit}px`;
      node.style.height = `${inkHeight * fit}px`;
      node.style.backgroundSize = `${assets.labels.width * fit}px ${assets.labels.height * fit}px`;
      node.style.backgroundPosition = `${-inkLeft * fit}px ${-firstInk * fit}px`;
      if (lunar) {
        moonDetail.style.left = `${(moonDetailX - inkLeft) * fit}px`;
        moonDetail.style.top = `${(moonDetailBaseline - firstInk - 9) * fit}px`;
        moonDetail.style.fontSize = `${11 * fit}px`;
      }
    }
  }
  const plotContent = plot.parentElement;
  plotContent.style.setProperty('--hour-size', `${assets.timeline.width / hours - 3}px`);
  const hourIndicators = hourRulers.map((top) => {
    const indicator = document.createElement('span');
    indicator.className = 'hour-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    indicator.style.setProperty('--ruler-y', `${top}px`);
    plotContent.append(indicator);
    return indicator;
  });
  let highlightedHour;
  function highlightHour(index) {
    if (index === highlightedHour) return;
    const direction = index - highlightedHour;
    for (const indicator of hourIndicators) {
      indicator.classList.toggle('flow-forward', direction === 1);
      indicator.classList.toggle('flow-backward', direction === -1);
      indicator.style.setProperty('--hour-position', `${((index + 0.5) / hours) * 100}%`);
    }
    highlightedHour = index;
  }

  const maxScroll = () => Math.max(1, timeline.scrollWidth - timeline.clientWidth);
  const hourWidth = () => plot.getBoundingClientRect().width / hours;
  const screenCenter = () => document.documentElement.clientWidth / 2;
  const hourCenter = (time) => ((time - start) / hourMs + 0.5) * hourWidth();
  function nowScroll() {
    const plotCenter = screenCenter() - timeline.getBoundingClientRect().left;
    return Math.min(maxScroll(), Math.max(0, hourCenter(now) - plotCenter));
  }
  const sliderFromScroll = (pixel) =>
    Math.round((sliderMax * Math.log1p((expansion * pixel) / maxScroll())) / curve);
  const scrollFromSlider = (value) =>
    (maxScroll() * Math.expm1((curve * value) / sliderMax)) / expansion;
  const nowSliderValue = () => sliderFromScroll(nowScroll());
  const formatPoint = (time) => `${shortDate.format(time)}, ${clock.format(time)}`;

  nightButton.textContent = shortDate.format(sunset);
  nightButton.title = `Zeszła noc do ${formatPoint(lastNightEnd)}`;
  nowButton.textContent = `Teraz · ${formatPoint(now)}`;
  document.querySelector('#last-day').textContent = shortDate.format(end);

  let thumbProgress;
  let thumbTarget;
  let thumbFrame;
  function drawThumb() {
    thumbFrame = null;
    const gap = thumbTarget - thumbProgress;
    let stretch = 0;
    if (reducedMotion.matches || Math.abs(gap) * slider.clientWidth < 0.3) {
      thumbProgress = thumbTarget;
    } else {
      thumbProgress += gap * 0.34;
      stretch = Math.min(0.8, (Math.abs(gap) * slider.clientWidth) / 47);
      thumbFrame = requestAnimationFrame(drawThumb);
    }
    thumb.style.setProperty('--thumb-progress', thumbProgress);
    thumb.style.setProperty('--thumb-stretch', 1 + stretch);
    thumb.style.setProperty('--thumb-squash', 1 - stretch * 0.28);
  }
  function moveThumb(progress) {
    thumbTarget = progress;
    thumbProgress ??= progress;
    if (thumbFrame == null) drawThumb();
  }
  function colorTimeReadout(position, atEdge) {
    const slot = Math.max(0, Math.min(hours - 1, position - 0.5));
    const before = Math.floor(slot);
    const fraction = slot - before;
    const left = atEdge ? 0 : (scores[before] ?? 0);
    const right = atEdge ? 0 : (scores[Math.ceil(slot)] ?? 0);
    selectedTime.style.setProperty(
      '--time-color',
      `color-mix(in oklab, ${scoreColors[left]}, ${scoreColors[right]} ${fraction * 100}%)`,
    );
    selectedTime.classList.toggle('dark-text', (fraction < 0.5 ? left : right) >= 2);
  }

  let frame;
  function reportPosition() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const scrolled = timeline.scrollLeft;
      const width = hourWidth();
      if (!width) return;
      const firstHour = Math.floor(scrolled / width);
      const position = (scrolled + plotOffset(screenCenter())) / width;
      const centerHour = Math.max(0, Math.min(hours - 1, Math.floor(position)));
      showBestWindow(centerHour, scrolled / width, (scrolled + timeline.clientWidth) / width);
      highlightHour(centerHour);
      const center = start + centerHour * hourMs;
      const first = start + firstHour * hourMs;
      const last = Math.min(
        end - hourMs,
        start + Math.floor((scrolled + timeline.clientWidth - 1) / width) * hourMs,
      );
      slider.value = sliderFromScroll(scrolled);
      const progress = Number(slider.value) / sliderMax;
      moveThumb(progress);
      slider.setAttribute(
        'aria-valuetext',
        `${date.format(center)}, ${clock.format(center)} · ${formatPoint(first)} – ${formatPoint(last)}`,
      );
      moonDetail.textContent = Number.isFinite(illumination[centerHour])
        ? `${illumination[centerHour]}% tarczy`
        : '';
      moonDetail.title = `Oświetlona tarcza · ${formatPoint(center)}`;
      layoutSidebar();
      const atStart = Number(slider.value) === 0;
      const atEnd = Number(slider.value) === sliderMax;
      selectedTime.value = atStart
        ? shortDate.format(sunset)
        : atEnd
          ? shortDate.format(end)
          : formatPoint(center);
      colorTimeReadout(position, atStart || atEnd);
      selectedTime.style.setProperty('--time-position', `${100 * progress}%`);
      const nowPercent = (100 * nowSliderValue()) / sliderMax;
      const nightEndPosition = ((lastNightEnd - start) / hourMs) * width;
      overview.style.setProperty(
        '--night-end',
        `${(100 * sliderFromScroll(nightEndPosition)) / sliderMax}%`,
      );
      overview.style.setProperty('--now-position', `${nowPercent}%`);
    });
  }
  function goTo(left) {
    timeline.scrollTo({
      left,
      behavior: reducedMotion.matches ? 'instant' : 'smooth',
    });
  }
  slider.addEventListener('input', () => {
    const value = Number(slider.value);
    timeline.scrollLeft = value === nowSliderValue() ? nowScroll() : scrollFromSlider(value);
  });
  timeline.addEventListener('scroll', reportPosition, { passive: true });
  new ResizeObserver(reportPosition).observe(timeline);
  nightButton.addEventListener('click', () => goTo(0));
  nowButton.addEventListener('click', () => goTo(nowScroll()));

  const zoom = document.querySelector('#zoom');
  const zoomValue = document.querySelector('#zoom-value');
  const zoomOut = document.querySelector('#zoom-out');
  const zoomIn = document.querySelector('#zoom-in');
  const root = document.documentElement;
  const baseScale = Number(getComputedStyle(root).getPropertyValue('--chart-scale'));
  const minZoom = Math.ceil(45 / baseScale);
  const maxZoom = Math.floor(140 / baseScale);
  zoom.min = minZoom;
  zoom.max = maxZoom;
  let scale = 100;
  function showZoom() {
    zoom.value = Math.round(scale);
    zoomValue.value = `${zoom.value}%`;
    zoom.setAttribute('aria-valuetext', zoomValue.value);
    zoomOut.disabled = scale <= minZoom;
    zoomIn.disabled = scale >= maxZoom;
  }
  function plotOffset(screenX) {
    const box = timeline.getBoundingClientRect();
    return Math.max(0, Math.min(box.width, screenX - box.left));
  }
  function changeZoom(nextScale, screenX = screenCenter()) {
    const next = Math.min(maxZoom, Math.max(minZoom, nextScale));
    if (next === scale) return;
    const anchor = (timeline.scrollLeft + plotOffset(screenX)) / hourWidth();
    scale = next;
    root.style.setProperty('--zoom-factor', scale / 100);
    timeline.scrollLeft = anchor * hourWidth() - plotOffset(screenX);
    showZoom();
    reportPosition();
  }
  zoom.addEventListener('input', () => changeZoom(Number(zoom.value)));
  zoomOut.addEventListener('click', () => changeZoom(scale - 10));
  zoomIn.addEventListener('click', () => changeZoom(scale + 10));
  timeline.addEventListener(
    'wheel',
    (event) => {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 80 : 1;
      if (event.ctrlKey && event.deltaY) {
        event.preventDefault();
        changeZoom(scale * Math.exp(-event.deltaY * unit * 0.0015), event.clientX);
      } else if (event.shiftKey && (event.deltaX || event.deltaY)) {
        event.preventDefault();
        timeline.scrollLeft += (event.deltaX || event.deltaY) * unit;
      }
    },
    { passive: false },
  );

  const distance = (first, second) =>
    Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
  let pinch;
  timeline.addEventListener(
    'touchstart',
    (event) => {
      if (event.touches.length === 2) {
        pinch = { scale, distance: distance(event.touches[0], event.touches[1]) };
      }
    },
    { passive: true },
  );
  timeline.addEventListener(
    'touchmove',
    (event) => {
      if (!pinch || !pinch.distance || event.touches.length !== 2) return;
      event.preventDefault();
      const [first, second] = event.touches;
      changeZoom(
        (pinch.scale * distance(first, second)) / pinch.distance,
        (first.clientX + second.clientX) / 2,
      );
    },
    { passive: false },
  );
  function endPinch() {
    pinch = null;
  }
  timeline.addEventListener('touchend', endPinch);
  timeline.addEventListener('touchcancel', endPinch);
  showZoom();

  let drag;
  timeline.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, left: timeline.scrollLeft };
  });
  timeline.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    const delta = event.clientX - drag.x;
    if (!timeline.hasPointerCapture(event.pointerId)) {
      if (Math.abs(delta) < 5) return;
      timeline.setPointerCapture(event.pointerId);
      timeline.classList.add('dragging');
    }
    timeline.scrollLeft = drag.left - delta;
  });
  function finishDrag() {
    drag = null;
    timeline.classList.remove('dragging');
  }
  window.addEventListener('pointerup', finishDrag);
  timeline.addEventListener('pointercancel', finishDrag);
  await Promise.all([labels.decode(), plot.decode()]);
  for (const element of document.querySelectorAll(
    '.best-window, .zoom, .chart-layout, .legends, .navigation',
  ))
    element.hidden = false;
  document.querySelector('.sample').textContent =
    statusLabel ?? (Number.isFinite(fetchedAt) ? 'Dane z ' + formatPoint(fetchedAt) : '');
  await new Promise(requestAnimationFrame);
  timeline.scrollLeft = nowScroll();
  reportPosition();
}
const guideDialog = document.querySelector('#forecast-guide');
const guideTrigger = document.querySelector('#open-forecast-guide');
if (guideDialog && guideTrigger) {
  guideTrigger.addEventListener('click', () => guideDialog.showModal());
  guideDialog.querySelector('.guide-close').addEventListener('click', () => guideDialog.close());
  guideDialog.addEventListener('click', (event) => {
    if (event.target !== guideDialog) return;
    const { left, right, top, bottom } = guideDialog.getBoundingClientRect();
    if (
      event.clientX < left ||
      event.clientX > right ||
      event.clientY < top ||
      event.clientY > bottom
    )
      guideDialog.close();
  });
  guideDialog.addEventListener('close', () => guideTrigger.focus());
}

export function reportForecastError() {
  document.querySelector('.sample').textContent =
    'Prognoza jest chwilowo niedostępna. Spróbuj ponownie.';
}
