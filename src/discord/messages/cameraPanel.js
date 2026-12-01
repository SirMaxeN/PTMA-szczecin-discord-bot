import pl from '../../locales/activity.pl.json' with { type: 'json' };
import { readFileSync, statSync } from 'node:fs';

export function cameraPanel(text, bannerFile = process.env.ACTIVITY_BANNER_FILE) {
  const files = [];
  if (bannerFile) {
    if (statSync(bannerFile).size > 8 * 1024 * 1024) throw new Error('Banner is too large');
    const data = readFileSync(bannerFile);
    if (data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
      throw new Error('Invalid PNG banner');
    files.push({ name: 'allsky.png', contentType: 'image/png', data });
  }
  return {
    files,
    body: {
      content: files.length ? '' : text.panel,
      embeds: [],
      attachments: files.map((file, id) => ({
        id,
        filename: file.name,
        description: text.bannerDescription,
      })),
      allowed_mentions: { parse: [] },
      components: [
        {
          type: 1,
          components: [{ type: 2, style: 1, custom_id: 'allsky:open', label: pl.button }],
        },
      ],
    },
  };
}
