import {
  AngleFromSun,
  Body,
  Elongation,
  Equator,
  Horizon,
  Illumination,
  Observer,
} from 'astronomy-engine';
import { windImpact } from './surfaceWind.js';
import { lunarSkyImpact, relativeMoonBrightness } from './lunarBrightness.js';

const quarterHour = 900;
const hour = 3600;
const planets = [
  { body: Body.Mercury, name: 'Merkury', icon: 'mercury', minimumElongation: 12 },
  { body: Body.Venus, name: 'Wenus', icon: 'venus', minimumElongation: 10 },
  { body: Body.Mars, name: 'Mars', icon: 'mars' },
  { body: Body.Jupiter, name: 'Jowisz', icon: 'jupiter' },
  { body: Body.Saturn, name: 'Saturn', icon: 'saturn' },
];

export function observingConditions(
  { layers, rainShare, humidity, seeing, uncertain, hasPrecipitation, hasCloudLayers, wind },
  sun,
  lunarImpact = 'low',
) {
  const unknown = !hasPrecipitation || !hasCloudLayers;
  if (unknown || rainShare >= 0.25 || humidity >= 98) return {};
  const [low, middle, high] = layers;
  const brightTargets = Math.max(low, middle) <= 55 && high <= 80;
  const darkEnough = sun <= -18;
  const deepSky = darkEnough && Math.max(low, middle) <= 25 && high <= 35;
  const uncertainSky = uncertain || humidity == null || humidity >= 90;
  const visualWind = windImpact(wind);
  const imagingWind = windImpact(wind, 'imaging');

  return {
    visual:
      brightTargets && visualWind !== 'poor'
        ? {
            conditional:
              visualWind === 'limited' ||
              uncertainSky ||
              seeing == null ||
              seeing <= 2 ||
              Math.max(low, middle) > 25 ||
              high > 30,
          }
        : null,
    deepSky:
      deepSky && visualWind !== 'poor'
        ? {
            conditional:
              visualWind === 'limited' || uncertainSky || lunarImpact !== 'low' || high > 20,
          }
        : null,
    solar:
      sun > 0 &&
      visualWind !== 'poor' &&
      visualWind !== 'limited' &&
      rainShare < 0.1 &&
      Math.max(low, middle) <= 35 &&
      high <= 50,
    imaging:
      deepSky &&
      imagingWind !== 'poor' &&
      !uncertainSky &&
      lunarImpact === 'low' &&
      rainShare < 0.1 &&
      Math.max(low, middle) <= 12 &&
      high <= 15 &&
      seeing >= 3
        ? { conditional: imagingWind === 'limited' }
        : null,
  };
}

function addWindow(windows, start, end, conditions) {
  const { conditional, blocked, unknown } = conditions;
  const previous = windows.at(-1);
  if (
    previous?.end === start &&
    previous.conditional === conditional &&
    previous.blocked === blocked &&
    previous.unknown === unknown
  )
    previous.end = end;
  else windows.push({ start, end, ...conditions });
}

export function observingWindows(night, latitude, longitude, { hours = 24 } = {}) {
  const observer = new Observer(latitude, longitude, 0);
  const moon = [];
  const solar = [];
  const deepSky = [];
  const imaging = [];
  const planetWindows = planets.map((planet) => ({ ...planet, windows: [] }));
  const lunarPhase = Illumination(
    Body.Moon,
    new Date((night.start + night.end) * 500),
  ).phase_fraction;
  let moonWarning = false;
  let weatherAvailable = false;

  const hourlyWeather = new Map(night.hours.map((slot) => [slot.time, slot]));
  const chartStart = night.chartStart ?? night.start;
  const firstSlot = Math.floor(chartStart / hour) * hour;
  const chartEnd = firstSlot + hours * hour;
  for (let slotTime = firstSlot; slotTime < chartEnd; slotTime += hour) {
    const slot = hourlyWeather.get(slotTime);
    const hasWeather = !!(slot?.hasPrecipitation && slot.hasCloudLayers);
    weatherAvailable ||= hasWeather;
    for (let time = slotTime; time < slotTime + hour; time += quarterHour) {
      const start = Math.max(chartStart, time);
      const end = time + quarterHour;
      if (end <= start) continue;
      const at = new Date((start + end) * 500);
      const altitude = (body) => {
        const { ra, dec } = Equator(body, at, observer, true, true);
        return Horizon(at, observer, ra, dec).altitude;
      };
      const sun = altitude(Body.Sun);
      const lunarAltitude = altitude(Body.Moon);
      const { phase_fraction: illuminated, phase_angle: phaseAngle } = Illumination(Body.Moon, at);
      const lunarImpact = lunarSkyImpact(relativeMoonBrightness(phaseAngle), lunarAltitude);
      const conditions = hasWeather ? observingConditions(slot, sun, lunarImpact) : {};
      const visual = conditions.visual ?? (hasWeather ? { blocked: true } : { unknown: true });
      const nightTime = night.chartStart != null || start < night.end;
      moonWarning ||= nightTime && sun <= -18 && lunarImpact !== 'low';
      if (sun <= -6 && nightTime) {
        if (lunarAltitude > 0) {
          const suitable = lunarAltitude >= 10 && illuminated >= 0.03;
          addWindow(moon, start, end, suitable ? visual : { blocked: true });
        }
        for (const planet of planetWindows) {
          const elevation = altitude(planet.body);
          if (elevation <= 0) continue;
          const suitable =
            elevation >= 15 &&
            Illumination(planet.body, at).mag <= 2.5 &&
            (!planet.minimumElongation ||
              Elongation(planet.body, at).elongation >= planet.minimumElongation);
          addWindow(planet.windows, start, end, suitable ? visual : { blocked: true });
        }
      } else if (lunarAltitude >= 15 && illuminated >= 0.15 && AngleFromSun(Body.Moon, at) >= 35) {
        addWindow(moon, start, end, visual);
      }
      if (conditions.solar) addWindow(solar, start, end, { conditional: false });
      const darkEnd = night.chartStart == null ? Math.min(end, night.end) : end;
      if (nightTime && conditions.deepSky) addWindow(deepSky, start, darkEnd, conditions.deepSky);
      if (nightTime && conditions.imaging) addWindow(imaging, start, darkEnd, conditions.imaging);
    }
  }

  return {
    phaseIcon:
      lunarPhase < 0.03
        ? 'newMoon'
        : lunarPhase >= 0.95
          ? 'fullMoon'
          : lunarPhase >= 0.35
            ? 'halfMoon'
            : 'moon',
    illumination: Math.round(lunarPhase * 100),
    moonWarning,
    weatherAvailable,
    moon,
    solar,
    planets: planetWindows.filter(({ windows }) => windows.length),
    deepSky,
    imaging,
  };
}
