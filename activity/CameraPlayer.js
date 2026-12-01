import Hls, { FetchLoader } from 'hls.js';
import { mediaRequest } from './mediaRequest.js';

/** Owns one camera's playback, recovery timer and media resources. */
export class CameraPlayer {
  constructor(card, camera, text, showLabel = false) {
    Object.assign(this, { card, camera, text });
    this.video = card.querySelector('video');
    this.running = false;
    card.querySelector('h2').textContent = camera.name;
    card.querySelector('.label').hidden = !showLabel;
    this.video.setAttribute('aria-label', camera.name);
    card.querySelector('[data-action="retry"]').addEventListener('click', () => this.start());
    this.video.addEventListener('playing', () => {
      if (this.running) this.state('live');
    });
    this.video.addEventListener('waiting', () => {
      if (this.running && !this.video.paused) this.state('buffering');
    });
    this.video.addEventListener('error', () => {
      if (this.running) {
        this.card.dataset.playbackError = `media:${this.video.error?.code || 0}`;
        console.warn('Camera media error', { camera: camera.id, code: this.video.error?.code });
        this.fail('unavailable');
      }
    });
    this.state('stopped');
  }

  state(key, error = false) {
    const status = this.card.querySelector('.status');
    status.textContent = this.text[key];
    status.dataset.live = String(key === 'live');
    this.card.querySelector('.overlay').hidden = ['live', 'buffering'].includes(key);
    this.card.querySelector('.message').textContent = this.text[key];
    const retry = this.card.querySelector('[data-action="retry"]');
    retry.textContent = key === 'start' ? this.text.startButton : this.text.retry;
    retry.hidden = !error;
    this.failed = error;
  }

  start() {
    this.release();
    this.running = true;
    this.recoveries = 0;
    this.state('connecting');
    this.card.dataset.playbackMode = Hls.isSupported() ? 'mse' : 'native';
    const source = new URL(this.camera.streamPath, window.location.origin).href;
    if (Hls.isSupported()) {
      const player = (this.player = new Hls({
        loader: FetchLoader,
        // Session identifiers are supplied by the playlist. Shared origin
        // cookies can otherwise select a stale session or another camera.
        fetchSetup: mediaRequest,
        lowLatencyMode: false,
        enableWorker: true,
        maxBufferLength: 15,
        maxMaxBufferLength: 30,
        backBufferLength: 10,
        liveSyncDurationCount: 3,
      }));
      for (const event of [
        Hls.Events.MANIFEST_LOADING,
        Hls.Events.MANIFEST_LOADED,
        Hls.Events.MANIFEST_PARSED,
        Hls.Events.LEVEL_LOADED,
        Hls.Events.FRAG_LOADED,
        Hls.Events.BUFFER_APPENDED,
      ]) {
        player.on(event, () => {
          this.card.dataset.playbackStage = event;
        });
      }
      player.on(Hls.Events.MEDIA_ATTACHED, () => player.loadSource(source));
      player.on(Hls.Events.MANIFEST_PARSED, () => {
        this.video.play().catch(() => {
          if (this.player === player) this.state('start', true);
        });
      });
      player.on(Hls.Events.ERROR, (_, data) => {
        this.card.dataset.playbackError = `${data.details}:${data.response?.code || data.networkDetails?.status || 0}`;
        console.warn('Camera HLS error', {
          camera: this.camera.id,
          type: data.type,
          details: data.details,
          fatal: data.fatal,
          status: data.response?.code || data.networkDetails?.status || 0,
        });
        if (
          this.player === player &&
          [401, 403].includes(data.response?.code || data.networkDetails?.status)
        ) {
          this.fail('sessionError');
          return;
        }
        if (!data.fatal || this.player !== player) return;
        if (++this.recoveries <= 2 && data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          this.state('buffering');
          clearTimeout(this.recoveryTimer);
          this.recoveryTimer = setTimeout(() => {
            if (this.player === player) player.startLoad();
          }, 1500);
        } else if (this.recoveries <= 2 && data.type === Hls.ErrorTypes.MEDIA_ERROR)
          player.recoverMediaError();
        else this.fail('unavailable');
      });
      player.attachMedia(this.video);
    } else if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
      this.video.src = source;
      this.video.play().catch(() => {
        if (this.running) this.state('start', true);
      });
    } else this.fail('unsupported');
  }

  release() {
    this.running = false;
    clearTimeout(this.recoveryTimer);
    const player = this.player;
    this.player = null;
    player?.destroy();
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }

  stop() {
    if (!this.running && this.failed) return;
    this.release();
    this.state('stopped');
  }
  fail(key) {
    this.release();
    this.state(key, true);
  }
}
