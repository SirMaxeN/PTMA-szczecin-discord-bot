// Smooth percentages between the actual regional samples while keeping their coverage mask.
const colors = {
  cloud: { low: [89, 113, 203], high: [226, 235, 255], maxAlpha: 145 },
  rain: { low: [18, 123, 142], high: [97, 234, 239], maxAlpha: 120 },
};

function canvas(width, height) {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  return image.getContext('2d');
}

export function weatherFields(L, map, regions, pane) {
  const projection = L.CRS.EPSG3857;
  const project = ([lon, lat]) => projection.project(L.latLng(lat, lon));
  const points = regions.flatMap(({ geometry }) => geometry.coordinates.flat(2)).map(project);
  const left = Math.min(...points.map(({ x }) => x));
  const right = Math.max(...points.map(({ x }) => x));
  const top = Math.max(...points.map(({ y }) => y));
  const bottom = Math.min(...points.map(({ y }) => y));
  const scale = 176 / Math.max(right - left, top - bottom);
  const width = Math.ceil((right - left) * scale);
  const height = Math.ceil((top - bottom) * scale);
  const toPixel = (coordinate) => {
    const { x, y } = project(coordinate);
    return [((x - left) / (right - left)) * width, ((top - y) / (top - bottom)) * height];
  };
  const bounds = [
    projection.unproject(L.point(left, bottom)),
    projection.unproject(L.point(right, top)),
  ];

  const mask = canvas(width, height);
  for (const { geometry } of regions) {
    mask.beginPath();
    for (const ring of geometry.coordinates.flat()) {
      ring.forEach((point, index) => {
        const [x, y] = toPixel(point);
        if (index === 0) mask.moveTo(x, y);
        else mask.lineTo(x, y);
      });
      mask.closePath();
    }
    mask.fill('evenodd');
  }
  const coverage = mask.getImageData(0, 0, width, height).data;
  const samples = regions.map(({ lat, lon }) => toPixel([lon, lat]));
  const weights = new Float32Array(width * height * samples.length);
  const pixels = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      if (!coverage[pixel * 4 + 3]) continue;
      pixels.push(pixel);
      for (let index = 0; index < samples.length; index++) {
        const [sx, sy] = samples[index];
        const distanceSquared = (x + 0.5 - sx) ** 2 + (y + 0.5 - sy) ** 2;
        weights[pixel * samples.length + index] = 1 / (distanceSquared + 0.25) ** 2;
      }
    }
  }

  return Object.fromEntries(
    Object.entries(colors).map(([name, palette]) => {
      const ctx = canvas(width, height);
      const output = ctx.createImageData(width, height);
      const layer = L.imageOverlay(ctx.canvas.toDataURL(), bounds, { pane });
      return [
        name,
        (values, visible) => {
          if (!visible) {
            layer.remove();
            return;
          }
          const valid = values.flatMap((value, index) => (Number.isFinite(value) ? [index] : []));
          for (const pixel of pixels) {
            const offset = pixel * samples.length;
            let total = 0;
            let spatialWeight = 0;
            for (const index of valid) {
              const weight = weights[offset + index];
              total += weight * values[index];
              spatialWeight += weight;
            }
            const fraction = spatialWeight
              ? Math.max(0, Math.min(1, total / spatialWeight / 100))
              : 0;
            const base = pixel * 4;
            for (let channel = 0; channel < 3; channel++) {
              output.data[base + channel] =
                palette.low[channel] + (palette.high[channel] - palette.low[channel]) * fraction;
            }
            const opacity = fraction > 0.01 ? Math.sqrt(fraction) : 0;
            output.data[base + 3] = (opacity * palette.maxAlpha * coverage[base + 3]) / 255;
          }
          ctx.putImageData(output, 0, 0);
          layer.setUrl(ctx.canvas.toDataURL());
          if (!map.hasLayer(layer)) layer.addTo(map);
          if (name === 'cloud') layer.bringToBack();
        },
      ];
    }),
  );
}
