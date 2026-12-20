import { fitTitle, PREVIEW_LAYOUT, type PreviewContent } from '../model/preview.ts';

// Colors of the light theme (`styles/global.css`): the picture is seen in the apps of others, whatever the theme of the phone that drew it.
const BACKGROUND = '#faefd8';
const BADGE_BORDER = '#f3d9a4';
const INK = '#1c1917';

/** An image of the app's origin, decoded; `undefined` when it fails to load. */
async function loaded(src: string): Promise<HTMLImageElement | undefined> {
  const image = new Image();
  image.src = src;
  return image.decode().then(
    () => image,
    () => undefined,
  );
}

/**
 * The logo, at the size it is drawn: an SVG without a size of its own is drawn by no canvas in Firefox, so that the size is written into it first.
 * The service worker serves it offline.
 */
async function logo(side: number): Promise<HTMLImageElement | undefined> {
  const response = await fetch('/logo.svg').catch(() => undefined);
  if (response?.ok !== true) {
    return undefined;
  }
  const sized = (await response.text()).replace('<svg ', `<svg width="${String(side)}" height="${String(side)}" `);
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    return await loaded(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The picture of a group's link preview (design « C. Logo et emoji du groupe en badge » of the page Marque): the logo, the group's emoji in a badge
 * over it, its title below, on the app's background; a PNG of `PREVIEW_WIDTH` by `PREVIEW_HEIGHT`. An emoji of Unicode is drawn by the fonts of this
 * phone, as the app shows it. `undefined` where the browser cannot draw it (no `OffscreenCanvas`), or when the logo or the emoji's image fails to
 * load: a picture without them is never sent, the next opening tries again.
 */
export async function drawPreview(content: PreviewContent): Promise<Blob | undefined> {
  if (typeof OffscreenCanvas === 'undefined') {
    return undefined;
  }
  const { width, height, logo: place, badge, title } = PREVIEW_LAYOUT;
  const [drawnLogo, emojiImage] = await Promise.all([
    logo(place.side),
    content.emoji !== undefined && 'image' in content.emoji ? loaded(content.emoji.image) : Promise.resolve(undefined),
  ]);
  if (drawnLogo === undefined || (content.emoji !== undefined && 'image' in content.emoji && emojiImage === undefined)) {
    return undefined;
  }
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (context === null) {
    return undefined;
  }
  const declared = getComputedStyle(document.documentElement).getPropertyValue('--font-family').trim();
  const font = declared === '' ? 'sans-serif' : declared;
  context.fillStyle = BACKGROUND;
  context.fillRect(0, 0, width, height);
  context.drawImage(drawnLogo, place.x, place.y, place.side, place.side);

  if (content.emoji !== undefined) {
    context.beginPath();
    context.arc(badge.x, badge.y, badge.radius - badge.border / 2, 0, 2 * Math.PI);
    context.fillStyle = '#ffffff';
    context.fill();
    context.lineWidth = badge.border;
    context.strokeStyle = BADGE_BORDER;
    context.stroke();
    if ('text' in content.emoji) {
      // Ink for an emoji the phone's font draws in one color, which white would hide.
      context.fillStyle = INK;
      context.font = `${String(badge.emoji)}px ${font}`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(content.emoji.text, badge.x, badge.y);
    } else if (emojiImage !== undefined) {
      context.drawImage(emojiImage, badge.x - badge.emoji / 2, badge.y - badge.emoji / 2, badge.emoji, badge.emoji);
    }
  }

  const fitted = fitTitle(content.title, (text, size) => {
    context.font = `800 ${String(size)}px ${font}`;
    return context.measureText(text).width;
  });
  context.font = `800 ${String(fitted.size)}px ${font}`;
  context.fillStyle = INK;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(fitted.text, width / 2, title.y);
  return canvas.convertToBlob({ type: 'image/png' });
}
