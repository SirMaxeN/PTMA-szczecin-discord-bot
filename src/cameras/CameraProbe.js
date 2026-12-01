const playlistLimit = 256 * 1024;

/**
 * Checks that an HLS camera is really publishing: the master playlist, its first
 * variant and the newest media segment must all respond. A media server without a
 * publisher answers 404, so a stopped camera fails at the playlist step. Only the
 * first chunk of the segment is read, which keeps every check small.
 */
export async function probeCamera(url, { fetch: fetchImpl = fetch, timeout = 10000 } = {}) {
  const cookies = new Map();
  const get = async (target) => {
    const response = await fetchImpl(target, {
      headers: {
        'User-Agent': 'AllSky-Discord-Monitor',
        ...(cookies.size
          ? { Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; ') }
          : {}),
      },
      signal: AbortSignal.timeout(timeout),
    });
    for (const cookie of response.headers.getSetCookie?.() || []) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      if (index > 0) cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
    }
    return response;
  };
  const playlist = async (target, step) => {
    const response = await get(target);
    if (!response.ok) {
      await response.body?.cancel();
      return { error: `${step} HTTP ${response.status}` };
    }
    const text = await response.text();
    if (text.length > playlistLimit || !text.startsWith('#EXTM3U'))
      return { error: `${step} is not an HLS playlist` };
    return { text, url: response.url || target };
  };
  const uris = (text) =>
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));
  try {
    const master = await playlist(url, 'playlist');
    if (master.error) return { ok: false, reason: master.error };
    let media = master;
    if (master.text.includes('#EXT-X-STREAM-INF')) {
      const variant = uris(master.text)[0];
      if (!variant) return { ok: false, reason: 'playlist has no variants' };
      media = await playlist(new URL(variant, master.url).href, 'variant');
      if (media.error) return { ok: false, reason: media.error };
    }
    const segment = uris(media.text).at(-1);
    if (!segment || !media.text.includes('#EXTINF'))
      return { ok: false, reason: 'no video segments' };
    const response = await get(new URL(segment, media.url).href);
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, reason: `segment HTTP ${response.status}` };
    }
    const reader = response.body?.getReader();
    const first = await reader?.read();
    await reader?.cancel();
    if (!first?.value?.length) return { ok: false, reason: 'empty video segment' };
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: error?.name === 'TimeoutError' ? 'timeout' : 'connection failed',
    };
  }
}
