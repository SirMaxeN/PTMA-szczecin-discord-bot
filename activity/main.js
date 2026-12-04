import { DiscordSDK } from '@discord/embedded-app-sdk';
import { CameraPlayer } from './CameraPlayer.js';
import { VisibilityPlayback } from './VisibilityPlayback.js';
import en from './locales/en.json';
import pl from './locales/pl.json';

const text = navigator.language.startsWith('pl') ? pl : en;
document.getElementById('retry').textContent = text.retry;
document.documentElement.lang = navigator.language.startsWith('pl') ? 'pl' : 'en';
const message = document.querySelector('#message');
const retry = document.querySelector('#retry');
const players = [];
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

retry.addEventListener('click', boot);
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

async function boot() {
  if (loading || closed) return;
  loading = true;
  message.textContent = text.connecting;
  retry.hidden = true;
  try {
    const configUrl = new URL('./config.json', document.baseURI);
    const channel = new URLSearchParams(location.search).get('channel_id');
    if (channel) configUrl.searchParams.set('channel', channel);
    const response = await fetch(configUrl, { cache: 'no-store' });
    if (!response.ok) throw new Error('Configuration unavailable');
    const config = await response.json();
    if (!config.enabled) {
      message.textContent = text.disabled;
      return;
    }
    await connect(config.applicationId);
    if (closed) return;
    if (config.forecast) {
      const frame = document.createElement('iframe');
      frame.className = 'forecast-frame';
      frame.title = 'Prognoza 14-dniowa';
      frame.src = `./forecast/v-${FORECAST_ACTIVITY_VERSION}/`;
      document.querySelector('#cameras').hidden = true;
      document.body.append(frame);
      document.querySelector('#boot').hidden = true;
      return;
    }
    const grid = document.querySelector('#cameras');
    const showLabels = config.cameras.length > 1;
    for (const camera of config.cameras) {
      const card = document
        .querySelector('#cameraTemplate')
        .content.firstElementChild.cloneNode(true);
      card.dataset.camera = camera.id;
      grid.append(card);
      const player = new CameraPlayer(card, camera, text, showLabels);
      players.push(player);
      playback.add(card, player);
    }
    document.querySelector('#boot').hidden = true;
  } catch {
    message.textContent = text.error;
    retry.hidden = false;
  } finally {
    loading = false;
  }
}
void boot();
