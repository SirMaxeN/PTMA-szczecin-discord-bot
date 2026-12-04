import guide from '../src/locales/forecastGuide.pl.json' with { type: 'json' };
import { rasterizeSkyChart } from '../src/discord/messages/skyChart.js';

const scores = ['#b74958', '#d97565', '#edbf69', '#85cf83', '#b6ee9b'];
const cloudTicks = [0, 10, 25, 50, 75, 100];
const cloudBands = cloudTicks.slice(1).map((end, index) => ({
  start: cloudTicks[index],
  end,
  score: 5 - index,
}));
const escape = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function withForecastGuide(html) {
  const cards = guide.cards
    .map(
      ({ title, intro, formula, rows, cloudScale }) => `
      <section class="guide-card">
        <h3>${escape(title)}</h3>
        <p class="guide-lead">${escape(intro)}</p>
        ${formula ? `<p class="guide-formula">${escape(formula)}</p>` : ''}
        ${cloudScale ? cloudScaleHtml() : ''}
        <dl>${rows.map(([label, text]) => `<dt>${escape(label)}</dt><dd>${escape(text)}</dd>`).join('')}</dl>
      </section>`,
    )
    .join('');
  return html
    .replace(
      '<!-- forecast-guide-button -->',
      () => `
      <button id="open-forecast-guide" type="button" class="guide-trigger" aria-haspopup="dialog">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8v.1"/></svg>
        ${escape(guide.activityButton)}
      </button>`,
    )
    .replace(
      '<!-- forecast-guide -->',
      () => `
    <dialog id="forecast-guide" aria-labelledby="guide-title">
      <header class="guide-header">
        <div>
          <p class="brand">PTMA SZCZECIN</p>
          <h2 id="guide-title">${escape(guide.title)}</h2>
        </div>
        <button type="button" class="guide-close" aria-label="${escape(guide.close)}" autofocus>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
        </button>
      </header>
      <div class="guide-content">
        <p class="guide-description">${escape(guide.description)}</p>
        <section class="guide-example">
          <h3>${escape(guide.example.title)}</h3>
          <ol>
            ${guide.example.steps
              .map(
                ([score, title, detail]) => `<li class="guide-score-${score}">
              <span class="guide-example-score">${score}/5</span>
              <div><h4>${escape(title)}</h4><p>${escape(detail)}</p></div>
            </li>`,
              )
              .join('')}
          </ol>
        </section>
        <ol class="guide-scores">
          ${guide.scores.map((score, index) => `<li class="guide-score-${index + 1}"><strong>${index + 1}</strong><span>${escape(score)}</span></li>`).join('')}
        </ol>
        <div class="guide-grid">${cards}</div>
        <aside class="guide-notes">
          ${guide.notes.map((note) => `<p>${escape(note)}</p>`).join('')}
        </aside>
        <p class="guide-credit">${escape(guide.credit)}</p>
      </div>
    </dialog>`,
    );
}

function cloudScaleHtml() {
  return `<figure class="guide-cloud-scale" aria-label="${escape(guide.cloudScale.description)}">
    <figcaption>${escape(guide.cloudScale.label)}</figcaption>
    <div class="guide-cloud-bands" aria-hidden="true">
      ${cloudBands
        .map(
          ({ end, score }, index) => `<div class="guide-score-${score}">
        <strong>${score}</strong>${index === 0 ? '<span class="guide-cloud-start">0</span>' : ''}<span>${end}</span>
      </div>`,
        )
        .join('')}
    </div>
  </figure>`;
}

const width = 1280;
const margin = 44;
const gap = 18;
const cardWidth = (width - 2 * margin - gap) / 2;
const foreground = '#eef4fc';
const muted = '#c2cee0';
const accent = '#a5eac9';

const rect = (x, y, w, h, fill, radius = 0, stroke = 'none') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" stroke="${stroke}"/>`;
const line = (x, y, value, size, fill = foreground, weight = 400) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}">${escape(value)}</text>`;

function wrap(text, length) {
  const lines = [];
  let current = '';
  for (const word of text.split(' ')) {
    if (current.length && current.length + word.length + 1 > length) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current.length) lines.push(current);
  return lines;
}

