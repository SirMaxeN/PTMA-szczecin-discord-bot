import { readFileSync, statSync } from 'node:fs';

/** Publishes camera labels and Discord proxy paths, never origin addresses. */
export class CameraCatalog {
  constructor({ camerasFile, streamPath, checkUrl } = {}) {
    Object.assign(this, { camerasFile, streamPath, checkUrl });
  }

  /** Viewer-safe fields only; origin check addresses stay on the server. */
  list() {
    return this.entries().map(({ id, name, streamPath }) => ({ id, name, streamPath }));
  }

  /** Cameras with a private origin playlist address for scheduled health checks. */
  monitored() {
    return this.entries()
      .filter((camera) => camera.checkUrl)
      .map(({ id, name, checkUrl }) => ({ id, name, checkUrl }));
  }

  entries() {
    let cameras;
    if (this.camerasFile) {
      if (statSync(this.camerasFile).size > 65536) throw new Error('Camera catalog is too large');
      cameras = JSON.parse(readFileSync(this.camerasFile, 'utf8').replace(/^\uFEFF/, '')).cameras;
    } else
      cameras = [
        {
          id: 'allsky',
          name: 'AllSky',
          streamPath: this.streamPath,
          ...(this.checkUrl ? { checkUrl: this.checkUrl } : {}),
        },
      ];
    if (!Array.isArray(cameras) || cameras.length < 1 || cameras.length > 16)
      throw new Error('Configure between 1 and 16 cameras');
    const ids = new Set();
    return cameras.map((camera) => {
      if (
        !camera ||
        !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(camera.id || '') ||
        ids.has(camera.id) ||
        typeof camera.name !== 'string' ||
        !camera.name.trim() ||
        camera.name.length > 80 ||
        typeof camera.streamPath !== 'string' ||
        !camera.streamPath.startsWith('/') ||
        camera.streamPath.startsWith('//') ||
        /[\\\s\u0000-\u001f]/.test(camera.streamPath) ||
        camera.streamPath.length > 1024 ||
        (camera.checkUrl !== undefined && !CameraCatalog.validCheckUrl(camera.checkUrl))
      )
        throw new Error('Invalid camera configuration');
      ids.add(camera.id);
      return {
        id: camera.id,
        name: camera.name.trim(),
        streamPath: camera.streamPath,
        checkUrl: camera.checkUrl,
      };
    });
  }

  static validCheckUrl(value) {
    if (typeof value !== 'string' || value.length > 2048) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  }
}
