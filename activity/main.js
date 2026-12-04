import { Common, DiscordSDK } from '@discord/embedded-app-sdk';
import { CameraPlayer } from './CameraPlayer.js';
import { VisibilityPlayback } from './VisibilityPlayback.js';
import en from './locales/en.json';
import pl from './locales/pl.json';

const text = navigator.language.startsWith('pl') ? pl : en;
document.getElementById('retry').textContent = text.retry;
document.documentElement.lang = navigator.language.startsWith('pl') ? 'pl' : 'en';
const message = document.querySelector('#message');
const retry = document.querySelector('#retry');
const grid = document.querySelector('#cameras');
const playback = new VisibilityPlayback(
  document,
  'IntersectionObserver' in window
    ? (callback) => new IntersectionObserver(callback, { threshold: [0, 0.5, 1] })
    : null,
);
let sdk;
let guardInstalled = false;
let loading = false;
let closed = false;
let frame;

retry.addEventListener('click', boot);
window.addEventListener('message', (event) => {
  if (
    !sdk ||
    !frame ||
    event.origin !== location.origin ||
    event.source !== frame.contentWindow ||
    event.data?.type !== 'ptma:navigate-site' ||
    typeof event.data.url !== 'string' ||
    !URL.canParse(event.data.url)
  )
    return;
  const url = new URL(event.data.url);
  if (url.origin === 'https://www.google.com' && url.pathname === '/maps/dir/')
    sdk.commands.openExternalLink({ url: url.href }).catch(() => {});
});
window.addEventListener('pagehide', () => {
  closed = true;
  playback.destroy();
});

async function connect(applicationId) {
  if (window.parent === window) return;
  if (!guardInstalled) {
    // Bound bridge input before the SDK validates it. No profile or OAuth data is requested.
    window.addEventListener('message', (event) => {
      try {
        if ((JSON.stringify(event.data)?.length || 0) > 65536) event.stopImmediatePropagation();
      } catch {
        event.stopImmediatePropagation();
      }
    });
    guardInstalled = true;
  }
  sdk ||= new DiscordSDK(applicationId);
  let timeout;
  try {
    await Promise.race([
      sdk.ready(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Discord handshake timed out')), 15000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function showView(view, cameras) {
  if (sdk?.platform === 'mobile') {
    // Discord's mobile client floats its Activity title and Leave button over the top edge.
    document.documentElement.classList.add('discord-mobile');
    const { PORTRAIT, LANDSCAPE, UNLOCKED } = Common.OrientationLockStateTypeObject;
    void sdk.commands
      .setOrientationLockState({
        lock_state: view === 'map' ? PORTRAIT : LANDSCAPE,
        picture_in_picture_lock_state: UNLOCKED,
        grid_lock_state: UNLOCKED,
      })
      .catch(() => {});
  }
  grid.hidden = view !== 'allsky';
  if (grid.hidden) {
    frame = document.createElement('iframe');
    frame.className = 'forecast-frame';
    frame.title = view === 'map' ? 'Mapa obserwacyjna' : 'Prognoza 14-dniowa';
    frame.src =
      view === 'map' ? './observing-map/view/' : `./forecast/v-${FORECAST_ACTIVITY_VERSION}/`;
    document.body.append(frame);
  } else {
    for (const camera of cameras) {
      const card = document
        .querySelector('#cameraTemplate')
        .content.firstElementChild.cloneNode(true);
      card.dataset.camera = camera.id;
      grid.append(card);
      const player = new CameraPlayer(card, camera, text, cameras.length > 1);
      playback.add(card, player);
    }
  }
}

async function boot() {
  if (loading || closed) return;
  loading = true;
  message.textContent = text.connecting;
  retry.hidden = true;
  try {
    const configUrl = new URL('./config.json', document.baseURI);
    const parameters = new URLSearchParams(location.search);
    const channel = parameters.get('channel_id');
    if (channel) configUrl.searchParams.set('channel', channel);
    if (parameters.get('custom_id') === 'ptma-observing-map')
      configUrl.searchParams.set('mode', 'ptma-observing-map');
    const response = await fetch(configUrl, { cache: 'no-store' });
    if (!response.ok) throw new Error('Configuration unavailable');
    const config = await response.json();
    if (!config.enabled) {
      message.textContent = text.disabled;
      return;
    }
    await connect(config.applicationId);
    if (closed) return;
    showView(config.map ? 'map' : config.forecast ? 'forecast' : 'allsky', config.cameras);
    document.querySelector('#boot').hidden = true;
  } catch {
    message.textContent = text.error;
    retry.hidden = false;
  } finally {
    loading = false;
  }
}
void boot();