function cardArtwork(card) {
  let y = 41;
  const markup = [line(22, y, card.title, 26, foreground, 700)];
  for (const part of wrap(card.intro, 55)) {
    y += 24;
    markup.push(line(22, y, part, 19, accent));
  }
  if (card.formula) {
    markup.push(rect(22, y + 15, cardWidth - 44, 37, '#203b3d', 7));
    markup.push(line(34, y + 40, card.formula, 19, accent, 700));
    y += 52;
  }
  if (card.cloudScale) {
    y += 24;
    markup.push(line(22, y, guide.cloudScale.label, 17, muted, 700));
    const bandWidth = (cardWidth - 44) / 100;
    for (const { start, end, score } of cloudBands) {
      const x = 22 + start * bandWidth;
      const w = (end - start) * bandWidth;
      markup.push(
        rect(x, y + 9, w - 3, 29, scores[score - 1], 5),
        line(x + w / 2 - 7, y + 30, String(score), 19, score === 1 ? '#fff' : '#10192a', 700),
        line(x + w - (end === 100 ? 24 : 9), y + 57, String(end), 14, muted),
      );
    }
    markup.push(line(22, y + 57, '0', 14, muted));
    y += 59;
  }
  for (const [label, text] of card.rows) {
    y += 34;
    markup.push(line(22, y, label, 19, foreground, 700));
    for (const part of wrap(text, 55)) {
      y += 25;
      markup.push(line(22, y, part, 19, muted));
    }
  }
  return { height: y + 22, markup: markup.join('') };
}

function exampleArtwork() {
  const top = 174;
  const stepGap = 12;
  const stepWidth = (width - 2 * margin - 2 * stepGap) / 3;
  const boxTop = top + 39;
  const lines = guide.example.steps.map(([, , text]) => wrap(text, 39));
  const boxHeight = 61 + Math.max(...lines.map((parts) => parts.length)) * 22;
  const markup = [line(margin, top + 19, guide.example.title, 22, foreground, 700)];
  for (const [index, [score, title]] of guide.example.steps.entries()) {
    const x = margin + index * (stepWidth + stepGap);
    markup.push(
      rect(x, boxTop, stepWidth, boxHeight, '#18253a', 10),
      rect(x + 13, boxTop + 12, 49, 32, scores[score - 1], 6),
      line(x + 23, boxTop + 34, `${score}/5`, 17, '#10192a', 700),
      line(x + 73, boxTop + 34, title, 19, foreground, 700),
      ...lines[index].map((part, row) => line(x + 14, boxTop + 60 + row * 22, part, 18, muted)),
    );
  }
  return { bottom: boxTop + boxHeight, markup: markup.join('') };
}

export async function renderForecastGuidePng() {
  const artworks = guide.cards.map(cardArtwork);
  const grid = [];
  const example = exampleArtwork();
  const scaleTop = example.bottom + 16;
  let y = scaleTop + 74;
  for (let index = 0; index < artworks.length; index += 2) {
    const pair = artworks.slice(index, index + 2);
    const height = Math.max(...pair.map((card) => card.height));
    grid.push(
      ...pair.map(
        (card, column) => `<g transform="translate(${margin + column * (cardWidth + gap)} ${y})">
        ${rect(0, 0, cardWidth, height, '#151f32', 15, '#293852')}${card.markup}</g>`,
      ),
    );
    y += height + gap;
  }
  const notesTop = y;
  const notes = [];
  for (const note of guide.notes) {
    y += 14;
    const parts = wrap(note, 108);
    notes.push(`<circle cx="${margin + 22}" cy="${y + 17}" r="3" fill="${accent}"/>`);
    for (const part of parts) {
      y += 23;
      notes.push(line(margin + 36, y, part, 18, muted));
    }
  }
  const height = y + 72;
  const chipWidth = (width - 2 * margin - 4 * 12) / 5;
  const scale = guide.scores
    .map((label, index) => {
      const x = margin + index * (chipWidth + 12);
      return (
        rect(x, scaleTop, chipWidth, 54, '#18253a', 10) +
        rect(x + 10, scaleTop + 9, 36, 36, scores[index], 8) +
        line(
          x + 22,
          scaleTop + 35,
          String(index + 1),
          22,
          index === 0 ? '#ffffff' : '#10192a',
          700,
        ) +
        line(x + 57, scaleTop + 33, label, 18)
      );
    })
    .join('');
  return rasterizeSkyChart(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="header" x2="1" y2="1"><stop stop-color="#133537"/><stop offset="1" stop-color="#111b2d"/></linearGradient></defs>
    ${rect(0, 0, width, height, '#0c1323')}
    ${rect(0, 0, width, 155, 'url(#header)')}
    <g font-family="Liberation Sans">
      ${line(margin, 37, 'PTMA SZCZECIN', 16, accent, 700)}
      ${line(margin, 94, guide.title, 49, foreground, 700)}
      ${line(margin, 126, guide.description, 20, muted)}
      ${example.markup}
      ${scale}
      ${grid.join('')}
      ${rect(margin, notesTop, width - 2 * margin, y - notesTop + 18, '#151f32', 12)}
      ${notes.join('')}
      ${line(margin, y + 48, guide.credit, 15, muted)}
    </g>
  </svg>`);
}
