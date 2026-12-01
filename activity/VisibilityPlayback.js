/**
 * Plays only the cameras a viewer can actually see. A camera starts when at least
 * half of it is on screen and stops when it scrolls away or the Activity is hidden,
 * so no manual stop control is needed and background viewers use no bandwidth.
 */
export class VisibilityPlayback {
  constructor(document, createObserver) {
    this.document = document;
    this.entries = new Map();
    this.observer = createObserver?.((changes) => {
      for (const change of changes) {
        const entry = this.entries.get(change.target);
        if (entry) this.set(entry, change.isIntersecting && change.intersectionRatio >= 0.5);
      }
    });
    this.visibilityChanged = () => {
      for (const entry of this.entries.values()) this.apply(entry);
    };
    document.addEventListener('visibilitychange', this.visibilityChanged);
  }

  add(card, player) {
    // Without an observer (very old webviews) every camera counts as visible.
    const entry = { player, visible: !this.observer, playing: false };
    this.entries.set(card, entry);
    if (this.observer) this.observer.observe(card, { threshold: [0, 0.5, 1] });
    else this.apply(entry);
  }

  set(entry, visible) {
    if (entry.visible === visible) return;
    entry.visible = visible;
    this.apply(entry);
  }

  apply(entry) {
    const wanted = entry.visible && this.document.visibilityState !== 'hidden';
    if (wanted === entry.playing) return;
    entry.playing = wanted;
    // A camera that failed keeps its error and retry button until the viewer taps it.
    if (wanted && !entry.player.failed) entry.player.start();
    else if (!wanted) entry.player.stop();
  }

  destroy() {
    this.observer?.disconnect();
    this.document.removeEventListener('visibilitychange', this.visibilityChanged);
    for (const entry of this.entries.values()) entry.player.stop();
    this.entries.clear();
  }
}
