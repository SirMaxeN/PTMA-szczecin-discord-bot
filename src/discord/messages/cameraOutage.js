const unix = (iso) => Math.floor(new Date(iso).getTime() / 1000);

/** Public notice shown while a camera stream is unavailable. */
export function cameraOutage(camera, since, checked) {
  return {
    content: [
      `⚠️ **${camera.name} nie działa**`,
      `Podgląd kamery jest niedostępny od <t:${unix(since)}:f> (<t:${unix(since)}:R>).`,
      `Ostatnie sprawdzenie: <t:${unix(checked)}:t>. Ta wiadomość zniknie automatycznie, gdy obraz wróci.`,
    ].join('\n'),
    allowed_mentions: { parse: [] },
  };
}
